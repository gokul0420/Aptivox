from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import SKILLS
from app.core.db import get_db
from app.core.deps import current_user
from app.core.errors import AppError
from app.models import Profile
from app.services import supabase_admin as sb

router = APIRouter(prefix="/me", tags=["me"])


def profile_out(p: Profile) -> dict:
    return {
        "id": str(p.id),
        "role": p.role,
        "email": p.email,
        "first_name": p.first_name,
        "last_name": p.last_name,
        "phone": p.phone,
        "skills": list(p.skills or []),
        "skills_other": p.skills_other,
        "onboarded": p.onboarded,
        "active": p.active,
        "avatar_url": p.avatar_url,
        "avatar_blurhash": p.avatar_blurhash,
    }


class SkillsIn(BaseModel):
    skills: list[str] = Field(default_factory=list, max_length=20)
    skills_other: str | None = Field(default=None, max_length=300)


def _clean(body: SkillsIn) -> tuple[list[str], str | None]:
    skills = [s for s in dict.fromkeys(body.skills) if s in SKILLS]
    other = (body.skills_other or "").strip() or None
    if not skills and not other:
        raise AppError(422, "skills_required", "Select at least one skill or describe your skills.")
    return skills, other


@router.get("")
async def get_me(user: Profile = Depends(current_user)) -> dict:
    return profile_out(user)


@router.post("/onboarding")
async def onboarding(body: SkillsIn, user: Profile = Depends(current_user), db: AsyncSession = Depends(get_db)) -> dict:
    if user.role != "candidate":
        raise AppError(400, "not_candidate", "Only candidates complete onboarding.")
    skills, other = _clean(body)
    user = await db.merge(user)
    user.skills = skills
    user.skills_other = other
    user.onboarded = True
    await db.commit()
    await sb.set_app_metadata(user.id, {"role": user.role, "onboarded": True})
    return profile_out(user)


@router.put("/skills")
async def update_skills(body: SkillsIn, user: Profile = Depends(current_user), db: AsyncSession = Depends(get_db)) -> dict:
    skills, other = _clean(body)
    user = await db.merge(user)
    user.skills = skills
    user.skills_other = other
    await db.commit()
    return profile_out(user)
