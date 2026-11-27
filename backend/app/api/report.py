"""Submission and the instant report."""

from __future__ import annotations

import os
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.deps import current_user, require_candidate
from app.core.errors import AppError
from app.models import Profile
from app.services import report_view, scoring_job
from app.services import sessions as svc

router = APIRouter(tags=["report"])


class SubmitIn(BaseModel):
    code: str | None = Field(default=None, max_length=100_000)
    auto: bool = False


@router.post("/sessions/{session_id}/submit")
async def submit(
    session_id: uuid.UUID,
    body: SubmitIn,
    background_tasks: BackgroundTasks,
    user: Profile = Depends(require_candidate),
    db: AsyncSession = Depends(get_db),
) -> dict:
    s = await svc.load(db, session_id, candidate_id=user.id, lock=True)
    if s.phase in ("scoring", "completed"):
        return {"session_id": str(s.id), "phase": s.phase}
    if s.phase not in svc.ACTIVE:
        raise AppError(409, "not_started", "This test has not started yet.")
    await svc.submit(db, s, body.code, auto=body.auto, actor=user.id)
    await db.commit()
    if os.getenv("VERCEL"):
        background_tasks.add_task(scoring_job.run_in_background, s.id)
    else:
        scoring_job.schedule(s.id)
    return {"session_id": str(s.id), "phase": "scoring"}


@router.get("/sessions/{session_id}/report")
async def get_report(
    session_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    user: Profile = Depends(current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    s = await svc.load(db, session_id)
    staff = user.role in ("admin", "reviewer")
    if not staff and s.candidate_id != user.id:
        raise AppError(404, "not_found", "This report was not found.")
    if s.phase == "scoring" and not scoring_job.is_running(s.id):
        # Covers a server restart between submission and scoring; the job itself is idempotent.
        if os.getenv("VERCEL"):
            if scoring_job.can_schedule_if_idle(s.id):
                background_tasks.add_task(scoring_job.run_in_background, s.id)
        else:
            scoring_job.schedule_if_idle(s.id)
    return await report_view.report(db, s, staff=staff)
