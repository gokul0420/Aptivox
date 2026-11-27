from __future__ import annotations

import asyncio
from functools import lru_cache

import jwt
from jwt import PyJWKClient

from app.core.config import settings
from app.core.errors import AppError


@lru_cache
def _jwks_client() -> PyJWKClient:
    return PyJWKClient(f"{settings.supabase_url}/auth/v1/.well-known/jwks.json", cache_keys=True, lifespan=3600)


def _decode(token: str) -> dict:
    try:
        header = jwt.get_unverified_header(token)
        alg = header.get("alg", "")
        if alg == "HS256":
            if not settings.supabase_jwt_secret:
                raise AppError(401, "invalid_token", "This project signs tokens with HS256. Set SUPABASE_JWT_SECRET.")
            return jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated")
        key = _jwks_client().get_signing_key_from_jwt(token).key
        return jwt.decode(token, key, algorithms=[alg], audience="authenticated")
    except AppError:
        raise
    except jwt.ExpiredSignatureError as exc:
        raise AppError(401, "token_expired", "Your session expired. Sign in again.") from exc
    except Exception as exc:  # noqa: BLE001
        raise AppError(401, "invalid_token", "Your session is not valid. Sign in again.") from exc


async def verify_supabase_jwt(token: str) -> dict:
    """Verifies a Supabase access token (JWKS for asymmetric keys, shared secret for legacy HS256)."""
    return await asyncio.to_thread(_decode, token)


def unverified_subject(token: str) -> str | None:
    try:
        return jwt.decode(token, options={"verify_signature": False}).get("sub")
    except Exception:  # noqa: BLE001
        return None
