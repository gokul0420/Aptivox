"""Candidate session lifecycle: assignments, consent, pre-checks, start and resume, state and autosave."""

from __future__ import annotations

import datetime as dt
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import require_candidate
from app.core.errors import AppError
from app.models import Assignment, Challenge, ProctorEvent, Profile, Scorecard, TestSession
from app.sandbox.runner import input_display
from app.services import integrity
from app.services import sessions as svc

router = APIRouter(tags=["sessions"])


def challenge_summary(ch: Challenge) -> dict:
    return {
        "id": str(ch.id),
        "slug": ch.slug,
        "title": ch.title,
        "difficulty": ch.difficulty,
        "languages": ch.languages,
        "time_limit_minutes": ch.time_limit_minutes,
        "token_budget": ch.token_budget,
        "active": ch.active,
        "public_test_count": sum(1 for t in ch.tests if t.visibility == "public"),
        "hidden_test_count": sum(1 for t in ch.tests if t.visibility == "hidden"),
    }


def challenge_for_candidate(ch: Challenge) -> dict:
    return {
        "id": str(ch.id),
        "title": ch.title,
        "difficulty": ch.difficulty,
        "statement": ch.statement,
        "constraints": ch.constraints,
        "samples": ch.samples,
        "languages": ch.languages,
        "signatures": {k: {"entry": v.get("entry"), "starter": v.get("starter")} for k, v in ch.signatures.items()},
        "public_tests": [
            {"id": str(t.id), "name": t.name, "category": t.category, "input": input_display(ch, t.args), "expected": json.dumps(t.expected)[:400]}
            for t in sorted(ch.tests, key=lambda t: t.ordinal)
            if t.visibility == "public"
        ],
        "hidden_test_count": sum(1 for t in ch.tests if t.visibility == "hidden"),
        "time_limit_minutes": ch.time_limit_minutes,
        "token_budget": ch.token_budget,
    }


def bug_info(s: TestSession, failing: list[str]) -> dict | None:
    if not s.bug_injected_at:
        return None
    return {
        "injected_at": s.bug_injected_at.isoformat(),
        "message": "A bug was introduced into your passing solution. Find it and fix it, then run the tests again.",
        "failing_tests": failing,
        "revision_id": (s.mutation_site or {}).get("revision_id"),
    }


async def state_out(db: AsyncSession, s: TestSession) -> dict:
    ps = await svc.prompts(db, s.id)
    revs = await svc.revisions(db, s.id, s)
    run = await svc.latest_run(db, s.id)
    flags = await db.scalar(select(func.count()).select_from(ProctorEvent).where(ProctorEvent.session_id == s.id))
    failing = (s.mutation_site or {}).get("failing_tests", [])
    return {
        "id": str(s.id),
        "assignment_id": str(s.assignment_id),
        "phase": s.phase,
        "language": s.language,
        "server_now": svc.now().isoformat(),
        "started_at": s.started_at.isoformat() if s.started_at else None,
        "deadline_at": s.deadline_at.isoformat() if s.deadline_at else None,
        "consent_at": s.consent_at.isoformat() if s.consent_at else None,
        "submitted_at": s.submitted_at.isoformat() if s.submitted_at else None,
        "time_limit_minutes": s.time_limit_minutes,
        "challenge": challenge_for_candidate(s.challenge),
        "tokens": svc.token_state(s, ps, revs, run),
        "prompts": [svc.prompt_out(p) for p in ps],
        "revisions": [svc.revision_out(r) for r in revs],
        "last_run": svc.run_out(run),
        "bug": bug_info(s, failing),
        "draft": s.draft_state,
        "precheck": s.precheck,
        "recording_segment": s.recording_segment,
        "proctor_flags": flags or 0,
    }


