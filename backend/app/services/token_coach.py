"""Per-prompt token warnings and actionable hints, with a specific reason for each."""

from __future__ import annotations

from dataclasses import dataclass, field

from app.core.config import settings
from app.llm.tokenizer import count_tokens
from app.services.similarity import shingle_overlap, words

HINT_REFERENCE_CODE = "Reference the previous code instead of pasting it"
HINT_ONE_QUESTION = "Ask one specific question"
HINT_STATEMENT = "Problem statement is already in context"
HINT_NAME_TEST = "Name the failing test instead of pasting all results"
HINT_ASK_DIFF = "Ask for the changed lines only, not a full rewrite"
HINT_ADD_DETAIL = "Say what changed or what failed since your last prompt"


@dataclass
class Coaching:
    warnings: list[dict] = field(default_factory=list)
    hints: list[str] = field(default_factory=list)


def _pasted_code_tokens(user_text: str, code: str | None) -> int:
    if not code:
        return 0
    lines = [ln.strip() for ln in code.splitlines() if len(ln.strip()) >= 8]
    if len(lines) < 3:
        return 0
    hits = [ln for ln in lines if ln in user_text]
    if len(hits) / len(lines) >= 0.5:
        return count_tokens("\n".join(hits))
    return 0


def _statement_tokens(user_text: str, statement: str) -> int:
    if shingle_overlap(statement, user_text) >= 0.35:
        return count_tokens(statement)
    return 0


def analyze(
    *,
    user_text: str,
    statement: str,
    current_code: str | None,
    charged: int,
    completion_tokens: int,
    previous_charged: list[int],
    similarity_to_prev: float | None,
    prev_seq: int | None,
) -> Coaching:
    c = Coaching()
    hint = lambda h: c.hints.append(h) if h not in c.hints else None  # noqa: E731

    restated = _statement_tokens(user_text, statement)
    pasted = _pasted_code_tokens(user_text, current_code)
    pasted_results = user_text.lower().count("expected") >= 3 and user_text.lower().count("got") + user_text.lower().count("actual") >= 3

    if restated:
        c.warnings.append({"kind": "restated_statement", "message": f"You re-pasted the problem statement, {restated} tokens.", "tokens": restated})
        hint(HINT_STATEMENT)
    if pasted:
        c.warnings.append({"kind": "pasted_code", "message": f"You pasted the current code again, {pasted} tokens. The latest revision is already sent with every prompt.", "tokens": pasted})
        hint(HINT_REFERENCE_CODE)
    if pasted_results:
        hint(HINT_NAME_TEST)

    avg = sum(previous_charged) / len(previous_charged) if previous_charged else 0
    if avg > 0 and charged > settings.high_consumption_multiplier * avg:
        ratio = charged / avg
        if restated:
            reason = f"You re-pasted the problem statement, {restated} tokens"
        elif pasted:
            reason = f"You pasted code that is already in context, {pasted} tokens"
        elif completion_tokens > 0.6 * charged and completion_tokens > 400:
            reason = f"The reply rewrote the full solution, {completion_tokens} tokens"
            hint(HINT_ASK_DIFF)
        elif len(words(user_text)) > 150:
            reason = f"The prompt itself was long, {count_tokens(user_text)} tokens"
            hint(HINT_ONE_QUESTION)
        else:
            reason = "The conversation context grew"
        c.warnings.append(
            {
                "kind": "high_consumption",
                "message": f"High consumption: {charged} tokens, {ratio:.1f} times your running average of {round(avg)}. {reason}.",
                "tokens": charged,
            }
        )

    if similarity_to_prev is not None and prev_seq is not None and similarity_to_prev >= settings.similarity_threshold:
        c.warnings.append(
            {
                "kind": "repeated_prompt",
                "message": f"This prompt is {round(similarity_to_prev * 100)} percent similar to prompt {prev_seq}. Repeating it rarely changes the answer.",
            }
        )
        hint(HINT_ADD_DETAIL)

    if user_text.count("?") >= 3:
        hint(HINT_ONE_QUESTION)
    return c
