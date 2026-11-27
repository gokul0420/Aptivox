"""Reviewer dashboard: candidate table, scorecard detail, score overrides, analytics and the Excel export."""

from __future__ import annotations

import datetime as dt
import io
import math
import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import require_staff
from app.core.errors import AppError
from app.models import Challenge, IntegrityLog, ProctorEvent, Profile, Prompt, Recording, Scorecard, ScoreOverride, TestRun, TestSession
from app.services import integrity, report_view
from app.services import sessions as svc
from app.services import supabase_admin as sb
from app.services.context import unified_diff
from app.services.scoring import r1

router = APIRouter(prefix="/reviewer", tags=["reviewer"])

COMPONENT_KEYS = ("prompt_quality", "prompt_improvement", "tests", "debug")
EXPORT_HEADERS = ["Candidate", "Prompt Quality", "Prompt Improvement", "Test Cases", "Debug", "Total", "Tokens Used", "Budget", "Efficiency Percent", "Time Taken"]


def _iso(value: dt.datetime | None) -> str | None:
    return value.isoformat() if value else None


def status_of(s: TestSession, card: Scorecard | None) -> str:
    if s.phase == "pending":
        return "not_started"
    if s.phase in svc.ACTIVE:
        return "in_progress"
    if s.phase == "scoring" or card is None:
        return "scoring"
    return "completed"


def _taken(s: TestSession) -> int | None:
    if s.started_at and s.submitted_at:
        return max(0, round((s.submitted_at - s.started_at).total_seconds()))
    return None


async def _rows(db: AsyncSession, challenge_id: uuid.UUID | None = None, limit: int | None = None) -> list[dict]:
    stmt = select(TestSession).options(selectinload(TestSession.candidate), selectinload(TestSession.challenge)).order_by(TestSession.created_at.desc())
    if challenge_id is not None:
        stmt = stmt.where(TestSession.challenge_id == challenge_id)
    if limit:
        stmt = stmt.limit(limit)
    sessions = list((await db.execute(stmt)).scalars())
    ids = [s.id for s in sessions]
    if not ids:
        return []
    cards = {c.session_id: c for c in (await db.execute(select(Scorecard).where(Scorecard.session_id.in_(ids)))).scalars()}
    overrides = await report_view.overrides_by_card(db, [c.id for c in cards.values()])
    series: dict[uuid.UUID, list[int]] = defaultdict(list)
    for sid, charged in (await db.execute(select(Prompt.session_id, Prompt.charged_tokens).where(Prompt.session_id.in_(ids)).order_by(Prompt.session_id, Prompt.seq))).all():
        series[sid].append(charged)
    flags: dict[uuid.UUID, dict] = defaultdict(lambda: {"total": 0, "flagged": 0, "high": 0})
    counts = await db.execute(
        select(ProctorEvent.session_id, ProctorEvent.severity, func.count()).where(ProctorEvent.session_id.in_(ids)).group_by(ProctorEvent.session_id, ProctorEvent.severity)
    )
    for sid, severity, n in counts.all():
        f = flags[sid]
        f["total"] += n
        if severity in ("medium", "high"):
            f["flagged"] += n
        if severity == "high":
            f["high"] += n

    out = []
    for s in sessions:
        card = cards.get(s.id)
        ovs = overrides.get(card.id, []) if card else []
        scores = report_view.effective_scores(card, ovs) if card else {}
        eff = (card.efficiency or {}) if card else {}
        used_pct = s.tokens_used / max(1, s.token_budget) * 100
        cand = s.candidate
        out.append(
            {
                "session_id": str(s.id),
                "candidate": {
                    "id": str(s.candidate_id),
                    "name": cand.full_name if cand else "",
                    "email": cand.email if cand else "",
                    "synthetic": bool(cand and cand.synthetic),
                },
                "challenge": {"id": str(s.challenge_id), "title": s.challenge.title, "slug": s.challenge.slug},
                "language": s.language,
                "phase": s.phase,
                "status": status_of(s, card),
                "total": card.total if card else None,
                "original_total": card.original_total if card else None,
                "passed": card.passed if card else None,
                "overridden": bool(ovs),
                "components": {k: scores.get(k) for k in COMPONENT_KEYS} if card else None,
                "component_max": {c["key"]: float(c.get("max") or 0) for c in card.components or []} if card else None,
                "tokens_used": s.tokens_used,
                "budget": s.token_budget,
                "used_percent": r1(used_pct),
                "efficiency_percent": eff.get("efficiency_percent", r1(max(0.0, 100 - used_pct))),
                "efficiency_rating": eff.get("rating"),
                "proctor": flags[s.id],
                "token_series": series.get(s.id, []),
                "started_at": _iso(s.started_at),
                "submitted_at": _iso(s.submitted_at),
                "time_taken_seconds": _taken(s),
                "auto_submitted": s.auto_submitted,
            }
        )
    return out


