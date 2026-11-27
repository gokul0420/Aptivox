from __future__ import annotations

import math
from functools import lru_cache


@lru_cache
def _encoding():
    try:
        import tiktoken

        return tiktoken.get_encoding("o200k_base")
    except Exception:  # noqa: BLE001
        return None


def count_tokens(text: str | None) -> int:
    """Local estimate used for context sizes and fallbacks. Provider usage metadata is preferred for charging."""
    if not text:
        return 0
    enc = _encoding()
    if enc is not None:
        try:
            return len(enc.encode(text, disallowed_special=()))
        except Exception:  # noqa: BLE001
            pass
    return math.ceil(len(text) / 4)
