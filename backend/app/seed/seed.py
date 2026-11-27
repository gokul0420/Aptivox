"""Idempotent seed: admin bootstrap, storage buckets, rubric, challenges and synthetic candidates.

Run with `python -m app.seed.seed`. Safe to run repeatedly.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_sessionmaker
from app.core.logging import log, setup_logging
from app.models import BugMutation, Challenge, Profile, TestCase
from app.seed.challenges import CHALLENGES
from app.services import supabase_admin as sb

RUBRIC_PATH = Path(__file__).with_name("rubric.json")


def default_rubric() -> dict:
    return json.loads(RUBRIC_PATH.read_text(encoding="utf-8"))


async def ensure_admin(db: AsyncSession) -> Profile | None:
    email = settings.admin_email.strip().lower()
    if not email:
        log.warning("ADMIN_EMAIL is empty; skipping admin bootstrap")
        return None
    meta = {"role": "admin", "onboarded": True}
    profile = await db.scalar(select(Profile).where(func.lower(Profile.email) == email))
    if profile is None:
        uid = await sb.ensure_confirmed_user(email, meta, {"first_name": settings.admin_first_name, "last_name": settings.admin_last_name})
        profile = await db.get(Profile, uid)
        if profile is None:
            profile = Profile(id=uid, email=email)
            db.add(profile)
    else:
        await sb.set_app_metadata(profile.id, meta)
    profile.role = "admin"
    profile.onboarded = True
    profile.active = True
    profile.first_name = profile.first_name or settings.admin_first_name
    profile.last_name = profile.last_name or settings.admin_last_name
    await db.commit()
    log.info("Admin account ready: %s", email)
    return profile


async def upsert_challenge(db: AsyncSession, spec: dict, rubric: dict, admin: Profile | None) -> Challenge:
    ch = await db.scalar(select(Challenge).where(Challenge.slug == spec["slug"]))
    if ch is not None:
        # Never overwrite a challenge an admin may have edited in the portal.
        return ch
    fields = {
        "title": spec["title"],
        "difficulty": spec["difficulty"],
        "statement": spec["statement"],
        "constraints": spec["constraints"],
        "samples": spec["samples"],
        "languages": spec["languages"],
        "time_limit_minutes": spec["time_limit_minutes"] or settings.default_time_limit_minutes,
        "token_budget": spec["token_budget"] or settings.default_token_budget,
        "mode": spec["mode"],
        "comparator": spec["comparator"],
        "param_names": spec["param_names"],
        "signatures": spec["signatures"],
        "reference": spec["reference"],
        "required_specifics": spec["required_specifics"],
    }
    ch = Challenge(slug=spec["slug"], rubric=rubric, active=spec.get("active", True), created_by=admin.id if admin else None, **fields)
    db.add(ch)
    await db.flush()

    ordinal = 0
    for visibility in ("public", "hidden"):
        for t in spec["tests"][visibility]:
            db.add(
                TestCase(
                    challenge_id=ch.id,
                    visibility=visibility,
                    name=t["name"],
                    category=t["category"],
                    args=t["args"],
                    expected=t["expected"],
                    ordinal=ordinal,
                )
            )
            ordinal += 1
    for i, m in enumerate(spec["mutations"]):
        db.add(BugMutation(challenge_id=ch.id, name=m["name"], description=m["description"], language=m["language"], operators=m["operators"], ordinal=i))
    await db.commit()
    return ch


async def seed() -> None:
    setup_logging()
    rubric = default_rubric()
    async with get_sessionmaker()() as db:
        admin = None
        try:
            admin = await ensure_admin(db)
            for bucket in (settings.storage_bucket_recordings, settings.storage_bucket_evidence):
                await sb.ensure_bucket(bucket)
        except Exception:  # noqa: BLE001
            log.exception("Supabase bootstrap failed; challenges are still seeded")
            await db.rollback()

        for spec in CHALLENGES:
            await upsert_challenge(db, spec, rubric, admin)
            log.info("Challenge ready: %s", spec["title"])

        if settings.seed_synthetic_candidates:
            from app.seed.synthetic import seed_synthetic

            try:
                await seed_synthetic(db)
            except Exception:  # noqa: BLE001
                log.exception("Synthetic candidate seed failed")
                await db.rollback()


if __name__ == "__main__":
    asyncio.run(seed())
