from __future__ import annotations

import datetime as dt
import uuid

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def _uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _created() -> Mapped[dt.datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


def _updated() -> Mapped[dt.datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)


class Profile(Base):
    """One row per Supabase auth user. Role is the source of truth for authorization."""

    __tablename__ = "profiles"
    __table_args__ = (CheckConstraint("role in ('admin','reviewer','candidate')", name="ck_profiles_role"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False, default="candidate")
    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True, index=True)
    first_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    last_name: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    phone: Mapped[str | None] = mapped_column(String(40))
    skills: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list, server_default="{}")
    skills_other: Mapped[str | None] = mapped_column(Text)
    onboarded: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    avatar_url: Mapped[str | None] = mapped_column(Text)
    avatar_blurhash: Mapped[str | None] = mapped_column(String(64))
    last_email_sent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    created_at: Mapped[dt.datetime] = _created()
    updated_at: Mapped[dt.datetime] = _updated()

    @property
    def full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()


class Challenge(Base):
    __tablename__ = "challenges"

    id: Mapped[uuid.UUID] = _uuid_pk()
    slug: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    statement: Mapped[str] = mapped_column(Text, nullable=False)
    constraints: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    samples: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    languages: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, default=list)
    time_limit_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    token_budget: Mapped[int] = mapped_column(Integer, nullable=False)
    mode: Mapped[str] = mapped_column(String(16), nullable=False, default="function")
    comparator: Mapped[str] = mapped_column(String(16), nullable=False, default="exact")
    param_names: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    signatures: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    reference: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    rubric: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    required_specifics: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("profiles.id", ondelete="SET NULL"))
    created_at: Mapped[dt.datetime] = _created()
    updated_at: Mapped[dt.datetime] = _updated()

    tests: Mapped[list[TestCase]] = relationship(
        back_populates="challenge", cascade="all, delete-orphan", order_by="TestCase.ordinal"
    )
    mutations: Mapped[list[BugMutation]] = relationship(
        back_populates="challenge", cascade="all, delete-orphan", order_by="BugMutation.ordinal"
    )


class TestCase(Base):
    __test__ = False
    __tablename__ = "test_cases"
    __table_args__ = (CheckConstraint("visibility in ('public','hidden')", name="ck_test_cases_visibility"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    challenge_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("challenges.id", ondelete="CASCADE"), index=True)
    visibility: Mapped[str] = mapped_column(String(8), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(String(80), nullable=False, default="basic")
    args: Mapped[list] = mapped_column(JSONB, nullable=False)
    expected: Mapped[object] = mapped_column(JSONB, nullable=True)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    challenge: Mapped[Challenge] = relationship(back_populates="tests")


class BugMutation(Base):
    __tablename__ = "bug_mutations"

    id: Mapped[uuid.UUID] = _uuid_pk()
    challenge_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("challenges.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    operators: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    challenge: Mapped[Challenge] = relationship(back_populates="mutations")


class Assignment(Base):
    __tablename__ = "assignments"
    __table_args__ = (UniqueConstraint("challenge_id", "candidate_id", name="uq_assignment_challenge_candidate"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    challenge_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("challenges.id", ondelete="CASCADE"), index=True)
    candidate_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"), index=True)
    assigned_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("profiles.id", ondelete="SET NULL"))
    due_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="assigned")
    created_at: Mapped[dt.datetime] = _created()

    challenge: Mapped[Challenge] = relationship()
    candidate: Mapped[Profile] = relationship(foreign_keys=[candidate_id])


class TestSession(Base):
    __test__ = False
    __tablename__ = "test_sessions"
    __table_args__ = (
        CheckConstraint("phase in ('pending','coding','debug','scoring','completed')", name="ck_sessions_phase"),
        Index("ix_sessions_phase_deadline", "phase", "deadline_at"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    assignment_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assignments.id", ondelete="CASCADE"), unique=True)
    candidate_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"), index=True)
    challenge_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("challenges.id", ondelete="CASCADE"), index=True)
    language: Mapped[str] = mapped_column(String(16), nullable=False, default="python")
    phase: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    token_budget: Mapped[int] = mapped_column(Integer, nullable=False)
    tokens_used: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    time_limit_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    consent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    precheck: Mapped[dict | None] = mapped_column(JSONB)
    started_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    deadline_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    scoring_started_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    auto_submitted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    bug_mutation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("bug_mutations.id", ondelete="SET NULL"))
    bug_injected_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    mutation_site: Mapped[dict | None] = mapped_column(JSONB)
    pre_bug_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    final_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    system_prompt: Mapped[str | None] = mapped_column(Text)
    system_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    system_charged: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    context_summary: Mapped[str | None] = mapped_column(Text)
    summary_upto_seq: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    draft_state: Mapped[dict | None] = mapped_column(JSONB)
    recording_segment: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[dt.datetime] = _created()
    updated_at: Mapped[dt.datetime] = _updated()

    challenge: Mapped[Challenge] = relationship()
    candidate: Mapped[Profile] = relationship(foreign_keys=[candidate_id])
    assignment: Mapped[Assignment] = relationship()


class Prompt(Base):
    __tablename__ = "prompts"
    __table_args__ = (UniqueConstraint("session_id", "seq", name="uq_prompt_seq"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), index=True)
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    phase: Mapped[str] = mapped_column(String(16), nullable=False, default="coding")
    user_text: Mapped[str] = mapped_column(Text, nullable=False)
    assistant_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    charged_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cached_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    user_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    est_cost: Mapped[float] = mapped_column(Float, nullable=False, default=0)
    context_tokens_before: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    context_tokens_after: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    summarized: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    similarity_to_prev: Mapped[float | None] = mapped_column(Float)
    pass_rate_after: Mapped[float | None] = mapped_column(Float)
    warnings: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    hints: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    model: Mapped[str | None] = mapped_column(String(120))
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime] = _created()


class CodeRevision(Base):
    __tablename__ = "code_revisions"
    __table_args__ = (UniqueConstraint("session_id", "seq", name="uq_revision_seq"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), index=True)
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False)
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    code: Mapped[str] = mapped_column(Text, nullable=False)
    diff_from_prev: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = _created()


