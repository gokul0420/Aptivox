"""Append-only, hash-chained integrity log per session."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import uuid

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import IntegrityLog


def _digest(session_id: uuid.UUID, event_type: str, payload: dict, prev: str | None, ts: dt.datetime) -> str:
    body = json.dumps(
        {
            "session": str(session_id),
            "type": event_type,
            "payload": payload,
            "prev": prev,
            "ts": ts.astimezone(dt.timezone.utc).isoformat(),
        },
        sort_keys=True,
        default=str,
        separators=(",", ":"),
    )
    return hashlib.sha256(body.encode()).hexdigest()


async def append(
    db: AsyncSession,
    session_id: uuid.UUID,
    event_type: str,
    payload: dict | None = None,
    actor_id: uuid.UUID | None = None,
    at: dt.datetime | None = None,
) -> IntegrityLog:
    """Adds an entry in the caller's transaction. A per-session advisory lock keeps the chain linear.

    `at` backdates the entry and is only used by the synthetic seed.
    """
    payload = payload or {}
    await db.execute(text("select pg_advisory_xact_lock(hashtext(:sid))"), {"sid": str(session_id)})
    prev = await db.scalar(
        select(IntegrityLog.hash).where(IntegrityLog.session_id == session_id).order_by(IntegrityLog.id.desc()).limit(1)
    )
    ts = at or dt.datetime.now(dt.timezone.utc)
    row = IntegrityLog(
        session_id=session_id,
        event_type=event_type,
        payload=payload,
        actor_id=actor_id,
        prev_hash=prev,
        hash=_digest(session_id, event_type, payload, prev, ts),
        created_at=ts,
    )
    db.add(row)
    await db.flush()
    return row


async def verify_chain(db: AsyncSession, session_id: uuid.UUID) -> dict:
    rows = (
        await db.execute(select(IntegrityLog).where(IntegrityLog.session_id == session_id).order_by(IntegrityLog.id))
    ).scalars().all()
    prev: str | None = None
    for row in rows:
        expected = _digest(session_id, row.event_type, row.payload, prev, row.created_at)
        if row.prev_hash != prev or row.hash != expected:
            return {"valid": False, "entries": len(rows), "broken_at": row.id}
        prev = row.hash
    return {"valid": True, "entries": len(rows), "broken_at": None}
