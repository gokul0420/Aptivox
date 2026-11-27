from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Literal, Protocol


class LLMError(Exception):
    """Provider failure with a message that is safe to show to users."""


class LLMNotConfigured(LLMError):
    pass


@dataclass
class Usage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cached_tokens: int = 0
    estimated: bool = False

    @property
    def total(self) -> int:
        return self.prompt_tokens + self.completion_tokens


@dataclass
class Message:
    role: Literal["user", "assistant"]
    content: str


# Stream items are ("delta", str) for text and a final ("usage", Usage).
StreamItem = tuple[str, object]


class LLMProvider(Protocol):
    name: str

    def stream_chat(
        self,
        *,
        model: str,
        system: str,
        messages: list[Message],
        max_tokens: int,
        temperature: float,
        thinking_budget: int | None = None,
    ) -> AsyncIterator[StreamItem]: ...

    async def complete(
        self,
        *,
        model: str,
        system: str,
        prompt: str,
        max_tokens: int,
        temperature: float,
        json_mode: bool = False,
    ) -> tuple[str, Usage]: ...

    async def embed(self, *, model: str, texts: list[str]) -> list[list[float]]: ...
