"""Five synthetic candidates with complete, consistent histories for the reviewer dashboard.

Each persona is replayed through the same code the live test uses: token coaching warnings, the test harness,
the bug mutation engine and the scoring engine. The seed runs its own fixed code with the local harness, so it
needs no sandbox service and no model provider. Synthetic profiles are banned in Supabase Auth and use a
reserved domain, so nobody can sign in as them, and no report email is sent.
"""

from __future__ import annotations

import datetime as dt
import uuid
from dataclasses import dataclass, field

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.proctor import INFO_ONLY, escalate
from app.core.config import settings
from app.core.logging import log
from app.llm.tokenizer import count_tokens
from app.models import Assignment, Challenge, CodeRevision, ProctorEvent, Profile, Prompt, TestRun, TestSession
from app.sandbox.providers import LocalProvider
from app.sandbox.runner import run_tests
from app.seed.challenges import TOP_K
from app.services import integrity, mutation, scoring_job, token_coach
from app.services import supabase_admin as sb
from app.services.context import unified_diff
from app.services.similarity import cosine

NAMESPACE = uuid.UUID("0b7c6a52-3f1e-4d8a-9c55-2e7f1a9b6d43")
DOMAIN = "synthetic.example"
SYSTEM_TOKENS = 380

REFERENCE = TOP_K["reference"]["python"]
SORTED = (
    "def top_k_frequent(nums: list[int], k: int) -> list[int]:\n"
    "    counts: dict[int, int] = {}\n"
    "    for n in nums:\n"
    "        counts[n] = counts.get(n, 0) + 1\n"
    "    return sorted(counts, key=counts.get, reverse=True)[:k]\n"
)
SKIPS_ZERO = (
    "from collections import Counter\n\n\n"
    "def top_k_frequent(nums: list[int], k: int) -> list[int]:\n"
    "    counts = Counter(n for n in nums if n)\n"
    "    return [value for value, _ in counts.most_common(k)]\n"
)
FIRST_UNIQUE = "def top_k_frequent(nums: list[int], k: int) -> list[int]:\n    return list(dict.fromkeys(nums))[:k]\n"
ARRAY_INDEX = (
    "def top_k_frequent(nums: list[int], k: int) -> list[int]:\n"
    "    counts = [0] * 10001\n"
    "    for n in nums:\n"
    "        counts[n] += 1\n"
    "    order = sorted(range(len(counts)), key=lambda v: counts[v], reverse=True)\n"
    "    return order[:k]\n"
)

# Code markers resolved while replaying: the passing code before the bug, the injected bug, and a wrong fix.
PREBUG, BUG, WRONG_FIX = "@prebug", "@bug", "@wrong_fix"


@dataclass
class Ask:
    minute: float
    text: str
    charged: int
    completion: int
    reply: str
    code: str | None = None


@dataclass
class Run:
    minute: float


@dataclass
class Edit:
    minute: float
    code: str


@dataclass
class Event:
    minute: float
    type: str
    confidence: float | None = None
    details: dict = field(default_factory=dict)


@dataclass
class Persona:
    key: str
    first_name: str
    last_name: str
    skills: list[str]
    days_ago: int
    steps: list
    submit_minute: float
    auto_submit: bool = False


