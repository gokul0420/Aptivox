"""Background sweeper.

Each pass:
1. Auto-submits active sessions whose deadline plus `TIMER_GRACE_SECONDS` has passed. This covers candidates
   who closed the tab or lost their connection, so a test never stays open past its time limit.
2. Restarts scoring that has not finished within `SCORING_STALE_MINUTES` (a crash, a restart or a sandbox
   outage that deferred scoring).
3. Deletes stored idempotency responses older than `IDEMPOTENCY_TTL_HOURS`.

Every backend process runs a sweeper. Sessions are claimed with `FOR UPDATE SKIP LOCKED`, and scoring
finalizes under a row lock with a phase check, so concurrent sweepers never submit or score a session twice.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy import delete, or_, select

from app.core.config import settings
from app.core.db import get_sessionmaker
from app.core.logging import log
from app.models import IdempotencyKey, TestSession
from app.services import scoring_job
from app.services import sessions as svc


@dataclass(frozen=True)
class Cutoffs:
    expired_before: dt.datetime
    scoring_stale_before: dt.datetime
    idempotency_before: dt.datetime


def cutoffs(now: dt.datetime) -> Cutoffs:
    return Cutoffs(
        expired_before=now - dt.timedelta(seconds=settings.timer_grace_seconds),
        scoring_stale_before=now - dt.timedelta(minutes=settings.scoring_stale_minutes),
        idempotency_before=now - dt.timedelta(hours=settings.idempotency_ttl_hours),
    )


async def submit_expired(c: Cutoffs) -> list[uuid.UUID]:
    async with get_sessionmaker()() as db:
        rows = list(
            (
                await db.execute(
                    select(TestSession)
                    .where(TestSession.phase.in_(svc.ACTIVE), TestSession.deadline_at.is_not(None), TestSession.deadline_at < c.expired_before)
                    .order_by(TestSession.deadline_at)
                    .limit(settings.sweeper_batch_size)
                    .with_for_update(skip_locked=True)
                )
            ).scalars()
        )
        for s in rows:
            await svc.submit(db, s, None, auto=True, actor=None)
        await db.commit()
    ids = [s.id for s in rows]
    for sid in ids:
        scoring_job.schedule(sid)
    return ids


async def restart_stale_scoring(c: Cutoffs) -> list[uuid.UUID]:
    async with get_sessionmaker()() as db:
        rows = list(
            (
                await db.execute(
                    select(TestSession)
                    .where(
                        TestSession.phase == "scoring",
                        or_(TestSession.scoring_started_at.is_(None), TestSession.scoring_started_at < c.scoring_stale_before),
                    )
                    .order_by(TestSession.scoring_started_at.nulls_first())
                    .limit(settings.sweeper_batch_size)
                    .with_for_update(skip_locked=True)
                )
            ).scalars()
        )
        claimed = [s for s in rows if not scoring_job.is_running(s.id)]
        for s in claimed:
            s.scoring_started_at = svc.now()
        await db.commit()
    ids = [s.id for s in claimed]
    for sid in ids:
        scoring_job.schedule(sid)
    return ids


async def purge_idempotency(c: Cutoffs) -> int:
    async with get_sessionmaker()() as db:
        result = await db.execute(delete(IdempotencyKey).where(IdempotencyKey.created_at < c.idempotency_before))
        await db.commit()
    return result.rowcount or 0


async def sweep_once() -> dict:
    c = cutoffs(svc.now())
    out = {"submitted": 0, "restarted": 0, "purged": 0}
    for key, step in (("submitted", submit_expired), ("restarted", restart_stale_scoring), ("purged", purge_idempotency)):
        try:
            result = await step(c)
            out[key] = result if isinstance(result, int) else len(result)
        except Exception:  # noqa: BLE001
            log.exception("sweeper step %s failed", key)
    if out["submitted"] or out["restarted"]:
        log.info("sweeper: %s", out)
    return out


async def run_forever(stop: asyncio.Event) -> None:
    interval = settings.sweeper_interval_seconds
    log.info("sweeper started, every %ss", interval)
    while not stop.is_set():
        await sweep_once()
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except TimeoutError:
            pass
