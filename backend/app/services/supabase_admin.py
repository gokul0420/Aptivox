"""Thin async wrapper over the Supabase service-role client (auth admin API and storage)."""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from supabase import Client, create_client

from app.core.config import settings
from app.core.errors import AppError
from app.core.logging import log


@lru_cache
def client() -> Client:
    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise AppError(503, "supabase_not_configured", "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
    return create_client(settings.supabase_url, settings.supabase_service_role_key)


async def _run(fn, *args, **kwargs):
    return await asyncio.to_thread(fn, *args, **kwargs)


def _get(obj: Any, name: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


@dataclass
class InviteLink:
    user_id: uuid.UUID
    hashed_token: str
    verification_type: str


async def invite_link(email: str, data: dict, redirect_base: str | None = None) -> InviteLink:
    """Creates the user if needed (unconfirmed) and returns a hashed token for our own confirmation link."""
    base = (redirect_base or settings.app_url).rstrip("/")
    params = {"type": "invite", "email": email, "options": {"data": data, "redirect_to": f"{base}/auth/confirm"}}
    try:
        res = await _run(client().auth.admin.generate_link, params)
    except Exception as exc:  # noqa: BLE001
        msg = str(exc).lower()
        if "already" in msg and "registered" in msg:
            raise AppError(409, "already_registered", "This email is already registered. Sign in instead.") from exc
        log.exception("generate_link(invite) failed")
        raise AppError(502, "auth_provider_error", "Could not create the verification link. Try again.") from exc
    props = _get(res, "properties")
    user = _get(res, "user")
    return InviteLink(
        user_id=uuid.UUID(str(_get(user, "id"))),
        hashed_token=_get(props, "hashed_token"),
        verification_type=_get(props, "verification_type", "invite") or "invite",
    )


async def login_otp(email: str) -> str:
    """Returns a fresh 6-digit email OTP for an existing user without sending any email."""
    try:
        res = await _run(client().auth.admin.generate_link, {"type": "magiclink", "email": email})
    except Exception as exc:  # noqa: BLE001
        log.exception("generate_link(magiclink) failed")
        raise AppError(502, "auth_provider_error", "Could not create a sign-in code. Try again.") from exc
    otp = _get(_get(res, "properties"), "email_otp")
    if not otp:
        raise AppError(502, "auth_provider_error", "The auth provider did not return a code.")
    return str(otp)


async def get_user(user_id: uuid.UUID) -> Any | None:
    try:
        res = await _run(client().auth.admin.get_user_by_id, str(user_id))
    except Exception:  # noqa: BLE001
        return None
    return _get(res, "user")


async def is_email_confirmed(user_id: uuid.UUID) -> bool:
    user = await get_user(user_id)
    return bool(_get(user, "email_confirmed_at") or _get(user, "confirmed_at"))


async def set_app_metadata(user_id: uuid.UUID, meta: dict) -> None:
    try:
        await _run(client().auth.admin.update_user_by_id, str(user_id), {"app_metadata": meta})
    except Exception:  # noqa: BLE001
        log.exception("update app_metadata failed for %s", user_id)


async def set_banned(user_id: uuid.UUID, banned: bool) -> None:
    await _run(client().auth.admin.update_user_by_id, str(user_id), {"ban_duration": "876000h" if banned else "none"})


async def find_user_id_by_email(email: str) -> uuid.UUID | None:
    page = 1
    while True:
        users = await _run(client().auth.admin.list_users, page=page, per_page=200)
        if not users:
            return None
        for u in users:
            if (_get(u, "email") or "").lower() == email.lower():
                return uuid.UUID(str(_get(u, "id")))
        if len(users) < 200:
            return None
        page += 1


async def ensure_confirmed_user(email: str, app_metadata: dict, user_metadata: dict | None = None) -> uuid.UUID:
    """Creates a confirmed auth user, or returns the existing one with its metadata updated."""
    try:
        res = await _run(
            client().auth.admin.create_user,
            {"email": email, "email_confirm": True, "app_metadata": app_metadata, "user_metadata": user_metadata or {}},
        )
        return uuid.UUID(str(_get(_get(res, "user"), "id")))
    except Exception:  # noqa: BLE001
        uid = await find_user_id_by_email(email)
        if uid is None:
            raise
        await _run(client().auth.admin.update_user_by_id, str(uid), {"app_metadata": app_metadata, "email_confirm": True})
        return uid


# Storage ----------------------------------------------------------------


async def ensure_bucket(name: str) -> None:
    storage = client().storage
    try:
        await _run(storage.get_bucket, name)
        return
    except Exception:  # noqa: BLE001
        pass
    try:
        await _run(storage.create_bucket, name, options={"public": False})
        log.info("Created private storage bucket %s", name)
    except Exception as exc:  # noqa: BLE001
        if "exists" not in str(exc).lower():
            raise


async def signed_upload(bucket: str, path: str) -> dict:
    """Upload URLs allow overwriting, so a chunk retried after a partial upload replaces it instead of failing."""
    api = client().storage.from_(bucket)
    try:
        res = await _run(api.create_signed_upload_url, path, {"upsert": "true"})
    except TypeError:
        # storage3 releases before upload options were added only accept the path.
        res = await _run(api.create_signed_upload_url, path)
    return {"path": path, "token": _get(res, "token"), "signed_url": _get(res, "signed_url") or _get(res, "signedUrl")}


async def signed_url(bucket: str, path: str, ttl: int | None = None) -> str | None:
    try:
        res = await _run(client().storage.from_(bucket).create_signed_url, path, ttl or settings.signed_url_ttl_seconds)
    except Exception:  # noqa: BLE001
        return None
    return _get(res, "signedURL") or _get(res, "signedUrl") or _get(res, "signed_url")


async def signed_urls(bucket: str, paths: list[str], ttl: int | None = None) -> dict[str, str]:
    """Signs many objects in one request. Objects that are missing or fail to sign are left out."""
    if not paths:
        return {}
    try:
        res = await _run(client().storage.from_(bucket).create_signed_urls, paths, ttl or settings.signed_url_ttl_seconds)
    except Exception:  # noqa: BLE001
        return {}
    out: dict[str, str] = {}
    for item in res or []:
        url = _get(item, "signedURL") or _get(item, "signedUrl") or _get(item, "signed_url")
        path = _get(item, "path")
        if url and path and not _get(item, "error"):
            out[path] = url
    return out


async def upload_bytes(bucket: str, path: str, data: bytes, content_type: str) -> None:
    await _run(
        client().storage.from_(bucket).upload,
        path,
        data,
        {"content-type": content_type, "upsert": "true"},
    )