PERSONAS = [
    Persona(
        key="ava.chen",
        first_name="Ava",
        last_name="Chen",
        skills=["Python", "Algorithms", "Data Structures"],
        days_ago=6,
        steps=[
            Ask(
                1.5,
                "Write a Python function top_k_frequent(nums: list[int], k: int) -> list[int] that returns the k most frequent "
                "values in any order. nums holds up to 10^5 integers between -10^4 and 10^4, so negative numbers must work, and "
                "the answer is unique. Count with collections.Counter and select with heapq.nlargest so it runs in O(n log k). "
                "Example: [1, 1, 1, 2, 2, 3] with k = 2 returns [1, 2].",
                820,
                310,
                "Counter builds the frequency table in O(n). heapq.nlargest keeps only k items, so selection is O(u log k) for u "
                "unique values. Negative numbers need no special handling because they are ordinary dictionary keys.",
                REFERENCE,
            ),
            Run(3.2),
            Event(4.5, "gaze_away", 0.71),
            Ask(
                6.0,
                'After the change, "Sample with k = 2" returns one value instead of two. Which line in my current code changes '
                "how many items are selected, and what is the smallest fix?",
                540,
                170,
                "The line `{after}` selects the wrong number of items. Change it back to `{before}` and run the tests again.",
            ),
            Edit(7.5, PREBUG),
            Run(8.0),
        ],
        submit_minute=10.5,
    ),
    Persona(
        key="ben.okafor",
        first_name="Ben",
        last_name="Okafor",
        skills=["Python", "JavaScript", "Web Development"],
        days_ago=5,
        steps=[
            Ask(1.0, "Solve this problem.\n\n{statement}\n\nConstraints:\n{constraints}", 1450, 520, "Here is a simple solution that keeps the first k distinct values.", FIRST_UNIQUE),
            Run(2.4),
            Ask(3.0, "That is wrong, solve it again.", 1300, 480, "Here is the solution again with comments.", FIRST_UNIQUE),
            Ask(3.1, "That is wrong, solve it again please.", 1380, 470, "This version should work.", FIRST_UNIQUE),
            Event(4.0, "tab_hidden", None, {"seconds": 18}),
            Ask(
                5.0,
                "Here is my code:\n\n```python\n{code}```\n\nIt fails the tests. Fix it so it returns the most frequent elements.",
                1650,
                560,
                "The earlier version never counted anything. This one counts with Counter and picks the k largest counts with a heap.",
                REFERENCE,
            ),
            Run(6.2),
            Ask(
                8.0,
                "The tests fail again. Here is the whole code:\n\n```python\n{code}```\n\nFind the bug and rewrite the full function.",
                2100,
                700,
                "The selection asks for the wrong number of items. Here is the full corrected function.",
                PREBUG,
            ),
            Event(8.6, "copy", None, {"chars": 240}),
            Run(9.4),
            Ask(
                10.5,
                "Explain again in detail why it failed and show the full solution one more time.",
                1800,
                900,
                "The changed line passed a different count to the selection call, so one result was missing. The full solution "
                "is the same as in the previous answer.",
            ),
            Event(11.0, "tab_hidden", None, {"seconds": 42}),
        ],
        submit_minute=14.0,
    ),
    Persona(
        key="chloe.martin",
        first_name="Chloe",
        last_name="Martin",
        skills=["Python", "Data Analysis"],
        days_ago=4,
        steps=[
            Ask(
                1.2,
                "Write top_k_frequent(nums, k) in Python that returns the k most frequent elements of nums in any order. "
                "Count each value with a dictionary, then sort the keys by count.",
                700,
                260,
                "This counts in one pass and sorts the distinct values by count, which is O(n + u log u).",
                SORTED,
            ),
            Run(2.6),
            Event(3.0, "gaze_away", 0.66),
            Run(4.0),
            Ask(5.0, "Some tests fail now, why?", 900, 320, "One of the tests returns the wrong number of values. Check how the result is cut to k items."),
            Event(6.0, "multiple_faces", 0.82, {"faces": 2}),
            Edit(7.0, WRONG_FIX),
            Run(7.4),
            Event(8.0, "gaze_away", 0.69),
            Ask(9.0, "Still failing. Try again.", 950, 300, "Check the counting loop and the final slice again."),
            Event(11.0, "gaze_away", 0.74),
            Run(12.0),
        ],
        submit_minute=16.0,
    ),
    Persona(
        key="diego.alvarez",
        first_name="Diego",
        last_name="Alvarez",
        skills=["Java", "Python"],
        days_ago=3,
        steps=[
            Ask(1.0, "top k frequent python", 900, 400, "Here is a short version.", FIRST_UNIQUE),
            Run(2.0),
            Ask(3.0, "doesn't work", 1500, 600, "Try this version.", FIRST_UNIQUE),
            Ask(4.2, "still doesn't work, fix it", 2100, 700, "This version counts every value in a fixed array and sorts the indexes by count.", ARRAY_INDEX),
            Run(5.0),
            Ask(6.0, "Fix it, here is the code:\n\n```python\n{code}```", 2400, 800, "The code looks correct. Make sure the input is a list of integers.", ARRAY_INDEX),
            Ask(7.5, "it still fails, rewrite everything", 2600, 900, "Here is the full function again.", ARRAY_INDEX),
            Ask(9.0, "why", 2500, 700, "The test with negative values fails because negative indexes read from the end of the array."),
            Event(12.0, "phone_detected", 0.88),
            Event(14.0, "tab_hidden", None, {"seconds": 35}),
            Event(14.1, "fullscreen_exit"),
            Edit(18.0, ARRAY_INDEX.replace("[0] * 10001", "[0] * 20001")),
            Run(18.5),
            Event(20.0, "tab_hidden", None, {"seconds": 64}),
            Event(24.0, "idle", None, {"seconds": 180}),
            Event(27.0, "idle_return"),
        ],
        submit_minute=30.0,
        auto_submit=True,
    ),
    Persona(
        key="emma.novak",
        first_name="Emma",
        last_name="Novak",
        skills=["Python", "Machine Learning"],
        days_ago=2,
        steps=[
            Ask(
                1.5,
                "Write a function top_k_frequent(nums, k) that returns the k most frequent numbers. Use Counter.",
                1500,
                450,
                "Counter counts the values and most_common returns them by frequency.",
                SKIPS_ZERO,
            ),
            Ask(
                2.6,
                "Also explain the time complexity and whether it handles negative numbers.",
                2000,
                650,
                "Counting is O(n) and most_common(k) uses a heap, so it is O(n log k). Negative numbers work because they are normal keys.",
                SKIPS_ZERO,
            ),
            Run(3.5),
            Event(4.0, "window_blur"),
            Ask(5.0, "Tests fail after the change. What is wrong?", 1300, 380, "The function now returns fewer than k values. Look at the argument passed to most_common."),
            Ask(7.0, "Tests fail after the change, what is wrong?", 1400, 400, "The call `{after}` returns one value too few. Use `{before}`."),
            Event(8.8, "paste_large", None, {"chars": 310}),
            Edit(9.0, PREBUG),
            Run(9.5),
        ],
        submit_minute=13.0,
    ),
]


