from __future__ import annotations

import uuid
from collections.abc import Callable

from fastapi import Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.errors import AppError
from app.core.security import verify_supabase_jwt
from app.models import Profile


async def current_user(
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> Profile:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError(401, "unauthenticated", "Sign in to continue.")
    claims = await verify_supabase_jwt(authorization.split(" ", 1)[1].strip())
    try:
        uid = uuid.UUID(claims["sub"])
    except (KeyError, ValueError) as exc:
        raise AppError(401, "invalid_token", "Your session is not valid. Sign in again.") from exc
    profile = await db.get(Profile, uid)
    if profile is None:
        raise AppError(403, "no_profile", "No account exists for this sign-in. Register first.")
    if not profile.active:
        raise AppError(403, "inactive", "This account has been deactivated. Contact the administrator.")
    return profile


def require_roles(*roles: str) -> Callable:
    async def dep(user: Profile = Depends(current_user)) -> Profile:
        if user.role not in roles:
            raise AppError(403, "forbidden", "Your role does not have access to this page.")
        return user

    return dep


require_admin = require_roles("admin")
require_staff = require_roles("admin", "reviewer")
require_candidate = require_roles("candidate")