@router.get("/sessions")
async def list_sessions(challenge_id: uuid.UUID | None = None, _: Profile = Depends(require_staff), db: AsyncSession = Depends(get_db)) -> dict:
    rows = await _rows(db, challenge_id)
    challenges = (await db.execute(select(Challenge.id, Challenge.title).order_by(Challenge.title))).all()
    return {
        "rows": rows,
        "challenges": [{"id": str(cid), "title": title} for cid, title in challenges],
        "pass_threshold": settings.pass_threshold,
    }


@router.get("/sessions/{session_id}")
async def session_detail(session_id: uuid.UUID, _: Profile = Depends(require_staff), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id)
    cand = await db.get(Profile, s.candidate_id)
    report = await report_view.report(db, s, staff=True)
    prompts = [svc.prompt_out(p) for p in await svc.prompts(db, s.id)]
    revisions = []
    prev_code: str | None = None
    for r in await svc.revisions(db, s.id):
        revisions.append({**svc.revision_out(r), "diff": r.diff_from_prev if r.diff_from_prev is not None else (unified_diff(prev_code, r.code, max_lines=400) if prev_code is not None else None)})
        prev_code = r.code
    runs = [svc.run_out(r) for r in (await db.execute(select(TestRun).where(TestRun.session_id == s.id).order_by(TestRun.created_at))).scalars()]

    entries = list((await db.execute(select(IntegrityLog).where(IntegrityLog.session_id == s.id).order_by(IntegrityLog.id))).scalars())
    chain = await integrity.verify_chain(db, s.id)

    events = list((await db.execute(select(ProctorEvent).where(ProctorEvent.session_id == s.id).order_by(ProctorEvent.created_at))).scalars())
    snapshots = await sb.signed_urls(settings.storage_bucket_evidence, [e.snapshot_path for e in events if e.snapshot_path])
    chunks = list((await db.execute(select(Recording).where(Recording.session_id == s.id).order_by(Recording.segment, Recording.chunk_index))).scalars())
    urls = await sb.signed_urls(settings.storage_bucket_recordings, [c.storage_path for c in chunks])
    segments: dict[int, dict] = {}
    for c in chunks:
        seg = segments.setdefault(c.segment, {"segment": c.segment, "started_at": _iso(c.segment_started_at), "mime_type": c.mime_type, "duration_ms": 0, "chunks": []})
        seg["duration_ms"] = max(seg["duration_ms"], c.started_ms + c.duration_ms)
        seg["chunks"].append({"index": c.chunk_index, "url": urls.get(c.storage_path), "started_ms": c.started_ms, "duration_ms": c.duration_ms, "bytes": c.bytes})

    card = await db.scalar(select(Scorecard).where(Scorecard.session_id == s.id))
    history = [report_view.override_out(o) for o in await report_view.overrides_for(db, card)] if card else []

    return {
        "report": report,
        "candidate": {
            "id": str(s.candidate_id),
            "name": cand.full_name if cand else "",
            "email": cand.email if cand else "",
            "skills": list(cand.skills or []) if cand else [],
            "synthetic": bool(cand and cand.synthetic),
        },
        "session": {
            "id": str(s.id),
            "phase": s.phase,
            "language": s.language,
            "started_at": _iso(s.started_at),
            "deadline_at": _iso(s.deadline_at),
            "submitted_at": _iso(s.submitted_at),
            "completed_at": _iso(s.completed_at),
            "auto_submitted": s.auto_submitted,
            "tokens_used": s.tokens_used,
            "budget": s.token_budget,
            "time_limit_minutes": s.time_limit_minutes,
            "mutation_site": s.mutation_site,
            "precheck": s.precheck,
            "pre_bug_revision_id": str(s.pre_bug_revision_id) if s.pre_bug_revision_id else None,
            "final_revision_id": str(s.final_revision_id) if s.final_revision_id else None,
        },
        "challenge": {"id": str(s.challenge_id), "title": s.challenge.title, "slug": s.challenge.slug},
        "prompts": prompts,
        "revisions": revisions,
        "runs": runs,
        "integrity": {
            **chain,
            "items": [
                {
                    "id": e.id,
                    "event_type": e.event_type,
                    "payload": e.payload,
                    "actor_id": str(e.actor_id) if e.actor_id else None,
                    "created_at": _iso(e.created_at),
                    "hash": e.hash,
                    "prev_hash": e.prev_hash,
                }
                for e in entries
            ],
        },
        "proctor": {
            "events": [
                {
                    "id": str(e.id),
                    "type": e.type,
                    "severity": e.severity,
                    "occurrence": e.occurrence,
                    "confidence": e.confidence,
                    "details": e.details,
                    "offset_ms": e.offset_ms,
                    "created_at": _iso(e.created_at),
                    "snapshot_url": snapshots.get(e.snapshot_path) if e.snapshot_path else None,
                    "snapshot_blurhash": e.snapshot_blurhash,
                }
                for e in events
            ],
            "recordings": sorted(segments.values(), key=lambda seg: seg["segment"]),
        },
        "overrides": history,
    }


