"""Admin portal: reviewers, candidates, challenges with validation, assignments and read-only settings."""

from __future__ import annotations

import datetime as dt
import re
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.auth import _cooldown_left, confirm_link, send_verification_for
from app.api.sessions import challenge_summary
from app.core.config import settings
from app.core.db import get_db
from app.core.deps import require_admin
from app.core.errors import AppError
from app.core.logging import log
from app.models import Assignment, BugMutation, Challenge, Profile, Scorecard, TestCase, TestSession
from app.sandbox.providers import SandboxUnavailable
from app.sandbox.runner import run_tests
from app.seed.seed import default_rubric
from app.services import email as mailer
from app.services import mutation
from app.services import sessions as svc
from app.services import supabase_admin as sb
from app.services.scoring import r1

router = APIRouter(prefix="/admin", tags=["admin"])

LANGUAGES = ("python", "javascript")
COMPONENT_KEYS = ("prompt_quality", "prompt_improvement", "tests", "debug")
OPEN_PHASES = ("pending", *svc.ACTIVE, "scoring")


def _iso(value: dt.datetime | None) -> str | None:
    return value.isoformat() if value else None


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


# Overview -------------------------------------------------------------------------------------------------------


@router.get("/overview")
async def overview(_: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    roles = dict((await db.execute(select(Profile.role, func.count()).where(Profile.active.is_(True)).group_by(Profile.role))).all())
    statuses = dict((await db.execute(select(Assignment.status, func.count()).group_by(Assignment.status))).all())
    phases = dict((await db.execute(select(TestSession.phase, func.count()).group_by(TestSession.phase))).all())
    challenges = dict((await db.execute(select(Challenge.active, func.count()).group_by(Challenge.active))).all())
    avg_total, passed, scored = (await db.execute(select(func.avg(Scorecard.total), func.count().filter(Scorecard.passed.is_(True)), func.count()))).one()
    return {
        "candidates": roles.get("candidate", 0),
        "reviewers": roles.get("reviewer", 0),
        "challenges": {"active": challenges.get(True, 0), "inactive": challenges.get(False, 0)},
        "assignments": {k: statuses.get(k, 0) for k in ("assigned", "started", "completed")},
        "sessions": {k: phases.get(k, 0) for k in ("pending", "coding", "debug", "scoring", "completed")},
        "scores": {"scored": scored or 0, "passed": passed or 0, "average_total": r1(float(avg_total)) if avg_total is not None else None},
        "pass_threshold": settings.pass_threshold,
    }


# Reviewers ------------------------------------------------------------------------------------------------------


def staff_out(p: Profile) -> dict:
    return {
        "id": str(p.id),
        "role": p.role,
        "email": p.email,
        "first_name": p.first_name,
        "last_name": p.last_name,
        "active": p.active,
        "last_email_sent_at": _iso(p.last_email_sent_at),
        "created_at": _iso(p.created_at),
    }


class NameFields(BaseModel):
    @field_validator("first_name", "last_name", check_fields=False)
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("Required")
        return v


class ReviewerIn(NameFields):
    first_name: str = Field(min_length=1, max_length=120)
    last_name: str = Field(min_length=1, max_length=120)
    email: EmailStr


class ReviewerPatch(NameFields):
    first_name: str | None = Field(default=None, max_length=120)
    last_name: str | None = Field(default=None, max_length=120)
    active: bool | None = None


async def _reviewer(db: AsyncSession, reviewer_id: uuid.UUID) -> Profile:
    p = await db.get(Profile, reviewer_id)
    if p is None or p.role != "reviewer":
        raise AppError(404, "not_found", "This reviewer was not found.")
    return p


@router.get("/reviewers")
async def list_reviewers(_: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    rows = (await db.execute(select(Profile).where(Profile.role == "reviewer").order_by(Profile.first_name, Profile.last_name))).scalars()
    return [staff_out(p) for p in rows]


@router.post("/reviewers", status_code=201)
async def create_reviewer(
    request: Request, body: ReviewerIn, admin: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    email = body.email.lower()
    base_url = settings.request_app_url(request)
    if await db.scalar(select(Profile.id).where(func.lower(Profile.email) == email)) is not None:
        raise AppError(409, "email_in_use", "An account already uses this email.")
    link = await sb.invite_link(email, {"first_name": body.first_name, "last_name": body.last_name}, redirect_base=base_url)
    p = Profile(
        id=link.user_id,
        role="reviewer",
        email=email,
        first_name=body.first_name,
        last_name=body.last_name,
        onboarded=True,
        active=True,
        created_by=admin.id,
        last_email_sent_at=_now(),
    )
    db.add(p)
    await db.commit()
    await sb.set_app_metadata(p.id, {"role": "reviewer", "onboarded": True})
    sent = True
    try:
        await mailer.send_verification(
            email, body.first_name, confirm_link(link.hashed_token, link.verification_type, base_url), invited_by_admin=True, app_url=base_url
        )
    except Exception:  # noqa: BLE001
        log.exception("reviewer invite email failed for %s", email)
        sent = False
    return {"reviewer": staff_out(p), "email_sent": sent}


@router.patch("/reviewers/{reviewer_id}")
async def update_reviewer(reviewer_id: uuid.UUID, body: ReviewerPatch, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    p = await _reviewer(db, reviewer_id)
    if body.first_name is not None:
        p.first_name = body.first_name
    if body.last_name is not None:
        p.last_name = body.last_name
    if body.active is not None and body.active != p.active:
        # Banning in Supabase Auth also ends existing sign-ins at their next token refresh.
        try:
            await sb.set_banned(p.id, not body.active)
        except Exception as exc:  # noqa: BLE001
            log.exception("set_banned failed for %s", p.id)
            raise AppError(502, "auth_provider_error", "Could not update the sign-in status in Supabase. Try again.") from exc
        p.active = body.active
    await db.commit()
    return staff_out(p)


@router.post("/reviewers/{reviewer_id}/resend")
async def resend_invite(
    request: Request, reviewer_id: uuid.UUID, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    p = await _reviewer(db, reviewer_id)
    if not p.active:
        raise AppError(409, "inactive", "Activate the reviewer before resending the invitation.")
    if await sb.is_email_confirmed(p.id):
        raise AppError(409, "already_confirmed", "This reviewer has already confirmed their email.")
    left = _cooldown_left(p)
    if left:
        raise AppError(429, "cooldown", f"Wait {left} seconds before sending another invitation.", retry_after=left)
    await send_verification_for(db, p, invited_by_admin=True, app_url=settings.request_app_url(request))
    return {"status": "sent"}


# Candidates -----------------------------------------------------------------------------------------------------


@router.get("/candidates")
async def list_candidates(_: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    people = list((await db.execute(select(Profile).where(Profile.role == "candidate").order_by(Profile.created_at.desc()))).scalars())
    counts: dict[uuid.UUID, dict] = {}
    for cid, status, n in (await db.execute(select(Assignment.candidate_id, Assignment.status, func.count()).group_by(Assignment.candidate_id, Assignment.status))).all():
        counts.setdefault(cid, {})[status] = n
    out = []
    for p in people:
        c = counts.get(p.id, {})
        out.append(
            {
                "id": str(p.id),
                "name": p.full_name,
                "email": p.email,
                "skills": list(p.skills or []),
                "onboarded": p.onboarded,
                "active": p.active,
                "synthetic": p.synthetic,
                "created_at": _iso(p.created_at),
                "assignments": sum(c.values()),
                "completed": c.get("completed", 0),
            }
        )
    return out


# Challenges -----------------------------------------------------------------------------------------------------


class SampleIn(BaseModel):
    input: str = Field(max_length=2000)
    output: str = Field(max_length=2000)
    explanation: str | None = Field(default=None, max_length=2000)


class TestIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    category: str = Field(default="basic", min_length=1, max_length=80)
    visibility: Literal["public", "hidden"]
    args: list
    expected: Any = None


class OperatorIn(BaseModel):
    op: str
    params: dict = Field(default_factory=dict)


class MutationIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)
    language: Literal["python", "javascript"]
    operators: list[OperatorIn] = Field(min_length=1)


class SignatureIn(BaseModel):
    entry: str = Field(min_length=1, max_length=120)
    starter: str = Field(default="", max_length=4000)


class SpecificIn(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    any: list[str] = Field(min_length=1)


class ChallengeIn(BaseModel):
    slug: str | None = Field(default=None, max_length=120)
    title: str = Field(min_length=3, max_length=200)
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    statement: str = Field(min_length=10)
    constraints: list[str] = Field(default_factory=list)
    samples: list[SampleIn] = Field(default_factory=list)
    languages: list[Literal["python", "javascript"]] = Field(min_length=1)
    time_limit_minutes: int = Field(ge=1)
    token_budget: int = Field(ge=1)
    mode: Literal["function", "class"] = "function"
    comparator: Literal["exact", "sorted", "unordered", "set"] = "exact"
    param_names: list[str] = Field(default_factory=list)
    signatures: dict[str, SignatureIn]
    reference: dict[str, str] = Field(default_factory=dict)
    rubric_weights: dict[str, float] | None = None
    required_specifics: list[SpecificIn] = Field(default_factory=list)
    tests: list[TestIn]
    mutations: list[MutationIn] = Field(default_factory=list)


def _slugify(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:120] or "challenge"


def _problems(body: ChallengeIn) -> list[str]:
    problems: list[str] = []
    langs = list(dict.fromkeys(body.languages))
    for lang in langs:
        if lang not in body.signatures:
            problems.append(f"Add the {lang} entry point and starter code.")
        if not (body.reference.get(lang) or "").strip():
            problems.append(f"Add a {lang} reference solution. It is used to validate the tests.")
    if not any(t.visibility == "public" for t in body.tests):
        problems.append("Add at least one public test.")
    if not any(t.visibility == "hidden" for t in body.tests):
        problems.append("Add at least one hidden test.")
    if body.mode == "class":
        for t in body.tests:
            if len(t.args) != 2 or not all(isinstance(a, list) for a in t.args) or len(t.args[0]) != len(t.args[1]):
                problems.append(f'Test "{t.name}": class tests need [operations, arguments] lists of equal length.')
    elif body.param_names:
        for t in body.tests:
            if len(t.args) != len(body.param_names):
                problems.append(f'Test "{t.name}" has {len(t.args)} arguments but {len(body.param_names)} parameter names.')
    if not body.mutations:
        problems.append("Define at least one bug mutation for the debug stage.")
    for m in body.mutations:
        if m.language not in langs:
            problems.append(f'Mutation "{m.name}" targets {m.language}, which this challenge does not offer.')
        for op in m.operators:
            if op.op not in mutation.OP_LABELS:
                problems.append(f'Mutation "{m.name}" uses an unknown operator "{op.op}".')
            elif op.op in mutation.NAMED_OPS and not [n for n in op.params.get("names") or [] if str(n).strip()]:
                problems.append(f'Mutation "{m.name}": "{mutation.OP_LABELS[op.op]}" needs at least one function name to target.')
    if body.rubric_weights is not None:
        if set(body.rubric_weights) != set(COMPONENT_KEYS):
            problems.append("Rubric weights need exactly: " + ", ".join(COMPONENT_KEYS) + ".")
        elif any(v < 0 for v in body.rubric_weights.values()):
            problems.append("Rubric weights cannot be negative.")
        elif abs(sum(body.rubric_weights.values()) - 100) > 0.01:
            problems.append(f"Rubric weights must add up to 100. They add up to {r1(sum(body.rubric_weights.values()))}.")
    return problems


def _rubric(body: ChallengeIn, current: dict | None) -> dict:
    rubric = {**default_rubric(), **(current or {})}
    if body.rubric_weights is not None:
        comps = {k: dict(v) for k, v in rubric["components"].items()}
        for key, weight in body.rubric_weights.items():
            comps[key]["max"] = weight
        rubric["components"] = comps
    return rubric


def _apply(ch: Challenge, body: ChallengeIn) -> None:
    ch.title = body.title.strip()
    ch.difficulty = body.difficulty
    ch.statement = body.statement.strip()
    ch.constraints = [c.strip() for c in body.constraints if c.strip()]
    ch.samples = [s.model_dump() for s in body.samples]
    ch.languages = list(dict.fromkeys(body.languages))
    ch.time_limit_minutes = body.time_limit_minutes
    ch.token_budget = body.token_budget
    ch.mode = body.mode
    ch.comparator = body.comparator
    ch.param_names = body.param_names
    ch.signatures = {k: v.model_dump() for k, v in body.signatures.items() if k in ch.languages}
    ch.reference = {k: v for k, v in body.reference.items() if k in ch.languages}
    ch.required_specifics = [s.model_dump() for s in body.required_specifics]


def _children(body: ChallengeIn, challenge_id: uuid.UUID | None) -> tuple[list[TestCase], list[BugMutation]]:
    ordered = [t for t in body.tests if t.visibility == "public"] + [t for t in body.tests if t.visibility == "hidden"]
    tests = [
        TestCase(id=uuid.uuid4(), challenge_id=challenge_id, visibility=t.visibility, name=t.name, category=t.category, args=t.args, expected=t.expected, ordinal=i)
        for i, t in enumerate(ordered)
    ]
    muts = [
        BugMutation(id=uuid.uuid4(), challenge_id=challenge_id, name=m.name, description=m.description, language=m.language, operators=[o.model_dump() for o in m.operators], ordinal=i)
        for i, m in enumerate(body.mutations)
    ]
    return tests, muts


def challenge_detail(ch: Challenge, sessions: int = 0, open_sessions: int = 0) -> dict:
    rubric = {**default_rubric(), **(ch.rubric or {})}
    return {
        **challenge_summary(ch),
        "statement": ch.statement,
        "constraints": ch.constraints,
        "samples": ch.samples,
        "mode": ch.mode,
        "comparator": ch.comparator,
        "param_names": ch.param_names,
        "signatures": ch.signatures,
        "reference": ch.reference,
        "rubric_weights": {k: rubric["components"][k]["max"] for k in COMPONENT_KEYS},
        "required_specifics": ch.required_specifics,
        "tests": [
            {"id": str(t.id), "name": t.name, "category": t.category, "visibility": t.visibility, "args": t.args, "expected": t.expected}
            for t in sorted(ch.tests, key=lambda t: t.ordinal)
        ],
        "mutations": [
            {"id": str(m.id), "name": m.name, "description": m.description, "language": m.language, "operators": m.operators}
            for m in sorted(ch.mutations, key=lambda m: m.ordinal)
        ],
        "sessions": sessions,
        "open_sessions": open_sessions,
        "created_at": _iso(ch.created_at),
        "updated_at": _iso(ch.updated_at),
    }


async def _load_challenge(db: AsyncSession, challenge_id: uuid.UUID, lock: bool = False) -> Challenge:
    stmt = select(Challenge).where(Challenge.id == challenge_id).options(selectinload(Challenge.tests), selectinload(Challenge.mutations))
    if lock:
        stmt = stmt.with_for_update(of=Challenge)
    ch = await db.scalar(stmt)
    if ch is None:
        raise AppError(404, "not_found", "This challenge was not found.")
    return ch


async def _session_counts(db: AsyncSession, challenge_id: uuid.UUID) -> tuple[int, int]:
    total = await db.scalar(select(func.count()).select_from(TestSession).where(TestSession.challenge_id == challenge_id)) or 0
    open_ = await db.scalar(select(func.count()).select_from(TestSession).where(TestSession.challenge_id == challenge_id, TestSession.phase.in_(OPEN_PHASES))) or 0
    return total, open_


@router.get("/challenges")
async def list_challenges(_: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    rows = (await db.execute(select(Challenge).options(selectinload(Challenge.tests)).order_by(Challenge.created_at))).scalars()
    assigned = dict((await db.execute(select(Assignment.challenge_id, func.count()).group_by(Assignment.challenge_id))).all())
    return {
        "challenges": [{**challenge_summary(ch), "assignments": assigned.get(ch.id, 0), "created_at": _iso(ch.created_at)} for ch in rows],
        "operators": [{"op": k, "label": v, "needs_names": k in mutation.NAMED_OPS} for k, v in mutation.OP_LABELS.items()],
        "default_rubric_weights": {k: default_rubric()["components"][k]["max"] for k in COMPONENT_KEYS},
        "defaults": {"time_limit_minutes": settings.default_time_limit_minutes, "token_budget": settings.default_token_budget},
    }


@router.get("/challenges/{challenge_id}")
async def get_challenge(challenge_id: uuid.UUID, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    ch = await _load_challenge(db, challenge_id)
    return challenge_detail(ch, *await _session_counts(db, ch.id))


@router.post("/challenges", status_code=201)
async def create_challenge(body: ChallengeIn, admin: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    problems = _problems(body)
    if problems:
        raise AppError(422, "invalid_challenge", problems[0], problems=problems)
    slug = body.slug.strip().lower() if body.slug else _slugify(body.title)
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug):
        raise AppError(422, "invalid_slug", "The slug may contain lowercase letters, digits and single hyphens.")
    if await db.scalar(select(Challenge.id).where(Challenge.slug == slug)) is not None:
        raise AppError(409, "slug_taken", "Another challenge already uses this slug.")
    # New challenges start inactive; the admin launches them after validation.
    ch = Challenge(slug=slug, rubric=_rubric(body, None), active=False, created_by=admin.id)
    _apply(ch, body)
    db.add(ch)
    await db.flush()
    tests, muts = _children(body, ch.id)
    db.add_all([*tests, *muts])
    await db.commit()
    ch = await _load_challenge(db, ch.id)
    return challenge_detail(ch)


@router.put("/challenges/{challenge_id}")
async def update_challenge(challenge_id: uuid.UUID, body: ChallengeIn, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    ch = await _load_challenge(db, challenge_id, lock=True)
    total, open_ = await _session_counts(db, ch.id)
    if open_:
        raise AppError(409, "challenge_in_use", f"{open_} session(s) are in progress or being scored. Edit the challenge after they finish.")
    problems = _problems(body)
    if problems:
        raise AppError(422, "invalid_challenge", problems[0], problems=problems)
    _apply(ch, body)
    ch.rubric = _rubric(body, ch.rubric)
    ch.tests.clear()
    ch.mutations.clear()
    await db.flush()
    tests, muts = _children(body, ch.id)
    ch.tests.extend(tests)
    ch.mutations.extend(muts)
    if ch.active:
        result = await _validate(ch)
        if not result["ok"]:
            await db.rollback()
            raise AppError(422, "validation_failed", "This challenge is live, so changes must pass validation. Fix the reported problems or deactivate it first.", validation=result)
    await db.commit()
    ch = await _load_challenge(db, ch.id)
    return challenge_detail(ch, total, 0)


class ActiveIn(BaseModel):
    active: bool


async def _validate(ch: Challenge) -> dict:
    """Runs each reference solution against every test, then checks that a bug mutation fails a public test."""
    tests = sorted(ch.tests, key=lambda t: t.ordinal)
    public = [t for t in tests if t.visibility == "public"]
    report = []
    for lang in ch.languages:
        ref = (ch.reference or {}).get(lang) or ""
        item: dict = {"language": lang, "passed": 0, "total": len(tests), "failures": [], "mutation": None, "error": None}
        if not ref.strip():
            item["error"] = "No reference solution."
            report.append(item)
            continue
        try:
            outcome = await run_tests(code=ref, language=lang, challenge=ch, tests=tests)
        except SandboxUnavailable as exc:
            raise AppError(503, "sandbox_unavailable", f"The code sandbox is unavailable: {exc}") from exc
        item["passed"] = outcome.passed
        item["failures"] = [{"name": r["name"], "status": r["status"], "error": r.get("error"), "actual": r.get("actual")} for r in outcome.results if r["status"] != "pass"]
        item["error"] = outcome.error
        if outcome.all_passed:
            injected = await mutation.inject(ch, lang, ref, public)
            if injected is not None:
                item["mutation"] = {
                    "operator": injected.mutant.operator,
                    "line": injected.mutant.line,
                    "description": injected.mutant.description,
                    "from_definition": injected.mutation.name if injected.mutation else None,
                    "failing_tests": [r["name"] for r in injected.outcome.results if r["status"] != "pass"],
                }
        report.append(item)
    ok = bool(report) and all(i["error"] is None and i["passed"] == i["total"] and i["mutation"] is not None for i in report)
    return {"ok": ok, "languages": report}


@router.post("/challenges/validate")
async def validate_draft(body: ChallengeIn, _: Profile = Depends(require_admin)) -> dict:
    problems = _problems(body)
    if problems:
        return {"ok": False, "problems": problems, "languages": []}
    ch = Challenge(id=uuid.uuid4(), slug="draft", rubric=_rubric(body, None))
    _apply(ch, body)
    ch.tests, ch.mutations = _children(body, ch.id)
    return {**await _validate(ch), "problems": []}


@router.post("/challenges/{challenge_id}/validate")
async def validate_saved(challenge_id: uuid.UUID, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    ch = await _load_challenge(db, challenge_id)
    return {**await _validate(ch), "problems": []}


@router.patch("/challenges/{challenge_id}")
async def set_active(challenge_id: uuid.UUID, body: ActiveIn, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    ch = await _load_challenge(db, challenge_id, lock=True)
    if body.active and not ch.active:
        result = await _validate(ch)
        if not result["ok"]:
            raise AppError(422, "validation_failed", "The challenge did not pass validation. Fix the reported problems, then launch it.", validation=result)
    ch.active = body.active
    await db.commit()
    return challenge_detail(ch, *await _session_counts(db, ch.id))


# Assignments ----------------------------------------------------------------------------------------------------


class AssignIn(BaseModel):
    challenge_id: uuid.UUID
    candidate_ids: list[uuid.UUID] = Field(min_length=1)
    due_at: dt.datetime | None = None
    notify: bool = True


class AssignPatch(BaseModel):
    due_at: dt.datetime | None


def assignment_out(a: Assignment, s: TestSession | None, card: Scorecard | None) -> dict:
    return {
        "id": str(a.id),
        "status": a.status,
        "due_at": _iso(a.due_at),
        "created_at": _iso(a.created_at),
        "challenge": {"id": str(a.challenge_id), "title": a.challenge.title},
        "candidate": {"id": str(a.candidate_id), "name": a.candidate.full_name, "email": a.candidate.email, "synthetic": a.candidate.synthetic},
        "session": None if s is None else {"id": str(s.id), "phase": s.phase, "submitted_at": _iso(s.submitted_at)},
        "total": card.total if card else None,
        "passed": card.passed if card else None,
    }


def _aware(value: dt.datetime | None) -> dt.datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=dt.timezone.utc)


@router.get("/assignments")
async def list_assignments(challenge_id: uuid.UUID | None = None, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> list[dict]:
    stmt = select(Assignment).options(selectinload(Assignment.challenge), selectinload(Assignment.candidate)).order_by(Assignment.created_at.desc())
    if challenge_id is not None:
        stmt = stmt.where(Assignment.challenge_id == challenge_id)
    rows = list((await db.execute(stmt)).scalars())
    ids = [a.id for a in rows]
    sessions = {s.assignment_id: s for s in (await db.execute(select(TestSession).where(TestSession.assignment_id.in_(ids)))).scalars()} if ids else {}
    cards = (
        {c.session_id: c for c in (await db.execute(select(Scorecard).where(Scorecard.session_id.in_([s.id for s in sessions.values()])))).scalars()}
        if sessions
        else {}
    )
    out = []
    for a in rows:
        s = sessions.get(a.id)
        out.append(assignment_out(a, s, cards.get(s.id) if s else None))
    return out


@router.post("/assignments", status_code=201)
async def create_assignments(
    request: Request, body: AssignIn, admin: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)
) -> dict:
    ch = await db.get(Challenge, body.challenge_id)
    if ch is None:
        raise AppError(404, "not_found", "This challenge was not found.")
    if not ch.active:
        raise AppError(409, "challenge_inactive", "Launch the challenge before assigning it.")
    due = _aware(body.due_at)
    if due is not None and due <= _now():
        raise AppError(422, "due_in_past", "The due date must be in the future.")
    ids = list(dict.fromkeys(body.candidate_ids))
    people = {p.id: p for p in (await db.execute(select(Profile).where(Profile.id.in_(ids)))).scalars()}
    existing = set((await db.execute(select(Assignment.candidate_id).where(Assignment.challenge_id == ch.id, Assignment.candidate_id.in_(ids)))).scalars())
    created: list[Assignment] = []
    skipped: list[dict] = []
    for cid in ids:
        p = people.get(cid)
        if p is None or p.role != "candidate":
            skipped.append({"candidate_id": str(cid), "reason": "Not a candidate account."})
        elif p.synthetic:
            skipped.append({"candidate_id": str(cid), "name": p.full_name, "reason": "Synthetic demo candidates cannot take tests."})
        elif not p.active:
            skipped.append({"candidate_id": str(cid), "name": p.full_name, "reason": "The account is deactivated."})
        elif cid in existing:
            skipped.append({"candidate_id": str(cid), "name": p.full_name, "reason": "Already assigned this challenge."})
        else:
            a = Assignment(challenge_id=ch.id, candidate_id=cid, assigned_by=admin.id, due_at=due, status="assigned")
            db.add(a)
            created.append(a)
    await db.commit()

    emailed = 0
    if body.notify:
        base_url = settings.request_app_url(request)
        due_text = due.strftime("%d %b %Y, %H:%M UTC") if due else None
        for a in created:
            p = people[a.candidate_id]
            try:
                if await mailer.send_assignment(p.email, p.first_name or "there", ch.title, ch.time_limit_minutes, ch.token_budget, due_text, app_url=base_url):
                    emailed += 1
            except Exception:  # noqa: BLE001
                log.exception("assignment email failed for %s", p.email)
    return {"created": len(created), "skipped": skipped, "emailed": emailed}


@router.patch("/assignments/{assignment_id}")
async def update_assignment(assignment_id: uuid.UUID, body: AssignPatch, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    a = await db.scalar(
        select(Assignment).where(Assignment.id == assignment_id).options(selectinload(Assignment.challenge), selectinload(Assignment.candidate)).with_for_update(of=Assignment)
    )
    if a is None:
        raise AppError(404, "not_found", "This assignment was not found.")
    if a.status == "completed":
        raise AppError(409, "assignment_completed", "This assignment is already completed.")
    due = _aware(body.due_at)
    if due is not None and due <= _now():
        raise AppError(422, "due_in_past", "The due date must be in the future.")
    a.due_at = due
    await db.commit()
    s = await db.scalar(select(TestSession).where(TestSession.assignment_id == a.id))
    return assignment_out(a, s, None)


@router.delete("/assignments/{assignment_id}")
async def delete_assignment(assignment_id: uuid.UUID, _: Profile = Depends(require_admin), db: AsyncSession = Depends(get_db)) -> dict:
    a = await db.scalar(select(Assignment).where(Assignment.id == assignment_id).with_for_update())
    if a is None:
        raise AppError(404, "not_found", "This assignment was not found.")
    if a.status != "assigned" or await db.scalar(select(TestSession.id).where(TestSession.assignment_id == a.id)) is not None:
        raise AppError(409, "assignment_started", "The candidate has already started this test, so it cannot be removed.")
    await db.delete(a)
    await db.commit()
    return {"deleted": True}


# Settings -------------------------------------------------------------------------------------------------------


@router.get("/settings")
async def view_settings(_: Profile = Depends(require_admin)) -> dict:
    return {"settings": settings.safe_settings()}
