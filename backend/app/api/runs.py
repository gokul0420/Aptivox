"""Public test runs. The first full pass in the coding stage injects a deterministic bug and starts debugging."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.core.db import get_sessionmaker
from app.core.deps import require_candidate
from app.core.errors import AppError
from app.core.logging import log
from app.models import Profile, TestRun
from app.sandbox.providers import SandboxUnavailable
from app.sandbox.runner import RunOutcome, run_tests
from app.services import integrity, mutation
from app.services import sessions as svc

router = APIRouter(tags=["runs"])


class RunIn(BaseModel):
    code: str = Field(min_length=1, max_length=100_000)
    language: Literal["python", "javascript"] | None = None


async def _run(code: str, language: str, challenge, tests) -> RunOutcome:
    try:
        return await run_tests(code=code, language=language, challenge=challenge, tests=tests)
    except SandboxUnavailable as exc:
        raise AppError(503, "sandbox_unavailable", "The code runner is unavailable. Your code is saved; try again shortly.") from exc


@router.post("/sessions/{session_id}/run")
async def run_public(session_id: uuid.UUID, body: RunIn, user: Profile = Depends(require_candidate)) -> dict:
    maker = get_sessionmaker()
    async with maker() as db:
        s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
        svc.ensure_active(s)
        if body.language and body.language != s.language:
            raise AppError(409, "language_mismatch", f"This test is in {s.language}.")
        revision = await svc.revision_for_code(db, s, body.code, "manual", user.id)
        challenge = s.challenge
        language = s.language
        public = sorted((t for t in challenge.tests if t.visibility == "public"), key=lambda t: t.ordinal)
        phase = s.phase
        revision_id, revision_seq = revision.id, revision.seq
        await db.commit()

    outcome = await _run(body.code, language, challenge, public)

    async with maker() as db:
        s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
        ps = await svc.prompts(db, s.id)
        last_prompt = ps[-1] if ps else None
        run = TestRun(
            session_id=s.id,
            revision_id=revision_id,
            kind="public" if phase == "coding" else "debug",
            passed=outcome.passed,
            total=outcome.total,
            results=outcome.results,
            duration_ms=outcome.duration_ms,
            prompt_seq=last_prompt.seq if last_prompt else None,
        )
        db.add(run)
        if last_prompt is not None and outcome.total:
            last_prompt.pass_rate_after = round(outcome.passed / outcome.total, 4)
        await db.flush()
        await integrity.append(
            db,
            s.id,
            "test_run",
            {
                "kind": run.kind,
                "revision": revision_seq,
                "passed": outcome.passed,
                "total": outcome.total,
                "failed": [r["name"] for r in outcome.results if r["status"] != "pass"],
                "error": outcome.error,
            },
            user.id,
        )
        await db.commit()
        inject_now = phase == "coding" and s.phase == "coding" and outcome.all_passed and s.bug_injected_at is None

    response_run, mutation_info, bug_revision = run, None, None
    if inject_now:
        injected = await mutation.inject(challenge, language, body.code, public)
        async with maker() as db:
            s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
            if s.phase == "coding" and s.bug_injected_at is None:
                s.pre_bug_revision_id = revision_id
                if injected is None:
                    log.warning("no mutation applied for session %s", s.id)
                    s.mutation_site = {"skipped": True, "reason": "No mutation produced a failing public test."}
                    await integrity.append(db, s.id, "bug_injection_skipped", {"revision": revision_seq}, None)
                else:
                    bug_rev = await svc.create_revision(db, s, injected.mutant.code, "bug", None)
                    failing = [r["name"] for r in injected.outcome.results if r["status"] != "pass"]
                    s.phase = "debug"
                    s.bug_injected_at = svc.now()
                    s.bug_mutation_id = injected.mutation.id if injected.mutation else None
                    s.mutation_site = {
                        "operator": injected.mutant.operator,
                        "line": injected.mutant.line,
                        "before": injected.mutant.before,
                        "after": injected.mutant.after,
                        "description": injected.mutant.description,
                        "revision_id": str(bug_rev.id),
                        "revision_seq": bug_rev.seq,
                        "pre_bug_revision_seq": revision_seq,
                        "failing_tests": failing,
                    }
                    check = TestRun(
                        session_id=s.id,
                        revision_id=bug_rev.id,
                        kind="bug_check",
                        passed=injected.outcome.passed,
                        total=injected.outcome.total,
                        results=injected.outcome.results,
                        duration_ms=injected.outcome.duration_ms,
                        prompt_seq=run.prompt_seq,
                    )
                    db.add(check)
                    await db.flush()
                    await integrity.append(
                        db,
                        s.id,
                        "bug_injected",
                        {
                            "operator": injected.mutant.operator,
                            "line": injected.mutant.line,
                            "pre_bug_revision": revision_seq,
                            "bug_revision": bug_rev.seq,
                            "failing_tests": failing,
                        },
                        None,
                    )
                    response_run, bug_revision = check, bug_rev
                    mutation_info = {
                        "injected_at": s.bug_injected_at.isoformat(),
                        "message": "A bug was introduced into your passing solution. Find it and fix it, then run the tests again.",
                        "failing_tests": failing,
                        "revision_id": str(bug_rev.id),
                    }
            await db.commit()

    async with maker() as db:
        s = await svc.load(db, session_id, candidate_id=user.id)
        ps = await svc.prompts(db, s.id)
        revs = await svc.revisions(db, s.id, s)
        return {
            "run": svc.run_out(response_run),
            "phase": s.phase,
            "mutation": mutation_info,
            "revision": svc.revision_out(bug_revision) if bug_revision else None,
            "tokens": svc.token_state(s, ps, revs, response_run),
        }