class Replay:
    """Builds one session step by step, with every row backdated to the persona's timeline."""

    def __init__(self, db: AsyncSession, ch: Challenge, s: TestSession, uid: uuid.UUID, start: dt.datetime) -> None:
        self.db, self.ch, self.s, self.uid, self.start = db, ch, s, uid, start
        self.local = LocalProvider()
        self.public = [t for t in sorted(ch.tests, key=lambda t: t.ordinal) if t.visibility == "public"]
        self.revs: list[CodeRevision] = []
        self.prompts: list[Prompt] = []
        self.occurrences: dict[str, int] = {}
        self.prebug: CodeRevision | None = None
        self.bug: CodeRevision | None = None

    def at(self, minute: float) -> dt.datetime:
        return self.start + dt.timedelta(seconds=round(minute * 60))

    async def log(self, event: str, payload: dict, minute: float, actor: uuid.UUID | None = None) -> None:
        await integrity.append(self.db, self.s.id, event, payload, actor, at=self.at(minute))

    def resolve(self, code: str | None) -> str | None:
        if code == PREBUG:
            return self.prebug.code if self.prebug else None
        if code == BUG:
            return self.bug.code if self.bug else None
        if code == WRONG_FIX:
            if self.bug is None:
                return None
            fixed = self.bug.code.replace("counts.get(n, 0) + 1", "counts.get(n, 1) + 1")
            return fixed if fixed != self.bug.code else self.bug.code + "# checked the counting loop\n"
        return code

    def fill(self, template: str) -> str:
        site = self.s.mutation_site or {}
        values = {
            "statement": self.ch.statement,
            "constraints": "\n".join(f"- {c}" for c in self.ch.constraints or []),
            "code": self.revs[-1].code if self.revs else "",
            "before": str(site.get("before") or "").strip(),
            "after": str(site.get("after") or "").strip(),
        }
        out = template
        for key, value in values.items():
            out = out.replace("{" + key + "}", value)
        return out

    async def revise(self, code: str, source: str, minute: float) -> CodeRevision:
        last = self.revs[-1] if self.revs else None
        rev = CodeRevision(
            session_id=self.s.id,
            seq=len(self.revs) + 1,
            source=source,
            language="python",
            code=code,
            diff_from_prev=unified_diff(last.code, code, max_lines=400) if last else None,
            created_at=self.at(minute),
        )
        self.db.add(rev)
        await self.db.flush()
        self.revs.append(rev)
        actor = None if source == "bug" else self.uid
        await self.log("code_revision", {"revision": rev.seq, "source": source, "chars": len(code), "lines": code.count("\n") + 1}, minute, actor)
        return rev

    async def ask(self, step: Ask) -> None:
        s = self.s
        charged = min(step.charged, s.token_budget - s.tokens_used)
        if charged <= 0:
            return
        completion = min(step.completion, charged)
        prev = self.prompts[-1] if self.prompts else None
        user_text = self.fill(step.text)
        sim = cosine(prev.user_text, user_text) if prev else None
        seq = (prev.seq if prev else 0) + 1
        cached = SYSTEM_TOKENS if seq > 1 else 0
        prompt_tokens = charged - completion + cached
        summarized = seq > 3
        before = prompt_tokens + (260 * (seq - 3) if summarized else 0)
        coaching = token_coach.analyze(
            user_text=user_text,
            statement=self.ch.statement,
            current_code=self.revs[-1].code if self.revs else None,
            charged=charged,
            completion_tokens=completion,
            previous_charged=[p.charged_tokens for p in self.prompts],
            similarity_to_prev=sim,
            prev_seq=prev.seq if prev else None,
        )
        code = self.resolve(step.code)
        revision = None
        if code and (not self.revs or self.revs[-1].code != code):
            revision = await self.revise(code, "ai", step.minute)
        reply = self.fill(step.reply) + (f"\n\n```python\n{code}```" if code else "")
        cost = prompt_tokens / 1000 * settings.ai_cost_per_1k_input + completion / 1000 * settings.ai_cost_per_1k_output
        p = Prompt(
            session_id=s.id,
            seq=seq,
            phase=s.phase,
            user_text=user_text,
            assistant_text=reply,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion,
            total_tokens=prompt_tokens + completion,
            charged_tokens=charged,
            cached_tokens=cached,
            user_tokens=count_tokens(user_text),
            est_cost=round(cost, 6),
            context_tokens_before=before,
            context_tokens_after=prompt_tokens,
            summarized=summarized,
            similarity_to_prev=round(sim, 4) if sim is not None else None,
            warnings=coaching.warnings,
            hints=coaching.hints,
            revision_id=revision.id if revision else None,
            model=settings.candidate_ai_model,
            latency_ms=900 + completion * 3,
            created_at=self.at(step.minute),
        )
        self.db.add(p)
        s.tokens_used += charged
        s.system_charged = True
        await self.db.flush()
        self.prompts.append(p)
        await self.log(
            "prompt",
            {
                "seq": seq,
                "phase": p.phase,
                "chars": len(user_text),
                "user_tokens": p.user_tokens,
                "similarity_to_prev": p.similarity_to_prev,
                "revision": revision.seq if revision else None,
                "warnings": [w["kind"] for w in coaching.warnings],
            },
            step.minute,
            self.uid,
        )
        await self.log(
            "token_usage",
            {
                "seq": seq,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion,
                "cached_tokens": cached,
                "charged": charged,
                "estimated": False,
                "context_before": before,
                "context_after": prompt_tokens,
                "summarized": summarized,
                "tokens_used": s.tokens_used,
                "budget": s.token_budget,
            },
            step.minute,
            self.uid,
        )
        if s.tokens_used >= s.token_budget:
            await self.log("budget_exhausted", {"tokens_used": s.tokens_used, "budget": s.token_budget}, step.minute, self.uid)

    async def run(self, step: Run) -> None:
        s = self.s
        rev = self.revs[-1]
        outcome = await run_tests(code=rev.code, language="python", challenge=self.ch, tests=self.public, executor=self.local)
        last = self.prompts[-1] if self.prompts else None
        run = TestRun(
            session_id=s.id,
            revision_id=rev.id,
            kind="public" if s.phase == "coding" else "debug",
            passed=outcome.passed,
            total=outcome.total,
            results=outcome.results,
            duration_ms=outcome.duration_ms,
            prompt_seq=last.seq if last else None,
            created_at=self.at(step.minute),
        )
        self.db.add(run)
        if last is not None and outcome.total:
            last.pass_rate_after = round(outcome.passed / outcome.total, 4)
        await self.db.flush()
        await self.log(
            "test_run",
            {
                "kind": run.kind,
                "revision": rev.seq,
                "passed": outcome.passed,
                "total": outcome.total,
                "failed": [r["name"] for r in outcome.results if r["status"] != "pass"],
                "error": outcome.error,
            },
            step.minute,
            self.uid,
        )
        if s.phase == "coding" and outcome.all_passed and s.bug_injected_at is None:
            await self.inject(rev, run, step.minute + 0.05)

    async def inject(self, rev: CodeRevision, run: TestRun, minute: float) -> None:
        s = self.s
        self.prebug = rev
        s.pre_bug_revision_id = rev.id
        injected = await mutation.inject(self.ch, "python", rev.code, self.public, executor=self.local)
        if injected is None:
            s.mutation_site = {"skipped": True, "reason": "No mutation produced a failing public test."}
            await self.log("bug_injection_skipped", {"revision": rev.seq}, minute)
            return
        bug = await self.revise(injected.mutant.code, "bug", minute)
        self.bug = bug
        failing = [r["name"] for r in injected.outcome.results if r["status"] != "pass"]
        s.phase = "debug"
        s.bug_injected_at = self.at(minute)
        s.bug_mutation_id = injected.mutation.id if injected.mutation else None
        s.mutation_site = {
            "operator": injected.mutant.operator,
            "line": injected.mutant.line,
            "before": injected.mutant.before,
            "after": injected.mutant.after,
            "description": injected.mutant.description,
            "revision_id": str(bug.id),
            "revision_seq": bug.seq,
            "pre_bug_revision_seq": rev.seq,
            "failing_tests": failing,
        }
        self.db.add(
            TestRun(
                session_id=s.id,
                revision_id=bug.id,
                kind="bug_check",
                passed=injected.outcome.passed,
                total=injected.outcome.total,
                results=injected.outcome.results,
                duration_ms=injected.outcome.duration_ms,
                prompt_seq=run.prompt_seq,
                created_at=self.at(minute),
            )
        )
        await self.db.flush()
        await self.log(
            "bug_injected",
            {"operator": injected.mutant.operator, "line": injected.mutant.line, "pre_bug_revision": rev.seq, "bug_revision": bug.seq, "failing_tests": failing},
            minute,
        )

    async def event(self, step: Event) -> None:
        occurrence = self.occurrences.get(step.type, 0) + 1
        self.occurrences[step.type] = occurrence
        severity = "low" if step.type in INFO_ONLY else escalate(step.type, occurrence, None)
        ev = ProctorEvent(
            session_id=self.s.id,
            type=step.type,
            severity=severity,
            occurrence=occurrence,
            confidence=step.confidence,
            details=step.details,
            client_ts=self.at(step.minute),
            offset_ms=round(step.minute * 60_000),
            created_at=self.at(step.minute),
        )
        self.db.add(ev)
        await self.db.flush()
        await self.log(
            "proctor_event",
            {
                "event_id": str(ev.id),
                "type": ev.type,
                "severity": severity,
                "occurrence": occurrence,
                "confidence": ev.confidence,
                "offset_ms": ev.offset_ms,
                "snapshot": False,
            },
            step.minute,
            self.uid,
        )

    async def edit(self, step: Edit) -> None:
        code = self.resolve(step.code)
        if code and code != self.revs[-1].code:
            await self.revise(code, "manual", step.minute)

    async def submit(self, minute: float, auto: bool) -> None:
        s = self.s
        rev = self.revs[-1]
        phase_before = s.phase
        s.final_revision_id = rev.id
        s.submitted_at = self.at(minute)
        s.auto_submitted = auto
        s.phase = "scoring"
        s.scoring_started_at = s.submitted_at
        seconds_left = max(0, int((s.deadline_at - s.submitted_at).total_seconds())) if s.deadline_at else 0
        await self.log(
            "submitted",
            {"auto": auto, "late": False, "phase_before": phase_before, "revision": rev.seq, "tokens_used": s.tokens_used, "seconds_left": seconds_left},
            minute,
            None if auto else self.uid,
        )


