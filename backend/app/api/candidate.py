"""Candidate dashboard: assigned tests, previous results and areas to improve drawn from past scorecards."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.me import profile_out
from app.api.sessions import my_assignments
from app.core.config import settings
from app.core.db import get_db
from app.core.deps import require_candidate
from app.models import Profile, Scorecard, TestSession
from app.services import report_view
from app.services.scoring import r1

router = APIRouter(prefix="/candidate", tags=["candidate"])


@router.get("/dashboard")
async def dashboard(user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    assignments = await my_assignments(user, db)
    sessions = list(
        (
            await db.execute(
                select(TestSession)
                .where(TestSession.candidate_id == user.id, TestSession.phase == "completed")
                .options(selectinload(TestSession.challenge))
                .order_by(TestSession.submitted_at.desc())
            )
        ).scalars()
    )
    cards = {c.session_id: c for c in (await db.execute(select(Scorecard).where(Scorecard.session_id.in_([s.id for s in sessions])))).scalars()} if sessions else {}
    overrides = await report_view.overrides_by_card(db, [c.id for c in cards.values()])

    history = []
    totals: dict[str, dict] = {}
    for s in sessions:
        card = cards.get(s.id)
        if card is None:
            continue
        scores = report_view.effective_scores(card, overrides.get(card.id, []))
        comps = []
        for c in card.components:
            score = scores.get(c["key"], c["score"])
            comps.append({"key": c["key"], "label": c["label"], "score": score, "max": c["max"], "band": c.get("band")})
            t = totals.setdefault(c["key"], {"key": c["key"], "label": c["label"], "max": c["max"], "shares": [], "latest_summary": None})
            t["shares"].append(score / float(c["max"]) if c["max"] else 0)
            if t["latest_summary"] is None:
                t["latest_summary"] = c.get("summary")
        eff = card.efficiency or {}
        history.append(
            {
                "session_id": str(s.id),
                "challenge_title": s.challenge.title,
                "language": s.language,
                "submitted_at": s.submitted_at.isoformat() if s.submitted_at else None,
                "total": card.total,
                "passed": card.passed,
                "components": comps,
                "efficiency_rating": eff.get("rating"),
                "efficiency_percent": eff.get("efficiency_percent"),
                "tokens_used": s.tokens_used,
                "budget": s.token_budget,
            }
        )

    areas = []
    for t in totals.values():
        avg = sum(t["shares"]) / len(t["shares"])
        latest = t["shares"][0]
        oldest = t["shares"][-1]
        areas.append(
            {
                "key": t["key"],
                "label": t["label"],
                "average_percent": r1(avg * 100),
                "latest_percent": r1(latest * 100),
                "trend": None if len(t["shares"]) < 2 else ("up" if latest > oldest + 0.05 else "down" if latest < oldest - 0.05 else "flat"),
                "latest_summary": t["latest_summary"],
                "weak": avg * 100 < settings.improvement_area_percent,
            }
        )
    areas.sort(key=lambda a: a["average_percent"])

    latest_card = cards.get(sessions[0].id) if sessions else None
    n = len(history)
    return {
        "profile": profile_out(user),
        "assignments": assignments,
        "history": history,
        "improvement_areas": areas,
        "latest_improvements": list(latest_card.improvements or []) if latest_card else [],
        "latest_tips": list(latest_card.tips or []) if latest_card else [],
        "stats": {
            "completed": n,
            "passed": sum(1 for h in history if h["passed"]),
            "average_total": r1(sum(h["total"] for h in history) / n) if n else None,
            "best_total": max((h["total"] for h in history), default=None),
            "pass_threshold": settings.pass_threshold,
        },
    }
