from __future__ import annotations

from collections.abc import AsyncIterator

from google import genai
from google.genai import types

from app.llm.base import LLMError, Message, StreamItem, Usage


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, timeout_seconds: int):
        self.client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=timeout_seconds * 1000))

    @staticmethod
    def _contents(messages: list[Message]) -> list[types.Content]:
        return [
            types.Content(role="user" if m.role == "user" else "model", parts=[types.Part.from_text(text=m.content)])
            for m in messages
        ]

    @staticmethod
    def _config(system: str, max_tokens: int, temperature: float, thinking_budget: int | None, json_mode: bool = False):
        kwargs: dict = {"system_instruction": system, "max_output_tokens": max_tokens, "temperature": temperature}
        if thinking_budget is not None:
            kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=thinking_budget)
        if json_mode:
            kwargs["response_mime_type"] = "application/json"
        return types.GenerateContentConfig(**kwargs)

    @staticmethod
    def _usage(meta) -> Usage:
        if meta is None:
            return Usage(estimated=True)
        completion = (getattr(meta, "candidates_token_count", 0) or 0) + (getattr(meta, "thoughts_token_count", 0) or 0)
        return Usage(
            prompt_tokens=getattr(meta, "prompt_token_count", 0) or 0,
            completion_tokens=completion,
            cached_tokens=getattr(meta, "cached_content_token_count", 0) or 0,
        )

    async def stream_chat(
        self,
        *,
        model: str,
        system: str,
        messages: list[Message],
        max_tokens: int,
        temperature: float,
        thinking_budget: int | None = None,
    ) -> AsyncIterator[StreamItem]:
        async def _open(budget: int | None):
            return await self.client.aio.models.generate_content_stream(
                model=model, contents=self._contents(messages), config=self._config(system, max_tokens, temperature, budget)
            )

        try:
            try:
                stream = await _open(thinking_budget)
            except Exception as exc:  # noqa: BLE001
                # Models without thinking support reject thinking_config; retry without it.
                if thinking_budget is not None and "thinking" in str(exc).lower():
                    stream = await _open(None)
                else:
                    raise
            meta = None
            async for chunk in stream:
                text = chunk.text
                if text:
                    yield ("delta", text)
                if chunk.usage_metadata is not None:
                    meta = chunk.usage_metadata
            yield ("usage", self._usage(meta))
        except LLMError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise LLMError(f"The AI provider returned an error: {str(exc)[:200]}") from exc

    async def complete(
        self,
        *,
        model: str,
        system: str,
        prompt: str,
        max_tokens: int,
        temperature: float,
        json_mode: bool = False,
    ) -> tuple[str, Usage]:
        try:
            res = await self.client.aio.models.generate_content(
                model=model,
                contents=self._contents([Message("user", prompt)]),
                config=self._config(system, max_tokens, temperature, None, json_mode),
            )
        except Exception as exc:  # noqa: BLE001
            raise LLMError(f"The AI provider returned an error: {str(exc)[:200]}") from exc
        return res.text or "", self._usage(res.usage_metadata)

    async def embed(self, *, model: str, texts: list[str]) -> list[list[float]]:
        try:
            res = await self.client.aio.models.embed_content(model=model, contents=texts)
        except Exception as exc:  # noqa: BLE001
            raise LLMError(f"Embedding failed: {str(exc)[:200]}") from exc
        return [list(e.values or []) for e in (res.embeddings or [])]
