from __future__ import annotations

from collections.abc import AsyncIterator

from openai import AsyncOpenAI

from app.llm.base import LLMError, Message, StreamItem, Usage


class OpenAIProvider:
    name = "openai"

    def __init__(self, api_key: str, timeout_seconds: int):
        self.client = AsyncOpenAI(api_key=api_key, timeout=timeout_seconds)

    @staticmethod
    def _usage(u) -> Usage:
        if u is None:
            return Usage(estimated=True)
        details = getattr(u, "prompt_tokens_details", None)
        return Usage(
            prompt_tokens=u.prompt_tokens or 0,
            completion_tokens=u.completion_tokens or 0,
            cached_tokens=(getattr(details, "cached_tokens", 0) or 0) if details else 0,
        )

    async def _create(self, **kwargs):
        try:
            return await self.client.chat.completions.create(**kwargs)
        except Exception as exc:  # noqa: BLE001
            # Reasoning models only accept the default temperature.
            if "temperature" in str(exc).lower() and "temperature" in kwargs:
                kwargs.pop("temperature")
                return await self.client.chat.completions.create(**kwargs)
            raise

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
        msgs = [{"role": "system", "content": system}] + [{"role": m.role, "content": m.content} for m in messages]
        try:
            stream = await self._create(
                model=model,
                messages=msgs,
                stream=True,
                stream_options={"include_usage": True},
                max_completion_tokens=max_tokens,
                temperature=temperature,
            )
            usage = None
            async for chunk in stream:
                if chunk.choices:
                    delta = chunk.choices[0].delta
                    if delta is not None and delta.content:
                        yield ("delta", delta.content)
                if getattr(chunk, "usage", None) is not None:
                    usage = chunk.usage
            yield ("usage", self._usage(usage))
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
        kwargs: dict = {
            "model": model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            "max_completion_tokens": max_tokens,
            "temperature": temperature,
        }
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}
        try:
            res = await self._create(**kwargs)
        except Exception as exc:  # noqa: BLE001
            raise LLMError(f"The AI provider returned an error: {str(exc)[:200]}") from exc
        return res.choices[0].message.content or "", self._usage(res.usage)

    async def embed(self, *, model: str, texts: list[str]) -> list[list[float]]:
        try:
            res = await self.client.embeddings.create(model=model, input=texts)
        except Exception as exc:  # noqa: BLE001
            raise LLMError(f"Embedding failed: {str(exc)[:200]}") from exc
        return [d.embedding for d in res.data]