class TestRun(Base):
    __test__ = False
    __tablename__ = "test_runs"

    id: Mapped[uuid.UUID] = _uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), index=True)
    revision_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("code_revisions.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    passed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    results: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    prompt_seq: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime] = _created()


class ProctorEvent(Base):
    __tablename__ = "proctor_events"

    id: Mapped[uuid.UUID] = _uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(40), nullable=False)
    severity: Mapped[str] = mapped_column(String(8), nullable=False, default="low")
    occurrence: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    confidence: Mapped[float | None] = mapped_column(Float)
    details: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    snapshot_path: Mapped[str | None] = mapped_column(Text)
    snapshot_blurhash: Mapped[str | None] = mapped_column(String(64))
    client_ts: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    offset_ms: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime] = _created()


class Recording(Base):
    __tablename__ = "recordings"
    __table_args__ = (UniqueConstraint("session_id", "segment", "chunk_index", name="uq_recording_chunk"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), index=True)
    segment: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    storage_path: Mapped[str] = mapped_column(Text, nullable=False)
    bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    started_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    segment_started_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    mime_type: Mapped[str] = mapped_column(String(80), nullable=False, default="video/webm")
    created_at: Mapped[dt.datetime] = _created()


class IntegrityLog(Base):
    """Append-only. A trigger rejects UPDATE and DELETE; rows are hash-chained per session."""

    __tablename__ = "integrity_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), index=True)
    event_type: Mapped[str] = mapped_column(String(48), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    prev_hash: Mapped[str | None] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[dt.datetime] = _created()


class Scorecard(Base):
    __tablename__ = "scorecards"

    id: Mapped[uuid.UUID] = _uuid_pk()
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("test_sessions.id", ondelete="CASCADE"), unique=True)
    total: Mapped[float] = mapped_column(Float, nullable=False)
    original_total: Mapped[float] = mapped_column(Float, nullable=False)
    passed: Mapped[bool] = mapped_column(Boolean, nullable=False)
    components: Mapped[list] = mapped_column(JSONB, nullable=False)
    efficiency: Mapped[dict] = mapped_column(JSONB, nullable=False)
    strengths: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    improvements: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    tips: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    proctor_summary: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    judge_raw: Mapped[dict | None] = mapped_column(JSONB)
    model: Mapped[str | None] = mapped_column(String(120))
    emailed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    email_error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = _created()
    updated_at: Mapped[dt.datetime] = _updated()


class ScoreOverride(Base):
    __tablename__ = "score_overrides"

    id: Mapped[uuid.UUID] = _uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecards.id", ondelete="CASCADE"), index=True)
    component: Mapped[str] = mapped_column(String(32), nullable=False)
    original_score: Mapped[float] = mapped_column(Float, nullable=False)
    override_score: Mapped[float] = mapped_column(Float, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    reviewer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("profiles.id", ondelete="CASCADE"))
    created_at: Mapped[dt.datetime] = _created()

    reviewer: Mapped[Profile] = relationship()


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"

    id: Mapped[str] = mapped_column(String(200), primary_key=True)
    scope: Mapped[str] = mapped_column(String(200), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="in_progress")
    response_status: Mapped[int | None] = mapped_column(Integer)
    response_body: Mapped[object | None] = mapped_column(JSONB)
    created_at: Mapped[dt.datetime] = _created()
    completed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