class OverrideIn(BaseModel):
    component: str = Field(max_length=32)
    score: float
    reason: str = Field(max_length=2000)


@router.post("/sessions/{session_id}/overrides")
async def override_score(session_id: uuid.UUID, body: OverrideIn, user: Profile = Depends(require_staff), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, lock=True)
    card = await db.scalar(select(Scorecard).where(Scorecard.session_id == s.id).with_for_update())
    if card is None:
        raise AppError(409, "not_scored", "This session has not been scored yet.")
    comp = next((c for c in card.components if c["key"] == body.component), None)
    if comp is None:
        raise AppError(422, "unknown_component", "Unknown score component.")
    reason = body.reason.strip()
    if len(reason) < settings.override_reason_min_chars:
        raise AppError(422, "reason_required", f"Write a reason of at least {settings.override_reason_min_chars} characters.")
    score = r1(body.score)
    if math.isnan(score) or score < 0 or score > float(comp["max"]):
        raise AppError(422, "score_out_of_range", f"The score must be between 0 and {comp['max']}.")

    overrides = await report_view.overrides_for(db, card)
    previous = report_view.effective_scores(card, overrides)[comp["key"]]
    o = ScoreOverride(scorecard_id=card.id, component=comp["key"], original_score=comp["score"], override_score=score, reason=reason, reviewer_id=user.id)
    db.add(o)
    await db.flush()
    await db.refresh(o, attribute_names=["reviewer"])
    overrides.append(o)
    scores = report_view.effective_scores(card, overrides)
    card.total = r1(sum(scores.values()))
    card.passed = card.total >= settings.pass_threshold
    await integrity.append(
        db,
        s.id,
        "score_override",
        {
            "component": comp["key"],
            "engine_score": comp["score"],
            "previous": previous,
            "override": score,
            "reason": reason,
            "total": card.total,
            "original_total": card.original_total,
            "passed": card.passed,
        },
        user.id,
    )
    await db.commit()
    return {
        "scorecard": report_view.scorecard_out(card, overrides, staff=True),
        "overrides": [report_view.override_out(x) for x in overrides],
    }


def _correctness(row: dict) -> float:
    """Test Cases plus Debug as a percent of their combined maximum under the challenge's rubric."""
    comps = row["components"] or {}
    maxes = row.get("component_max") or {}
    top = (maxes.get("tests") or 0) + (maxes.get("debug") or 0)
    return r1(((comps.get("tests") or 0) + (comps.get("debug") or 0)) / top * 100) if top else 0.0


def _pearson(xs: list[float], ys: list[float]) -> float | None:
    n = len(xs)
    if n < 3:
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    sx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    sy = math.sqrt(sum((y - my) ** 2 for y in ys))
    if not sx or not sy:
        return None
    return round(sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / (sx * sy), 2)


