from __future__ import annotations

import datetime as dt
import re

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_db
from app.core.errors import AppError
from app.models import Profile
from app.services import email as mailer
from app.services import supabase_admin as sb

router = APIRouter(prefix="/auth", tags=["auth"])

PHONE_RE = re.compile(r"^\+?[0-9 ()\-]{7,20}$")


class RegisterIn(BaseModel):
    first_name: str = Field(min_length=1, max_length=120)
    last_name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    phone: str = Field(min_length=7, max_length=20)

    @field_validator("first_name", "last_name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Required")
        return v

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        v = v.strip()
        if not PHONE_RE.match(v):
            raise ValueError("Enter a phone number with 7 to 20 digits, optionally starting with +")
        return v


class EmailIn(BaseModel):
    email: EmailStr


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


async def _profile_by_email(db: AsyncSession, email: str) -> Profile | None:
    return await db.scalar(select(Profile).where(func.lower(Profile.email) == email.lower()))


def _cooldown_left(profile: Profile) -> int:
    if not profile.last_email_sent_at:
        return 0
    elapsed = (_now() - profile.last_email_sent_at).total_seconds()
    return max(0, int(settings.otp_resend_cooldown_seconds - elapsed))


def confirm_link(hashed_token: str, verification_type: str = "invite", app_url: str | None = None) -> str:
    base = (app_url or settings.app_url).rstrip("/")
    return f"{base}/auth/confirm?token_hash={hashed_token}&type={verification_type}"


async def send_verification_for(
    db: AsyncSession, profile: Profile, invited_by_admin: bool = False, app_url: str | None = None
) -> None:
    link = await sb.invite_link(profile.email, {"first_name": profile.first_name, "last_name": profile.last_name}, redirect_base=app_url)
    await mailer.send_verification(
        profile.email, profile.first_name, confirm_link(link.hashed_token, link.verification_type, app_url), invited_by_admin, app_url=app_url
    )
    profile.last_email_sent_at = _now()
    await db.commit()


@router.post("/register", status_code=201)
async def register(request: Request, body: RegisterIn, db: AsyncSession = Depends(get_db)) -> dict:
    email = body.email.lower()
    base_url = settings.request_app_url(request)
    existing = await _profile_by_email(db, email)
    if existing:
        if await sb.is_email_confirmed(existing.id):
            raise AppError(409, "already_registered", "This email is already registered. Sign in instead.")
        left = _cooldown_left(existing)
        if left:
            raise AppError(429, "cooldown", f"A verification email was just sent. Try again in {left} seconds.", retry_after=left)
        await send_verification_for(db, existing, app_url=base_url)
        return {"status": "verification_sent", "email": email}

    link = await sb.invite_link(email, {"first_name": body.first_name, "last_name": body.last_name}, redirect_base=base_url)
    profile = Profile(
        id=link.user_id,
        role="candidate",
        email=email,
        first_name=body.first_name,
        last_name=body.last_name,
        phone=body.phone,
        onboarded=False,
        last_email_sent_at=_now(),
    )
    db.add(profile)
    await db.commit()
    await sb.set_app_metadata(link.user_id, {"role": "candidate", "onboarded": False})
    await mailer.send_verification(email, body.first_name, confirm_link(link.hashed_token, link.verification_type, base_url), app_url=base_url)
    return {"status": "verification_sent", "email": email}


@router.post("/verification/resend")
async def resend_verification(request: Request, body: EmailIn, db: AsyncSession = Depends(get_db)) -> dict:
    profile = await _profile_by_email(db, body.email)
    # Same response whether or not the account exists, so the endpoint cannot be used to probe emails.
    if profile and profile.active and not await sb.is_email_confirmed(profile.id):
        left = _cooldown_left(profile)
        if left:
            raise AppError(429, "cooldown", f"Wait {left} seconds before requesting another email.", retry_after=left)
        await send_verification_for(db, profile, invited_by_admin=profile.role == "reviewer", app_url=settings.request_app_url(request))
    return {"status": "verification_sent"}


@router.post("/otp/send")
async def send_otp(body: EmailIn, db: AsyncSession = Depends(get_db)) -> dict:
    email = body.email.lower()
    profile = await _profile_by_email(db, email)
    if profile is None:
        raise AppError(404, "not_registered", "No account uses this email. Create an account first.")
    if not profile.active:
        raise AppError(403, "inactive", "This account has been deactivated. Contact the administrator.")
    if profile.synthetic:
        raise AppError(403, "synthetic", "This is a synthetic demo candidate and cannot sign in.")
    if not await sb.is_email_confirmed(profile.id):
        raise AppError(403, "not_verified", "Confirm your email first. Use the link we sent when you registered.")
    left = _cooldown_left(profile)
    if left:
        raise AppError(429, "cooldown", f"A code was just sent. You can request another in {left} seconds.", retry_after=left)

    code = await sb.login_otp(email)
    await mailer.send_otp(email, code)
    profile.last_email_sent_at = _now()
    await db.commit()
    return {"status": "sent", "cooldown_seconds": settings.otp_resend_cooldown_seconds, "dev_bypass": settings.dev_otp_bypass}