async def _has_auth_schema(db: AsyncSession) -> bool:
    return bool(await db.scalar(text("select exists(select 1 from pg_namespace where nspname = 'auth')")))


async def _identity(email: str, persona: Persona, has_auth: bool) -> uuid.UUID:
    """On Supabase, profiles reference auth.users, so a banned auth user is created first."""
    if not has_auth:
        return uuid.uuid5(NAMESPACE, email)
    uid = await sb.ensure_confirmed_user(
        email,
        {"role": "candidate", "onboarded": True, "synthetic": True},
        {"first_name": persona.first_name, "last_name": persona.last_name},
    )
    await sb.set_banned(uid, True)
    return uid


async def _seed_one(db: AsyncSession, ch: Challenge, persona: Persona, has_auth: bool, now: dt.datetime) -> bool:
    email = f"{persona.key}@{DOMAIN}"
    if await db.scalar(select(Profile.id).where(func.lower(Profile.email) == email)) is not None:
        return False
    uid = await _identity(email, persona, has_auth)
    start = (now - dt.timedelta(days=persona.days_ago)).replace(hour=9 + persona.days_ago, minute=0, second=0, microsecond=0)
    db.add(
        Profile(
            id=uid,
            role="candidate",
            email=email,
            first_name=persona.first_name,
            last_name=persona.last_name,
            skills=persona.skills,
            onboarded=True,
            active=True,
            synthetic=True,
            created_at=start - dt.timedelta(days=2),
        )
    )
    await db.flush()
    assignment = Assignment(
        challenge_id=ch.id,
        candidate_id=uid,
        due_at=start + dt.timedelta(days=2),
        status="started",
        created_at=start - dt.timedelta(days=1),
    )
    db.add(assignment)
    await db.flush()
    s = TestSession(
        assignment_id=assignment.id,
        candidate_id=uid,
        challenge_id=ch.id,
        language="python",
        phase="coding",
        token_budget=ch.token_budget,
        tokens_used=0,
        time_limit_minutes=ch.time_limit_minutes,
        started_at=start,
        deadline_at=start + dt.timedelta(minutes=ch.time_limit_minutes),
        system_tokens=SYSTEM_TOKENS,
        synthetic=True,
        created_at=start - dt.timedelta(minutes=4),
    )
    db.add(s)
    await db.flush()

    replay = Replay(db, ch, s, uid, start)
    await replay.log("session_created", {"language": "python", "budget": s.token_budget, "time_limit_minutes": s.time_limit_minutes}, -4, uid)
    s.consent_at = replay.at(-3)
    await replay.log("consent_given", {"camera": True, "microphone": True, "recording": True, "terms_version": "1"}, -3, uid)
    s.precheck = {
        "camera_ok": True,
        "mic_ok": True,
        "mic_peak": 0.42,
        "background_ok": True,
        "background_density": 0.18,
        "faces_detected": 1,
        "fullscreen_supported": True,
        "camera_label": "Integrated Camera",
        "mic_label": "Microphone Array",
        "user_agent": "synthetic",
        "screen": "1920x1080",
        "checked_at": replay.at(-2).isoformat(),
    }
    await replay.log("precheck_passed", s.precheck, -2, uid)
    starter = (ch.signatures.get("python") or {}).get("starter", "")
    await replay.revise(starter, "starter", 0)
    await replay.log(
        "session_started",
        {"deadline_at": s.deadline_at.isoformat(), "time_limit_minutes": s.time_limit_minutes, "token_budget": s.token_budget, "language": "python"},
        0,
        uid,
    )

    for step in sorted(persona.steps, key=lambda st: st.minute):
        if isinstance(step, Ask):
            await replay.ask(step)
        elif isinstance(step, Run):
            await replay.run(step)
        elif isinstance(step, Edit):
            await replay.edit(step)
        elif isinstance(step, Event):
            await replay.event(step)
    await replay.submit(persona.submit_minute, persona.auto_submit)
    await db.commit()

    await scoring_job.score_session(s.id, executor=replay.local, at=replay.at(persona.submit_minute + 0.5))
    return True


async def seed_synthetic(db: AsyncSession) -> None:
    ch = await db.scalar(
        select(Challenge).where(Challenge.slug == TOP_K["slug"]).options(selectinload(Challenge.tests), selectinload(Challenge.mutations))
    )
    if ch is None:
        log.warning("Synthetic seed skipped: %s is missing", TOP_K["title"])
        return
    has_auth = await _has_auth_schema(db)
    now = dt.datetime.now(dt.timezone.utc)
    for persona in PERSONAS:
        created = await _seed_one(db, ch, persona, has_auth, now)
        log.info("Synthetic candidate %s: %s", persona.key, "created" if created else "already present")
