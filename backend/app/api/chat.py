"""Candidate AI chat: streamed over SSE, token-accounted, idempotent.

The model call runs in a background task that feeds a queue. If the browser disconnects mid-stream the task
still finishes, charges tokens once and stores the result, so a retry with the same Idempotency-Key replays it.
"""

from __future__ import annotations

import asyncio
import json
import re
import time
import uuid

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.db import get_sessionmaker
from app.core.deps import require_candidate
from app.core.errors import AppError
from app.core.idempotency import claim, complete, record_id, release, request_hash
from app.core.logging import log
from app.llm.base import LLMError, Usage
from app.llm.factory import candidate_llm, candidate_model
from app.llm.tokenizer import count_tokens
from app.models import Profile, Prompt
from app.services import context, integrity, token_coach
from app.services import sessions as svc
from app.services.similarity import similarity

router = APIRouter(tags=["chat"])

SSE_HEADERS = {"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "Connection": "keep-alive"}
CODE_BLOCK = re.compile(r"```([a-zA-Z0-9_+-]*)[ \t]*\n(.*?)```", re.S)
LANG_TAGS = {"python": {"python", "py", "python3", ""}, "javascript": {"javascript", "js", "node", ""}}
_tasks: set[asyncio.Task] = set()


class ChatIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    code: str | None = Field(default=None, max_length=100_000)


class EstimateIn(BaseModel):
    text: str = Field(default="", max_length=8000)


def sse(event: str, data: object) -> bytes:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n".encode()


def extract_solution(text: str, language: str, entry: str) -> str | None:
    """The last fenced block in the session language that defines the entry point becomes a revision."""
    for tag, code in reversed(CODE_BLOCK.findall(text or "")):
        if tag.lower() in LANG_TAGS.get(language, {""}) and entry and entry in code:
            return code.strip("\n") + "\n"
    return None


async def _run_chat(session_id: uuid.UUID, user_id: uuid.UUID, text: str, code: str | None, rec_id: str, q: asyncio.Queue) -> None:
    replay: list[dict] = []

    def emit(event: str, data: object, record: bool = True) -> None:
        q.put_nowait((event, data))
        if record:
            replay.append({"event": event, "data": data})

    maker = get_sessionmaker()
    try:
        # Phase 1: validate, refresh the cached system instruction, build the reduced context.
        async with maker() as db:
            s = await svc.load(db, session_id, candidate_id=user_id, lock=True)
            svc.ensure_active(s)
            if s.tokens_used >= s.token_budget:
                raise AppError(409, "budget_exhausted", "Token budget used up. The chat is locked, but the editor and tests still work.")
            ch = s.challenge
            system = context.system_prompt(ch, s.language, s.phase)
            if s.system_prompt != system:
                s.system_prompt = system
                s.system_tokens = count_tokens(system)
                s.system_charged = False
            if code and code.strip():
                await svc.revision_for_code(db, s, code, "manual", user_id)
            ps = await svc.prompts(db, s.id)
            revs = await svc.revisions(db, s.id, s)
            run = await svc.latest_run(db, s.id)
            built = await context.build(s, ch, ps, revs, run, text)
            remaining = s.token_budget - s.tokens_used
            system_cached = s.system_charged
            phase = s.phase
            language = s.language
            entry = ch.signatures.get(language, {}).get("entry", "")
            statement = ch.statement
            await db.commit()

        if built.summarized:
            emit(
                "context_reduced",
                {
                    "before": built.tokens_before,
                    "after": built.tokens_after,
                    "history_before": built.summary_tokens_before,
                    "history_after": built.summary_tokens_after,
                },
            )
        emit(
            "meta",
            {
                "context_before": built.tokens_before,
                "context_after": built.tokens_after,
                "system_tokens": built.system_tokens,
                "system_cached": system_cached,
                "summarized": built.summarized,
            },
        )

        # Phase 2: stream the reply.
        started = time.monotonic()
        parts: list[str] = []
        usage: Usage | None = None
        max_out = max(64, min(settings.ai_max_output_tokens, remaining))
        async for kind, payload in candidate_llm().stream_chat(
            model=candidate_model(),
            system=system,
            messages=built.messages,
            max_tokens=max_out,
            temperature=settings.ai_temperature,
            thinking_budget=settings.ai_thinking_budget,
        ):
            if kind == "delta":
                parts.append(str(payload))
                emit("delta", {"text": payload}, record=False)
            elif kind == "usage":
                usage = payload  # type: ignore[assignment]
        answer = "".join(parts)
        latency_ms = int((time.monotonic() - started) * 1000)
        if usage is None or usage.prompt_tokens == 0:
            usage = Usage(prompt_tokens=built.tokens_after, completion_tokens=count_tokens(answer), estimated=True)

        cached = min(usage.prompt_tokens, max(usage.cached_tokens, built.system_tokens if system_cached else 0))
        charged = max(0, usage.prompt_tokens - cached) + usage.completion_tokens
        cost = usage.prompt_tokens / 1000 * settings.ai_cost_per_1k_input + usage.completion_tokens / 1000 * settings.ai_cost_per_1k_output

        # Phase 3: charge once and persist the prompt, revision and integrity entries.
        async with maker() as db:
            s = await svc.load(db, session_id, lock=True)
            ps = await svc.prompts(db, s.id)
            revs = await svc.revisions(db, s.id, s)
            prev = ps[-1] if ps else None
            sim = await similarity(prev.user_text, text) if prev else None
            coaching = token_coach.analyze(
                user_text=text,
                statement=statement,
                current_code=revs[-1].code if revs else None,
                charged=charged,
                completion_tokens=usage.completion_tokens,
                previous_charged=[p.charged_tokens for p in ps],
                similarity_to_prev=sim,
                prev_seq=prev.seq if prev else None,
            )
            revision = None
            code = extract_solution(answer, language, entry)
            if code and (not revs or revs[-1].code != code):
                revision = await svc.create_revision(db, s, code, "ai", user_id)
                revs.append(revision)

            prompt = Prompt(
                session_id=s.id,
                seq=(prev.seq if prev else 0) + 1,
                phase=phase,
                user_text=text,
                assistant_text=answer,
                prompt_tokens=usage.prompt_tokens,
                completion_tokens=usage.completion_tokens,
                total_tokens=usage.total,
                charged_tokens=charged,
                cached_tokens=cached,
                user_tokens=count_tokens(text),
                est_cost=round(cost, 6),
                context_tokens_before=built.tokens_before,
                context_tokens_after=built.tokens_after,
                summarized=built.summarized,
                similarity_to_prev=round(sim, 4) if sim is not None else None,
                warnings=coaching.warnings,
                hints=coaching.hints,
                revision_id=revision.id if revision else None,
                model=candidate_model(),
                latency_ms=latency_ms,
            )
            db.add(prompt)
            s.tokens_used += charged
            s.system_charged = True
            await db.flush()
            await integrity.append(
                db,
                s.id,
                "prompt",
                {
                    "seq": prompt.seq,
                    "phase": phase,
                    "chars": len(text),
                    "user_tokens": prompt.user_tokens,
                    "similarity_to_prev": prompt.similarity_to_prev,
                    "revision": revision.seq if revision else None,
                    "warnings": [w["kind"] for w in coaching.warnings],
                },
                user_id,
            )
            await integrity.append(
                db,
                s.id,
                "token_usage",
                {
                    "seq": prompt.seq,
                    "prompt_tokens": usage.prompt_tokens,
                    "completion_tokens": usage.completion_tokens,
                    "cached_tokens": cached,
                    "charged": charged,
                    "estimated": usage.estimated,
                    "context_before": built.tokens_before,
                    "context_after": built.tokens_after,
                    "summarized": built.summarized,
                    "tokens_used": s.tokens_used,
                    "budget": s.token_budget,
                },
                user_id,
            )
            if s.tokens_used >= s.token_budget:
                await integrity.append(db, s.id, "budget_exhausted", {"tokens_used": s.tokens_used, "budget": s.token_budget}, user_id)
            await db.commit()
            ps.append(prompt)
            run = await svc.latest_run(db, s.id)
            done = {
                "prompt": svc.prompt_out(prompt),
                "tokens": svc.token_state(s, ps, revs, run),
                "revision": svc.revision_out(revision) if revision else None,
            }

        emit("done", done)
        replay.insert(len(replay) - 1, {"event": "delta", "data": {"text": answer}})
        await complete(rec_id, 200, {"events": replay})
    except AppError as exc:
        emit("error", exc.detail)
        if exc.status_code in (409, 404):
            await complete(rec_id, exc.status_code, {"events": [{"event": "error", "data": exc.detail}]})
        else:
            await release(rec_id)
    except LLMError as exc:
        emit("error", {"code": "ai_error", "message": str(exc)})
        await release(rec_id)
    except Exception:  # noqa: BLE001
        log.exception("chat failed for session %s", session_id)
        emit("error", {"code": "server_error", "message": "The assistant failed to answer. Try again."})
        await release(rec_id)
    finally:
        q.put_nowait(None)


async def _replay(body: dict):
    for item in (body or {}).get("events", []):
        yield sse(item["event"], item["data"])


@router.post("/sessions/{session_id}/chat")
async def chat(session_id: uuid.UUID, body: ChatIn, request: Request, user: Profile = Depends(require_candidate)):
    key = request.headers.get("idempotency-key")
    if not key:
        raise AppError(400, "idempotency_key_required", "Mutating requests need an Idempotency-Key header.")
    rec_id = record_id(request, key)
    scope = f"POST /api/sessions/{session_id}/chat"
    state, existing = await claim(rec_id, scope, request_hash(scope, body.model_dump_json().encode()))
    if state == "mismatch":
        raise AppError(422, "idempotency_key_reused", "This Idempotency-Key was already used for a different prompt.")
    if state == "in_progress":
        return JSONResponse(
            {"detail": {"code": "request_in_progress", "message": "The original prompt is still being answered."}},
            status_code=409,
            headers={"X-Idempotency-Status": "in_progress"},
        )
    if state == "replay" and existing is not None:
        return StreamingResponse(_replay(existing.response_body), media_type="text/event-stream", headers={**SSE_HEADERS, "X-Idempotency-Status": "replayed"})

    q: asyncio.Queue = asyncio.Queue()
    task = asyncio.create_task(_run_chat(session_id, user.id, body.text.strip(), body.code, rec_id, q))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)

    async def stream():
        while True:
            item = await q.get()
            if item is None:
                break
            yield sse(*item)

    return StreamingResponse(stream(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/sessions/{session_id}/chat/estimate")
async def estimate(session_id: uuid.UUID, body: EstimateIn, user: Profile = Depends(require_candidate)) -> dict:
    """Pre-send estimate of what the draft prompt will cost, using the same context the server will send."""
    async with get_sessionmaker()() as db:
        s = await svc.load(db, session_id, candidate_id=user.id)
        ps = await svc.prompts(db, s.id)
        revs = await svc.revisions(db, s.id, s)
        run = await svc.latest_run(db, s.id)
        ctx = context.next_context_estimate(s, ps, revs, run)
        draft = count_tokens(body.text)
        completions = [p.completion_tokens for p in ps]
        reply = round(sum(completions) / len(completions)) if completions else 250
        return {"draft_tokens": draft, "context_tokens": ctx, "reply_estimate": reply, "total": draft + ctx + reply}