@router.get("/candidate/assignments")
async def my_assignments(user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (
        await db.execute(
            select(Assignment)
            .where(Assignment.candidate_id == user.id)
            .options(selectinload(Assignment.challenge).selectinload(Challenge.tests))
            .order_by(Assignment.created_at.desc())
        )
    ).scalars().all()
    sessions = {
        s.assignment_id: s
        for s in (await db.execute(select(TestSession).where(TestSession.candidate_id == user.id))).scalars()
    }
    cards: dict = {}
    if sessions:
        ids = [s.id for s in sessions.values()]
        cards = {c.session_id: c for c in (await db.execute(select(Scorecard).where(Scorecard.session_id.in_(ids)))).scalars()}
    out = []
    for a in rows:
        s = sessions.get(a.id)
        card = cards.get(s.id) if s else None
        out.append(
            {
                "assignment_id": str(a.id),
                "status": a.status,
                "due_at": a.due_at.isoformat() if a.due_at else None,
                "challenge": challenge_summary(a.challenge),
                "session": None
                if s is None
                else {
                    "id": str(s.id),
                    "phase": s.phase,
                    "language": s.language,
                    "started_at": s.started_at.isoformat() if s.started_at else None,
                    "submitted_at": s.submitted_at.isoformat() if s.submitted_at else None,
                    "total": card.total if card else None,
                    "passed": card.passed if card else None,
                },
            }
        )
    return out


class StartIn(BaseModel):
    language: Literal["python", "javascript"]


@router.post("/assignments/{assignment_id}/session")
async def create_session(assignment_id: uuid.UUID, body: StartIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    a = await db.scalar(
        select(Assignment).where(Assignment.id == assignment_id).options(selectinload(Assignment.challenge)).with_for_update(of=Assignment)
    )
    if a is None or a.candidate_id != user.id:
        raise AppError(404, "not_found", "This assignment was not found.")
    if a.due_at and a.due_at < svc.now():
        raise AppError(409, "assignment_expired", "This assignment is past its due date.")
    if body.language not in a.challenge.languages:
        raise AppError(422, "language_unsupported", "This challenge does not support that language.")
    s = await db.scalar(select(TestSession).where(TestSession.assignment_id == a.id))
    if s is None and not a.challenge.active:
        raise AppError(409, "challenge_inactive", "This test is not available right now. Contact the administrator.")
    if s is None:
        s = TestSession(
            assignment_id=a.id,
            candidate_id=user.id,
            challenge_id=a.challenge_id,
            language=body.language,
            phase="pending",
            token_budget=a.challenge.token_budget,
            time_limit_minutes=a.challenge.time_limit_minutes,
        )
        db.add(s)
        await db.flush()
        await integrity.append(db, s.id, "session_created", {"language": body.language, "budget": s.token_budget, "time_limit_minutes": s.time_limit_minutes}, user.id)
        a.status = "started"
    elif s.phase == "pending" and s.language != body.language:
        s.language = body.language
    await db.commit()
    return {"session_id": str(s.id), "phase": s.phase}


class ConsentIn(BaseModel):
    camera: bool
    microphone: bool
    recording: bool
    terms_version: str = Field(default="1", max_length=20)


@router.post("/sessions/{session_id}/consent")
async def consent(session_id: uuid.UUID, body: ConsentIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    if not (body.camera and body.microphone and body.recording):
        raise AppError(422, "consent_required", "Camera, microphone and recording consent are required to take this test.")
    if s.consent_at is None:
        s.consent_at = svc.now()
        await integrity.append(db, s.id, "consent_given", body.model_dump(), user.id)
    await db.commit()
    return {"consent_at": s.consent_at.isoformat()}


class PrecheckIn(BaseModel):
    camera_ok: bool
    mic_ok: bool
    mic_peak: float = Field(ge=0, le=1)
    background_ok: bool
    background_density: float = Field(ge=0, le=1)
    faces_detected: int = Field(ge=0, le=20)
    fullscreen_supported: bool
    camera_label: str | None = Field(default=None, max_length=200)
    mic_label: str | None = Field(default=None, max_length=200)
    user_agent: str | None = Field(default=None, max_length=400)
    screen: str | None = Field(default=None, max_length=40)


@router.post("/sessions/{session_id}/precheck")
async def precheck(session_id: uuid.UUID, body: PrecheckIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    if s.consent_at is None:
        raise AppError(409, "consent_missing", "Give consent before running the device checks.")
    if not (body.camera_ok and body.mic_ok):
        raise AppError(422, "devices_required", "A working camera and microphone are required.")
    if body.faces_detected != 1:
        raise AppError(422, "face_required", "Exactly one face must be visible in the camera.")
    data = body.model_dump()
    data["checked_at"] = svc.now().isoformat()
    s.precheck = data
    await integrity.append(db, s.id, "precheck_passed", data, user.id)
    await db.commit()
    return {"ok": True}


@router.post("/sessions/{session_id}/begin")
async def begin(session_id: uuid.UUID, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    if s.phase in ("scoring", "completed"):
        raise AppError(409, "session_closed", "This test has already been submitted.")
    if s.consent_at is None or s.precheck is None:
        raise AppError(409, "precheck_missing", "Complete consent and the device checks first.")
    if s.phase == "pending":
        start = svc.now()
        s.phase = "coding"
        s.started_at = start
        s.deadline_at = start + dt.timedelta(minutes=s.time_limit_minutes)
        starter = s.challenge.signatures.get(s.language, {}).get("starter", "")
        await svc.create_revision(db, s, starter, "starter", user.id)
        await integrity.append(
            db,
            s.id,
            "session_started",
            {"deadline_at": s.deadline_at.isoformat(), "time_limit_minutes": s.time_limit_minutes, "token_budget": s.token_budget, "language": s.language},
            user.id,
        )
    else:
        svc.ensure_active(s)
        s.recording_segment += 1
        await integrity.append(db, s.id, "session_resumed", {"segment": s.recording_segment, "time_left_seconds": int(svc.time_left(s))}, user.id)
    await db.commit()
    return await state_out(db, s)


@router.get("/sessions/{session_id}/state")
async def state(session_id: uuid.UUID, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id)
    return await state_out(db, s)


class DraftIn(BaseModel):
    code: str | None = Field(default=None, max_length=100_000)
    chat_draft: str | None = Field(default=None, max_length=8000)
    active_revision_id: str | None = Field(default=None, max_length=64)
    client_saved_at: str | None = Field(default=None, max_length=40)


@router.put("/sessions/{session_id}/draft")
async def save_draft(session_id: uuid.UUID, body: DraftIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    if s.phase not in svc.ACTIVE:
        raise AppError(409, "session_closed", "This test is not active.")
    if svc.is_expired(s):
        raise AppError(409, "time_expired", "Time is up. Your latest work is being submitted.")
    saved_at = svc.now().isoformat()
    s.draft_state = {**body.model_dump(exclude={"client_saved_at"}), "saved_at": saved_at}
    await db.commit()
    return {"saved_at": saved_at, "autosave_ms": settings.autosave_debounce_ms}
