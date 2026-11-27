"""Background scoring: final test runs, component scores, report text, the scorecard and the report email.

A session in phase "scoring" is scored exactly once. Final runs are stored as they finish, so a restarted job
(after a crash or a sandbox outage) reuses them instead of running the tests again.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import time
import uuid

from sqlalchemy import select

from app.core.config import settings
from app.core.db import get_sessionmaker
from app.core.logging import log
from app.models import Assignment, CodeRevision, Challenge, ProctorEvent, Profile, Prompt, Scorecard, TestRun
from app.sandbox.providers import SandboxProvider, SandboxUnavailable
from app.sandbox.runner import run_tests
from app.seed.seed import default_rubric
from app.services import integrity
from app.services import sessions as svc
from app.services.email import render, send_email
from app.services.judge import judge_prompt_quality, rule_feedback, write_feedback
from app.services.scoring import (
    Evidence,
    PromptView,
    RunView,
    efficiency,
    fmt,
    proctor_summary,
    r1,
    render as render_line,
    score_debug,
    score_improvement,
    score_prompt_quality,
    score_tests,
)

FINAL_KINDS = ("final_prebug", "final_debug")

_running: set[uuid.UUID] = set()
_last_start: dict[uuid.UUID, float] = {}
_tasks: set[asyncio.Task] = set()


class ScoringDeferred(Exception):
    """The sandbox stayed unavailable. The session stays in scoring and the sweeper retries later."""


def _claim(session_id: uuid.UUID) -> bool:
    if session_id in _running:
        return False
    _running.add(session_id)
    _last_start[session_id] = time.monotonic()
    return True


def schedule(session_id: uuid.UUID) -> bool:
    if not _claim(session_id):
        return False
    task = asyncio.create_task(_guarded(session_id))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    return True


def can_schedule_if_idle(session_id: uuid.UUID) -> bool:
    last = _last_start.get(session_id)
    if last is not None and time.monotonic() - last < settings.sweeper_interval_seconds:
        return False
    return session_id not in _running


def schedule_if_idle(session_id: uuid.UUID) -> bool:
    """Restarts scoring at most once per sweeper interval, so polling a deferred report never floods the sandbox."""
    if not can_schedule_if_idle(session_id):
        return False
    return schedule(session_id)


async def run_in_background(session_id: uuid.UUID) -> None:
    """Entry point for FastAPI BackgroundTasks in serverless environments."""
    if not _claim(session_id):
        return
    await _guarded(session_id)


def is_running(session_id: uuid.UUID) -> bool:
    return session_id in _running


async def _guarded(session_id: uuid.UUID) -> None:
    try:
        await score_session(session_id)
    except ScoringDeferred as exc:
        log.warning("scoring deferred for %s: %s", session_id, exc)
    except Exception:  # noqa: BLE001
        log.exception("scoring failed for %s", session_id)
    finally:
        _running.discard(session_id)
        if len(_last_start) > 2000:
            _last_start.clear()


def prompt_view(p: Prompt) -> PromptView:
    return PromptView(
        seq=p.seq,
        phase=p.phase,
        text=p.user_text,
        charged=p.charged_tokens,
        completion=p.completion_tokens,
        similarity=p.similarity_to_prev,
        pass_rate_after=p.pass_rate_after,
        warnings=list(p.warnings or []),
        created_at=p.created_at,
        context_before=p.context_tokens_before,
        context_after=p.context_tokens_after,
    )


def run_view(r: TestRun) -> RunView:
    return RunView(kind=r.kind, passed=r.passed, total=r.total, results=list(r.results or []), created_at=r.created_at)


async def _final_run(
    session_id: uuid.UUID,
    kind: str,
    rev: CodeRevision,
    language: str,
    challenge: Challenge,
    tests: list,
    executor: SandboxProvider | None = None,
    at: dt.datetime | None = None,
) -> RunView:
    """Runs every public and hidden test on one revision and stores the run."""
    outcome = None
    for attempt in range(settings.scoring_runner_retries + 1):
        try:
            outcome = await run_tests(code=rev.code, language=language, challenge=challenge, tests=tests, executor=executor)
            break
        except SandboxUnavailable as exc:
            if attempt >= settings.scoring_runner_retries:
                raise ScoringDeferred(str(exc)) from exc
            await asyncio.sleep(settings.scoring_runner_retry_seconds * (attempt + 1))
    assert outcome is not None
    async with get_sessionmaker()() as db:
        run = TestRun(
            session_id=session_id,
            revision_id=rev.id,
            kind=kind,
            passed=outcome.passed,
            total=outcome.total,
            results=outcome.results,
            duration_ms=outcome.duration_ms,
            **({"created_at": at} if at else {}),
        )
        db.add(run)
        await db.flush()
        await integrity.append(
            db,
            session_id,
            "final_test_run",
            {"kind": kind, "revision": rev.seq, "passed": outcome.passed, "total": outcome.total, "failed": [r["name"] for r in outcome.results if r["status"] != "pass"]},
            None,
            at=at,
        )
        await db.commit()
        return run_view(run)


async def score_session(session_id: uuid.UUID, *, executor: SandboxProvider | None = None, at: dt.datetime | None = None) -> None:
    """Scores one submitted session. `executor` and `at` are only passed by the synthetic seed."""
    maker = get_sessionmaker()
    async with maker() as db:
        s = await svc.load(db, session_id)
        if s.phase != "scoring":
            return
        ch = s.challenge
        tests = sorted(ch.tests, key=lambda t: t.ordinal)
        revs = await svc.revisions(db, s.id)
        by_id = {r.id: r for r in revs}
        final_rev = by_id.get(s.final_revision_id) if s.final_revision_id else None
        final_rev = final_rev or (revs[-1] if revs else None)
        site = s.mutation_site or {}
        bug_injected = s.bug_injected_at is not None
        bug_skipped = bool(site.get("skipped")) and not bug_injected
        prebug_rev = (by_id.get(s.pre_bug_revision_id) if s.pre_bug_revision_id else None) if bug_injected else final_rev
        existing = {
            r.kind: r
            for r in (
                await db.execute(select(TestRun).where(TestRun.session_id == s.id, TestRun.kind.in_(FINAL_KINDS)).order_by(TestRun.created_at))
            ).scalars()
        }
        prompts = [prompt_view(p) for p in await svc.prompts(db, s.id)]
        runs = [
            run_view(r)
            for r in (
                await db.execute(select(TestRun).where(TestRun.session_id == s.id, TestRun.kind.in_(svc.CANDIDATE_RUN_KINDS)).order_by(TestRun.created_at))
            ).scalars()
        ]
        events = [
            {"type": e.type, "severity": e.severity}
            for e in (await db.execute(select(ProctorEvent).where(ProctorEvent.session_id == s.id))).scalars()
        ]
        entry = (ch.signatures.get(s.language) or {}).get("entry", "")
        language = s.language
        meta = {
            "budget": s.token_budget,
            "tokens_used": s.tokens_used,
            "started_at": s.started_at,
            "submitted_at": s.submitted_at,
            "bug_injected_at": s.bug_injected_at,
            "auto_submitted": s.auto_submitted,
            "synthetic": s.synthetic,
        }

    prebug = run_view(existing["final_prebug"]) if "final_prebug" in existing else None
    if prebug is None and prebug_rev is not None:
        prebug = await _final_run(session_id, "final_prebug", prebug_rev, language, ch, tests, executor, at)
    final = None
    if bug_injected:
        final = run_view(existing["final_debug"]) if "final_debug" in existing else None
        if final is None and final_rev is not None:
            final = await _final_run(session_id, "final_debug", final_rev, language, ch, tests, executor, at)

    ev = Evidence(
        title=ch.title,
        statement=ch.statement,
        constraints=list(ch.constraints or []),
        entry=entry,
        language=language,
        rubric={**default_rubric(), **(ch.rubric or {})},
        required_specifics=list(ch.required_specifics or []),
        budget=meta["budget"],
        tokens_used=meta["tokens_used"],
        prompts=prompts,
        runs=runs,
        prebug=prebug,
        final=final,
        bug_injected=bug_injected,
        bug_skipped=bug_skipped,
        mutation_site=site,
        final_code=final_rev.code if final_rev else "",
        started_at=meta["started_at"],
        submitted_at=meta["submitted_at"],
        bug_injected_at=meta["bug_injected_at"],
        auto_submitted=meta["auto_submitted"],
    )
    # Synthetic sessions always use the rule engine, so seeding is deterministic and spends no model tokens.
    judged, judge_raw = (None, None) if meta["synthetic"] else await judge_prompt_quality(ev)
    components = [score_prompt_quality(ev, judged), score_improvement(ev), score_tests(ev), score_debug(ev)]
    eff = efficiency(ev)
    total = r1(sum(c["score"] for c in components))
    passed = total >= settings.pass_threshold
    if meta["synthetic"]:
        feedback = {**rule_feedback(ev, components, eff), "source": "rules"}
    else:
        feedback = await write_feedback(ev, components, eff)

    async with maker() as db:
        s = await svc.load(db, session_id, lock=True)
        if s.phase != "scoring":
            return
        card = await db.scalar(select(Scorecard).where(Scorecard.session_id == s.id))
        if card is None:
            card = Scorecard(session_id=s.id, total=total, original_total=total, passed=passed, components=components, efficiency=eff)
            db.add(card)
        card.total = total
        card.original_total = total
        card.passed = passed
        card.components = components
        card.efficiency = eff
        card.strengths = feedback["strengths"]
        card.improvements = feedback["improvements"]
        card.tips = feedback["tips"]
        card.proctor_summary = proctor_summary(events)
        card.judge_raw = {"prompt_quality": judge_raw, "feedback_source": feedback["source"], "feedback_model": feedback.get("model")}
        card.model = judged["model"] if judged else None
        s.phase = "completed"
        s.completed_at = at or svc.now()
        assignment = await db.get(Assignment, s.assignment_id)
        if assignment is not None:
            assignment.status = "completed"
        await integrity.append(
            db,
            s.id,
            "scored",
            {
                "total": total,
                "passed": passed,
                "components": {c["key"]: c["score"] for c in components},
                "efficiency": eff["rating"],
                "prompt_quality_method": "judge" if judged else "rules",
                "feedback_source": feedback["source"],
            },
            None,
            at=at,
        )
        await db.commit()
    log.info("session %s scored %s/100", session_id, fmt(total))
    await send_report(session_id)


def report_text(name: str, title: str, card: Scorecard, link: str) -> str:
    out = [f"Hi {name},", "", f"Your results for {title}: {fmt(card.total)} out of 100. {'Passed' if card.passed else 'Not passed'} (pass mark {fmt(settings.pass_threshold)}).", ""]
    for c in card.components:
        out.append(f"{c['label']}: {render_line(c)}")
        for ln in c.get("lines", []):
            if ln["kind"] == "deduction":
                out.append(f"  - {ln['text']} ({fmt(ln['points'])})")
    for heading, items in (("What you did well", card.strengths), ("Areas to improve", card.improvements), ("Tips for using AI efficiently", card.tips)):
        out += ["", heading] + [f"  - {i}" for i in items]
    eff = card.efficiency or {}
    out += ["", f"Token efficiency: {eff.get('rating', '')}. {eff.get('reason', '')}", "", f"Full report: {link}"]
    return "\n".join(out)


async def send_report(session_id: uuid.UUID) -> None:
    if not settings.email_reports_enabled:
        return
    async with get_sessionmaker()() as db:
        s = await svc.load(db, session_id)
        card = await db.scalar(select(Scorecard).where(Scorecard.session_id == s.id))
        cand = await db.get(Profile, s.candidate_id)
        if card is None or cand is None or card.emailed_at is not None or s.synthetic:
            return
        link = f"{settings.app_url.rstrip('/')}/candidate/report/{s.id}"
        name = cand.first_name or "there"
        html = render(
            "report.html",
            name=name,
            title=s.challenge.title,
            card=card,
            components=[{**c, "line": render_line(c)} for c in card.components],
            threshold=fmt(settings.pass_threshold),
            total=fmt(card.total),
            fmt=fmt,
            link=link,
        )
        text = report_text(name, s.challenge.title, card, link)
        try:
            sent = await send_email(cand.email, f"Your results for {s.challenge.title}", html, text)
            if sent:
                card.emailed_at = svc.now()
                card.email_error = None
            else:
                card.email_error = "SMTP is not configured, so the report was written to the server log instead."
        except Exception as exc:  # noqa: BLE001
            log.warning("report email failed for %s: %s", session_id, exc)
            card.email_error = f"{type(exc).__name__}: {exc}"[:500]
        await integrity.append(db, s.id, "report_emailed" if card.emailed_at else "report_email_failed", {"error": card.email_error}, None)
        await db.commit()
