"""Proctoring events, evidence snapshots and recording chunks. Events never end a test; they are evidence."""

from __future__ import annotations

import datetime as dt
import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_db
from app.core.deps import require_candidate
from app.core.errors import AppError
from app.models import ProctorEvent, Profile, Recording
from app.services import integrity, supabase_admin
from app.services import sessions as svc

router = APIRouter(tags=["proctor"])

LEVELS = ["low", "medium", "high"]

# Base severity per event type. Repeats escalate: third occurrence +1 level, sixth +1 more.
BASE_SEVERITY: dict[str, str] = {
    "face_missing": "medium",
    "multiple_faces": "high",
    "gaze_away": "low",
    "phone_detected": "high",
    "book_detected": "medium",
    "device_detected": "medium",
    "extra_person": "high",
    "tab_hidden": "medium",
    "window_blur": "low",
    "fullscreen_exit": "medium",
    "paste_large": "medium",
    "copy": "low",
    "idle": "low",
    "idle_return": "low",
    "camera_lost": "high",
    "mic_muted": "medium",
    "recording_error": "low",
}
# Informational entries recorded in the log but not counted as flags.
INFO_ONLY = {"idle_return", "recording_error"}


def escalate(event_type: str, occurrence: int, client: str | None) -> str:
    base = LEVELS.index(BASE_SEVERITY[event_type])
    if client in LEVELS:
        base = max(base, LEVELS.index(client))
    bump = (1 if occurrence >= 3 else 0) + (1 if occurrence >= 6 else 0)
    return LEVELS[min(2, base + bump)]


class EventIn(BaseModel):
    type: str = Field(max_length=40)
    severity: str | None = Field(default=None, max_length=8)
    confidence: float | None = Field(default=None, ge=0, le=1)
    details: dict = Field(default_factory=dict)
    snapshot_path: str | None = Field(default=None, max_length=300)
    snapshot_blurhash: str | None = Field(default=None, max_length=64)
    client_ts: dt.datetime | None = None
    offset_ms: int | None = Field(default=None, ge=0)


@router.post("/sessions/{session_id}/events")
async def record_event(session_id: uuid.UUID, body: EventIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    if body.type not in BASE_SEVERITY:
        raise AppError(422, "unknown_event", "Unknown event type.")
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    # Events arriving after submission, for example from the offline outbox, are still logged.
    if s.phase == "pending":
        raise AppError(409, "not_started", "The test has not started.")
    if body.snapshot_path and not body.snapshot_path.startswith(f"{s.id}/"):
        raise AppError(422, "bad_snapshot_path", "The snapshot does not belong to this session.")
    prior = await db.scalar(
        select(func.count()).select_from(ProctorEvent).where(ProctorEvent.session_id == s.id, ProctorEvent.type == body.type)
    )
    occurrence = (prior or 0) + 1
    severity = "low" if body.type in INFO_ONLY else escalate(body.type, occurrence, body.severity)
    offset = body.offset_ms
    if offset is None and s.started_at is not None:
        offset = max(0, int((svc.now() - s.started_at).total_seconds() * 1000))
    ev = ProctorEvent(
        session_id=s.id,
        type=body.type,
        severity=severity,
        occurrence=occurrence,
        confidence=body.confidence,
        details=dict(list(body.details.items())[:20]),
        snapshot_path=body.snapshot_path,
        snapshot_blurhash=body.snapshot_blurhash,
        client_ts=body.client_ts,
        offset_ms=offset,
    )
    db.add(ev)
    await db.flush()
    await integrity.append(
        db,
        s.id,
        "proctor_event",
        {
            "event_id": str(ev.id),
            "type": ev.type,
            "severity": severity,
            "occurrence": occurrence,
            "confidence": ev.confidence,
            "offset_ms": offset,
            "snapshot": bool(ev.snapshot_path),
        },
        user.id,
    )
    await db.commit()
    return {"id": str(ev.id), "severity": severity, "occurrence": occurrence}


class UploadIn(BaseModel):
    kind: str = Field(pattern="^(snapshot|recording)$")
    segment: int | None = Field(default=None, ge=0, le=999)
    chunk_index: int | None = Field(default=None, ge=0, le=99_999)
    extension: str = Field(default="webm", pattern="^(webm|mp4|jpg)$")


@router.post("/sessions/{session_id}/uploads")
async def upload_url(session_id: uuid.UUID, body: UploadIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    """Signed, single-use upload URL into a private bucket. Clients never hold the service key."""
    s = await svc.load(db, session_id, candidate_id=user.id)
    if s.phase == "pending":
        raise AppError(409, "not_started", "The test has not started.")
    if body.kind == "snapshot":
        bucket = settings.storage_bucket_evidence
        path = f"{s.id}/{uuid.uuid4().hex}.jpg"
    else:
        if body.segment is None or body.chunk_index is None:
            raise AppError(422, "chunk_required", "Segment and chunk index are required.")
        bucket = settings.storage_bucket_recordings
        path = f"{s.id}/{body.segment:03d}/{body.chunk_index:05d}.{body.extension}"
    signed = await supabase_admin.signed_upload(bucket, path)
    return {"bucket": bucket, **signed}


class ChunkIn(BaseModel):
    segment: int = Field(ge=0, le=999)
    chunk_index: int = Field(ge=0, le=99_999)
    path: str = Field(max_length=300)
    bytes: int = Field(ge=0, le=200_000_000)
    started_ms: int = Field(ge=0)
    duration_ms: int = Field(ge=0, le=600_000)
    mime_type: str = Field(default="video/webm", max_length=80)
    segment_started_at: dt.datetime | None = None


@router.post("/sessions/{session_id}/recordings")
async def record_chunk(session_id: uuid.UUID, body: ChunkIn, user: Profile = Depends(require_candidate), db: AsyncSession = Depends(get_db)) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    expected = f"{s.id}/{body.segment:03d}/{body.chunk_index:05d}."
    if not body.path.startswith(expected):
        raise AppError(422, "bad_path", "The chunk path does not match this session.")
    existing = await db.scalar(
        select(Recording).where(Recording.session_id == s.id, Recording.segment == body.segment, Recording.chunk_index == body.chunk_index)
    )
    if existing is None:
        rec = Recording(
            session_id=s.id,
            segment=body.segment,
            chunk_index=body.chunk_index,
            storage_path=body.path,
            bytes=body.bytes,
            started_ms=body.started_ms,
            duration_ms=body.duration_ms,
            segment_started_at=body.segment_started_at,
            mime_type=body.mime_type,
        )
        db.add(rec)
        await db.flush()
        await integrity.append(
            db,
            s.id,
            "recording_chunk",
            {"segment": body.segment, "chunk": body.chunk_index, "bytes": body.bytes, "duration_ms": body.duration_ms},
            user.id,
        )
    await db.commit()
    return {"ok": True}
