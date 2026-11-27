"""Provider selection. Candidate-facing and admin/reviewer-facing AI use separate keys."""

from __future__ import annotations

from functools import lru_cache

from app.core.config import settings
from app.llm.base import LLMNotConfigured, LLMProvider


def _build(api_key: str) -> LLMProvider:
    if settings.llm_provider == "openai":
        from app.llm.openai_provider import OpenAIProvider

        return OpenAIProvider(api_key, settings.ai_request_timeout_seconds)
    from app.llm.gemini import GeminiProvider

    return GeminiProvider(api_key, settings.ai_request_timeout_seconds)


@lru_cache
def candidate_llm() -> LLMProvider:
    if not settings.candidate_ai_api_key or not settings.candidate_ai_model:
        raise LLMNotConfigured("The candidate AI is not configured. Set CANDIDATE_AI_API_KEY and CANDIDATE_AI_MODEL.")
    return _build(settings.candidate_ai_api_key)


@lru_cache
def staff_llm() -> LLMProvider:
    if not settings.admin_reviewer_ai_api_key:
        raise LLMNotConfigured("The admin and reviewer AI is not configured. Set ADMIN_REVIEWER_AI_API_KEY.")
    return _build(settings.admin_reviewer_ai_api_key)


def candidate_model() -> str:
    return settings.candidate_ai_model


def summary_model() -> str:
    return settings.admin_reviewer_ai_model or settings.judge_model


def judge_model() -> str:
    return settings.judge_model or settings.admin_reviewer_ai_model
