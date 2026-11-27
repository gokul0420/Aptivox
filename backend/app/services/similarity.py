"""Deterministic text similarity used for repetition detection and prompt-improvement scoring."""

from __future__ import annotations

import math
import re
from collections import Counter

from app.core.config import settings

WORD = re.compile(r"[a-z0-9_]+")
STOP = {
    "a", "an", "the", "and", "or", "to", "of", "in", "on", "for", "is", "it", "this", "that", "with", "be", "as", "at",
    "by", "can", "you", "please", "me", "my", "i", "we", "do", "does", "so", "if", "are", "was", "will", "should",
    "would", "could", "now", "just", "also", "again", "correctly", "solve", "write", "code", "make", "give",
}


def words(text: str) -> list[str]:
    return WORD.findall((text or "").lower())


def content_words(text: str) -> list[str]:
    return [w for w in words(text) if w not in STOP and len(w) > 1]


def _vector(text: str) -> Counter:
    ws = content_words(text)
    vec = Counter(ws)
    vec.update(f"{a}_{b}" for a, b in zip(ws, ws[1:]))
    return vec


def cosine(a: str, b: str) -> float:
    va, vb = _vector(a), _vector(b)
    if not va or not vb:
        # Two prompts with no content words (for example "fix it" and "fix it please") are duplicates.
        return 1.0 if not va and not vb and (a or b) else 0.0
    dot = sum(va[k] * vb.get(k, 0) for k in va)
    na = math.sqrt(sum(v * v for v in va.values()))
    nb = math.sqrt(sum(v * v for v in vb.values()))
    return dot / (na * nb) if na and nb else 0.0


def normalized(text: str) -> str:
    return " ".join(words(text))


def is_exact_repeat(a: str, b: str) -> bool:
    return normalized(a) == normalized(b)


def new_information_ratio(previous: list[str], current: str) -> float:
    """Share of the current prompt's distinct content words that never appeared in earlier prompts."""
    cur = set(content_words(current))
    if not cur:
        return 0.0
    seen: set[str] = set()
    for p in previous:
        seen.update(content_words(p))
    return len(cur - seen) / len(cur)


def shingle_overlap(source: str, target: str, n: int = 6) -> float:
    """Fraction of the source's word n-grams that appear in the target (detects re-pasted text)."""
    sw, tw = words(source), words(target)
    if len(sw) < n or len(tw) < n:
        return 0.0
    src = {tuple(sw[i : i + n]) for i in range(len(sw) - n + 1)}
    tgt = {tuple(tw[i : i + n]) for i in range(len(tw) - n + 1)}
    return len(src & tgt) / len(src)


async def similarity(a: str, b: str) -> float:
    if settings.similarity_method == "embedding" and settings.embedding_model:
        try:
            from app.llm.factory import staff_llm

            va, vb = await staff_llm().embed(model=settings.embedding_model, texts=[a, b])
            dot = sum(x * y for x, y in zip(va, vb))
            na = math.sqrt(sum(x * x for x in va))
            nb = math.sqrt(sum(y * y for y in vb))
            if na and nb:
                return dot / (na * nb)
        except Exception:  # noqa: BLE001
            pass
    return cosine(a, b)
