"""Report and scorecard serialization shared by the candidate report and the reviewer scorecard."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.models import Profile, Scorecard, ScoreOverride, TestRun, TestSession
from app.services import sessions as svc

FINAL_KINDS = ("final_prebug", "final_debug")
HIDDEN_KEEP = ("id", "name", "category", "visibility", "status", "duration_ms")


def _iso(value) -> str | None:
    return value.isoformat() if value else None


def latest_overrides(overrides: list[ScoreOverride]) -> dict[str, ScoreOverride]:
    latest: dict[str, ScoreOverride] = {}
    for o in sorted(overrides, key=lambda o: o.created_at):
        latest[o.component] = o
    return latest


def effective_scores(card: Scorecard, overrides: list[ScoreOverride]) -> dict[str, float]:
    """Component scores after reviewer overrides. The engine's scores stay in `card.components`."""
    latest = latest_overrides(overrides)
    return {c["key"]: (latest[c["key"]].override_score if c["key"] in latest else c["score"]) for c in card.components}


def override_out(o: ScoreOverride) -> dict:
    return {
        "id": str(o.id),
        "component": o.component,
        "original_score": o.original_score,
        "override_score": o.override_score,
        "reason": o.reason,
        "reviewer": o.reviewer.full_name if o.reviewer else "Reviewer",
        "created_at": _iso(o.created_at),
    }


def scorecard_out(card: Scorecard, overrides: list[ScoreOverride], *, staff: bool) -> dict:
    latest = latest_overrides(overrides)
    components = []
    for c in card.components:
        o = latest.get(c["key"])
        components.append(
            {
                **c,
                "override": None
                if o is None
                else {
                    "score": o.override_score,
                    "original_score": o.original_score,
                    "reason": o.reason,
                    "reviewer": o.reviewer.full_name if o.reviewer else "Reviewer",
                    "created_at": _iso(o.created_at),
                },
            }
        )
    out = {
        "session_id": str(card.session_id),
        "total": card.total,
        "original_total": card.original_total,
        "passed": card.passed,
        "pass_threshold": settings.pass_threshold,
        "components": components,
        "strengths": card.strengths or [],
        "improvements": card.improvements or [],
        "tips": card.tips or [],
        "efficiency": card.efficiency or {},
        "feedback_source": (card.judge_raw or {}).get("feedback_source", "rules"),
        "created_at": _iso(card.created_at),
        "emailed_at": _iso(card.emailed_at),
    }
    if staff:
        out["proctor_summary"] = card.proctor_summary or {}
        out["email_error"] = card.email_error
        out["judge_model"] = card.model
    return out


def candidate_results(results: list[dict]) -> list[dict]:
    """Hidden test inputs and expected values stay private, even after the test."""
    out = []
    for r in results:
        if r.get("visibility") == "hidden":
            out.append({**{k: r.get(k) for k in HIDDEN_KEEP}, "input": "Hidden", "expected": "", "actual": None, "error": None, "stdout": None})
        else:
            out.append(r)
    return out


async def overrides_for(db: AsyncSession, card: Scorecard) -> list[ScoreOverride]:
    return (await overrides_by_card(db, [card.id])).get(card.id, [])


async def overrides_by_card(db: AsyncSession, card_ids: list) -> dict:
    out: dict = {}
    if not card_ids:
        return out
    rows = await db.execute(
        select(ScoreOverride).where(ScoreOverride.scorecard_id.in_(card_ids)).options(selectinload(ScoreOverride.reviewer)).order_by(ScoreOverride.created_at)
    )
    for o in rows.scalars():
        out.setdefault(o.scorecard_id, []).append(o)
    return out


async def report(db: AsyncSession, s: TestSession, *, staff: bool) -> dict:
    cand = await db.get(Profile, s.candidate_id)
    taken = (s.submitted_at - s.started_at).total_seconds() if s.submitted_at and s.started_at else None
    site = s.mutation_site or {}
    base = {
        "session_id": str(s.id),
        "phase": s.phase,
        "language": s.language,
        "challenge_title": s.challenge.title,
        "candidate_name": cand.full_name if cand else "",
        "submitted_at": _iso(s.submitted_at),
        "time_taken_seconds": round(taken) if taken is not None else None,
        "auto_submitted": s.auto_submitted,
        "bug": {"description": site.get("description"), "line": site.get("line")} if s.bug_injected_at else None,
        "scorecard": None,
        "prebug_run": None,
        "final_run": None,
    }
    if s.phase in ("pending", *svc.ACTIVE):
        return {**base, "status": "in_progress"}
    card = await db.scalar(select(Scorecard).where(Scorecard.session_id == s.id))
    if card is None:
        return {**base, "status": "scoring"}
    runs = {
        r.kind: r
        for r in (await db.execute(select(TestRun).where(TestRun.session_id == s.id, TestRun.kind.in_(FINAL_KINDS)).order_by(TestRun.created_at))).scalars()
    }

    def run(kind: str) -> dict | None:
        out = svc.run_out(runs.get(kind))
        if out is not None and not staff:
            out["results"] = candidate_results(out["results"])
        return out

    return {
        **base,
        "status": "ready",
        "scorecard": scorecard_out(card, await overrides_for(db, card), staff=staff),
        "prebug_run": run("final_prebug"),
        "final_run": run("final_debug"),
    }