@router.get("/analytics")
async def analytics(challenge_id: uuid.UUID | None = None, _: Profile = Depends(require_staff), db: AsyncSession = Depends(get_db)) -> dict:
    rows = [r for r in await _rows(db, challenge_id) if r["status"] == "completed"]
    points = [
        {
            "session_id": r["session_id"],
            "candidate": r["candidate"]["name"] or r["candidate"]["email"],
            "challenge": r["challenge"]["title"],
            "tokens_used": r["tokens_used"],
            "budget": r["budget"],
            "used_percent": r["used_percent"],
            "correctness": _correctness(r),
            "total": r["total"],
            "passed": r["passed"],
            "efficiency_rating": r["efficiency_rating"],
        }
        for r in rows
    ]
    n = len(points)
    return {
        "points": points,
        "summary": {
            "count": n,
            "average_total": r1(sum(p["total"] for p in points) / n) if n else None,
            "pass_rate": r1(sum(1 for p in points if p["passed"]) / n * 100) if n else None,
            "average_tokens": round(sum(p["tokens_used"] for p in points) / n) if n else None,
            "average_correctness": r1(sum(p["correctness"] for p in points) / n) if n else None,
            "tokens_vs_correctness": _pearson([p["tokens_used"] for p in points], [p["correctness"] for p in points]),
        },
    }


def build_workbook(rows: list[dict]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Results"
    ws.append(EXPORT_HEADERS)
    for r in rows:
        c = r["components"] or {}
        ws.append(
            [
                r["candidate"]["name"] or r["candidate"]["email"],
                c.get("prompt_quality"),
                c.get("prompt_improvement"),
                c.get("tests"),
                c.get("debug"),
                r["total"],
                r["tokens_used"],
                r["budget"],
                (r["efficiency_percent"] or 0) / 100,
                dt.timedelta(seconds=r["time_taken_seconds"] or 0),
            ]
        )
    formats = {2: "0.0", 3: "0.0", 4: "0.0", 5: "0.0", 6: "0.0", 7: "#,##0", 8: "#,##0", 9: "0.0%", 10: "[h]:mm:ss"}
    widths = [28, 15, 19, 12, 10, 10, 13, 10, 18, 12]
    for col, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(col)].width = width
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            if cell.column in formats:
                cell.number_format = formats[cell.column]
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = ws.dimensions

    detail = wb.create_sheet("Details")
    detail.append(["Candidate", "Email", "Challenge", "Language", "Submitted", "Auto submitted", "Passed", "Efficiency rating", "Proctor flags", "High severity flags", "Synthetic"])
    for r in rows:
        submitted = dt.datetime.fromisoformat(r["submitted_at"]).replace(tzinfo=None) if r["submitted_at"] else None
        detail.append(
            [
                r["candidate"]["name"],
                r["candidate"]["email"],
                r["challenge"]["title"],
                r["language"],
                submitted,
                "Yes" if r["auto_submitted"] else "No",
                "Yes" if r["passed"] else "No",
                r["efficiency_rating"],
                r["proctor"]["flagged"],
                r["proctor"]["high"],
                "Yes" if r["candidate"]["synthetic"] else "No",
            ]
        )
    for col, width in enumerate([28, 32, 28, 12, 20, 15, 9, 18, 14, 18, 11], start=1):
        detail.column_dimensions[get_column_letter(col)].width = width
    for cell in detail[1]:
        cell.font = Font(bold=True)
    for row in detail.iter_rows(min_row=2, min_col=5, max_col=5):
        for cell in row:
            cell.number_format = "yyyy-mm-dd hh:mm"
    detail.freeze_panes = "B2"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@router.get("/export.xlsx")
async def export_xlsx(challenge_id: uuid.UUID | None = None, _: Profile = Depends(require_staff), db: AsyncSession = Depends(get_db)) -> Response:
    rows = [r for r in await _rows(db, challenge_id) if r["status"] == "completed"][: settings.export_max_rows]
    if not rows:
        raise AppError(404, "nothing_to_export", "There are no scored sessions to export yet.")
    slug = rows[0]["challenge"]["slug"] if challenge_id else "all-challenges"
    filename = f"assessment-results-{slug}-{svc.now():%Y%m%d-%H%M}.xlsx"
    return Response(
        content=build_workbook(rows),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )
