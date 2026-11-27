"""Session loading, guards, revisions and serialization shared by the candidate endpoints."""

from __future__ import annotations

import datetime as dt
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.errors import AppError
from app.models import Challenge, CodeRevision, Prompt, TestRun, TestSession
from app.services import integrity
from app.services.context import next_context_estimate, unified_diff

ACTIVE = ("coding", "debug")


def now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


async def load(db: AsyncSession, session_id: uuid.UUID, *, candidate_id: uuid.UUID | None = None, lock: bool = False) -> TestSession:
    stmt = (
        select(TestSession)
        .where(TestSession.id == session_id)
        .options(selectinload(TestSession.challenge).selectinload(Challenge.tests), selectinload(TestSession.challenge).selectinload(Challenge.mutations))
    )
    if lock:
        stmt = stmt.with_for_update(of=TestSession)
    s = await db.scalar(stmt)
    if s is None or (candidate_id is not None and s.candidate_id != candidate_id):
        raise AppError(404, "not_found", "This test session was not found.")
    return s


def time_left(s: TestSession) -> float:
    if not s.deadline_at:
        return float(s.time_limit_minutes * 60)
    return (s.deadline_at - now()).total_seconds()


def is_expired(s: TestSession) -> bool:
    return s.deadline_at is not None and time_left(s) < -settings.timer_grace_seconds


def ensure_active(s: TestSession) -> None:
    if s.phase in ("scoring", "completed"):
        raise AppError(409, "session_closed", "This test has already been submitted.")
    if s.phase not in ACTIVE:
        raise AppError(409, "not_started", "Complete the pre-test checks to start the test.")
    if is_expired(s):
        raise AppError(409, "time_expired", "Time is up. Your latest work is being submitted.")


async def revisions(db: AsyncSession, session_id: uuid.UUID, s: TestSession | None = None) -> list[CodeRevision]:
    """All revisions, or with a session given, only those the candidate may see.

    During the debug stage, revisions before the injected bug are hidden from the candidate and from the
    assistant's context, otherwise a diff against the passing code would reveal the bug.
    """
    revs = list((await db.execute(select(CodeRevision).where(CodeRevision.session_id == session_id).order_by(CodeRevision.seq))).scalars())
    bug_seq = (s.mutation_site or {}).get("revision_seq") if s is not None else None
    if s is not None and s.phase == "debug" and bug_seq:
        revs = [r for r in revs if r.seq >= bug_seq]
    return revs


async def prompts(db: AsyncSession, session_id: uuid.UUID) -> list[Prompt]:
    return list((await db.execute(select(Prompt).where(Prompt.session_id == session_id).order_by(Prompt.seq))).scalars())


CANDIDATE_RUN_KINDS = ("public", "bug_check", "debug")


async def latest_run(db: AsyncSession, session_id: uuid.UUID, kinds: tuple[str, ...] = CANDIDATE_RUN_KINDS) -> TestRun | None:
    return await db.scalar(
        select(TestRun).where(TestRun.session_id == session_id, TestRun.kind.in_(kinds)).order_by(TestRun.created_at.desc()).limit(1)
    )


async def create_revision(db: AsyncSession, s: TestSession, code: str, source: str, actor: uuid.UUID | None = None) -> CodeRevision:
    last = await db.scalar(select(CodeRevision).where(CodeRevision.session_id == s.id).order_by(CodeRevision.seq.desc()).limit(1))
    seq = (last.seq if last else 0) + 1
    rev = CodeRevision(
        session_id=s.id,
        seq=seq,
        source=source,
        language=s.language,
        code=code,
        diff_from_prev=unified_diff(last.code, code, max_lines=400) if last else None,
    )
    db.add(rev)
    await db.flush()
    await integrity.append(
        db,
        s.id,
        "code_revision",
        {"revision": seq, "source": source, "chars": len(code), "lines": code.count("\n") + 1},
        actor,
    )
    return rev


async def revision_for_code(db: AsyncSession, s: TestSession, code: str, source: str = "manual", actor: uuid.UUID | None = None) -> CodeRevision:
    """Returns the latest revision if the code is unchanged, otherwise records a new one."""
    last = await db.scalar(select(CodeRevision).where(CodeRevision.session_id == s.id).order_by(CodeRevision.seq.desc()).limit(1))
    if last is not None and last.code == code:
        return last
    return await create_revision(db, s, code, source, actor)


async def submit(db: AsyncSession, s: TestSession, code: str | None, *, auto: bool, actor: uuid.UUID | None) -> CodeRevision | None:
    """Moves an active session to scoring. The caller commits and then schedules scoring.

    Past the deadline plus grace, the code in the request is ignored and the last autosaved draft is used,
    so work typed after time ran out never counts.
    """
    late = is_expired(s)
    if late or not code:
        code = (s.draft_state or {}).get("code") or None
    if code:
        rev = await revision_for_code(db, s, code, "submit", actor)
    else:
        rev = await db.scalar(select(CodeRevision).where(CodeRevision.session_id == s.id).order_by(CodeRevision.seq.desc()).limit(1))
    phase_before = s.phase
    t = now()
    s.final_revision_id = rev.id if rev else None
    s.submitted_at = t
    s.auto_submitted = auto or late
    s.phase = "scoring"
    s.scoring_started_at = t
    await integrity.append(
        db,
        s.id,
        "submitted",
        {
            "auto": s.auto_submitted,
            "late": late,
            "phase_before": phase_before,
            "revision": rev.seq if rev else None,
            "tokens_used": s.tokens_used,
            "seconds_left": int(time_left(s)),
        },
        actor,
    )
    return rev


async def next_prompt_seq(db: AsyncSession, session_id: uuid.UUID) -> int:
    return (await db.scalar(select(func.coalesce(func.max(Prompt.seq), 0)).where(Prompt.session_id == session_id))) + 1


def token_state(s: TestSession, ps: list[Prompt], revs: list[CodeRevision], run: TestRun | None) -> dict:
    charged = [p.charged_tokens for p in ps]
    completions = [p.completion_tokens for p in ps]
    return {
        "used": s.tokens_used,
        "budget": s.token_budget,
        "remaining": max(0, s.token_budget - s.tokens_used),
        "last_prompt_tokens": charged[-1] if charged else 0,
        "running_average": round(sum(charged) / len(charged)) if charged else 0,
        "avg_completion": round(sum(completions) / len(completions)) if completions else 250,
        "next_context_tokens": next_context_estimate(s, ps, revs, run),
        "system_tokens": s.system_tokens,
        "locked": s.tokens_used >= s.token_budget,
    }


def prompt_out(p: Prompt) -> dict:
    return {
        "id": str(p.id),
        "seq": p.seq,
        "phase": p.phase,
        "user_text": p.user_text,
        "assistant_text": p.assistant_text,
        "prompt_tokens": p.prompt_tokens,
        "completion_tokens": p.completion_tokens,
        "total_tokens": p.total_tokens,
        "charged_tokens": p.charged_tokens,
        "cached_tokens": p.cached_tokens,
        "est_cost": p.est_cost,
        "context_tokens_before": p.context_tokens_before,
        "context_tokens_after": p.context_tokens_after,
        "summarized": p.summarized,
        "similarity_to_prev": p.similarity_to_prev,
        "pass_rate_after": p.pass_rate_after,
        "warnings": p.warnings or [],
        "hints": p.hints or [],
        "revision_id": str(p.revision_id) if p.revision_id else None,
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


def revision_out(r: CodeRevision) -> dict:
    return {
        "id": str(r.id),
        "seq": r.seq,
        "source": r.source,
        "language": r.language,
        "code": r.code,
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


def run_out(r: TestRun | None) -> dict | None:
    if r is None:
        return None
    return {
        "id": str(r.id),
        "kind": r.kind,
        "passed": r.passed,
        "total": r.total,
        "results": r.results,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "revision_id": str(r.revision_id) if r.revision_id else None,
    }
