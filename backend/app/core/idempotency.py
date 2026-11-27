"""Idempotency for every mutating API call.

Clients send an Idempotency-Key header on POST, PUT, PATCH and DELETE. The first request with a key runs
normally and its response is stored. A retry with the same key replays the stored response, so retries never
double-charge tokens or double-run tests. A concurrent retry while the first is still running gets 409 with
X-Idempotency-Status: in_progress, and the client backs off and retries.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json

from fastapi import Request
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response

from app.core.config import settings
from app.core.db import get_sessionmaker
from app.core.security import unverified_subject
from app.models import IdempotencyKey

MUTATING = {"POST", "PUT", "PATCH", "DELETE"}
# Streaming endpoints implement idempotency inside the route because their body is an event stream.
# Estimates are read-only POSTs and drafts are last-write-wins PUTs, so neither is stored.
SELF_MANAGED_SUFFIXES = ("/chat", "/chat/estimate", "/draft")
NOT_STORED = {401, 403, 409, 425, 429}


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def record_id(request: Request, key: str) -> str:
    auth = request.headers.get("authorization", "")
    sub = unverified_subject(auth[7:]) if auth.lower().startswith("bearer ") else None
    return f"{sub or 'anon'}:{key}"[:200]


def request_hash(scope: str, body: bytes) -> str:
    return hashlib.sha256(scope.encode() + b"\n" + body).hexdigest()


def _error(status: int, code: str, message: str, header: str | None = None) -> JSONResponse:
    headers = {"X-Idempotency-Status": header} if header else None
    return JSONResponse({"detail": {"code": code, "message": message}}, status_code=status, headers=headers)


async def claim(rec_id: str, scope: str, req_hash: str) -> tuple[str, IdempotencyKey | None]:
    """Returns ('new', None), ('replay', record), ('in_progress', None) or ('mismatch', None)."""
    async with get_sessionmaker()() as db:
        stmt = (
            insert(IdempotencyKey)
            .values(id=rec_id, scope=scope, request_hash=req_hash, status="in_progress", created_at=_now())
            .on_conflict_do_nothing(index_elements=["id"])
            .returning(IdempotencyKey.id)
        )
        inserted = (await db.execute(stmt)).scalar_one_or_none()
        if inserted:
            await db.commit()
            return "new", None
        existing = (await db.execute(select(IdempotencyKey).where(IdempotencyKey.id == rec_id).with_for_update())).scalar_one()
        if existing.request_hash != req_hash:
            return "mismatch", None
        if existing.status == "completed":
            return "replay", existing
        if _now() - existing.created_at > dt.timedelta(seconds=settings.idempotency_stale_seconds):
            existing.created_at = _now()
            await db.commit()
            return "new", None
        return "in_progress", None


async def complete(rec_id: str, status: int, body: object) -> None:
    async with get_sessionmaker()() as db:
        rec = await db.get(IdempotencyKey, rec_id)
        if rec is None:
            return
        rec.status = "completed"
        rec.response_status = status
        rec.response_body = body
        rec.completed_at = _now()
        await db.commit()


async def release(rec_id: str) -> None:
    async with get_sessionmaker()() as db:
        await db.execute(delete(IdempotencyKey).where(IdempotencyKey.id == rec_id))
        await db.commit()


class IdempotencyMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if request.method not in MUTATING or not path.startswith("/api/") or path.endswith(SELF_MANAGED_SUFFIXES):
            return await call_next(request)

        key = request.headers.get("idempotency-key")
        if not key:
            return _error(400, "idempotency_key_required", "Mutating requests need an Idempotency-Key header.")

        body = await request.body()
        scope = f"{request.method} {path}"
        rec_id = record_id(request, key)
        state, rec = await claim(rec_id, scope, request_hash(scope, body))
        if state == "mismatch":
            return _error(422, "idempotency_key_reused", "This Idempotency-Key was already used for a different request.")
        if state == "in_progress":
            return _error(409, "request_in_progress", "The original request is still running.", header="in_progress")
        if state == "replay" and rec is not None:
            return JSONResponse(rec.response_body, status_code=rec.response_status or 200, headers={"X-Idempotency-Status": "replayed"})

        try:
            response = await call_next(request)
        except Exception:
            await release(rec_id)
            raise

        raw = b"".join([chunk async for chunk in response.body_iterator])
        ctype = response.headers.get("content-type", "")
        if response.status_code < 500 and response.status_code not in NOT_STORED and "application/json" in ctype:
            try:
                await complete(rec_id, response.status_code, json.loads(raw or b"null"))
            except ValueError:
                await release(rec_id)
        else:
            await release(rec_id)
        headers = {k: v for k, v in response.headers.items() if k.lower() != "content-length"}
        return Response(raw, status_code=response.status_code, headers=headers, media_type=response.media_type)
