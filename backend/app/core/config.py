from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

if TYPE_CHECKING:
    from fastapi import Request

ROOT = Path(__file__).resolve().parents[3]

SKILLS = ["Python", "JavaScript", "Java", "C++", "SQL", "Data Structures", "Algorithms", "System Design"]


class Settings(BaseSettings):
    """All tunables come from the environment (root .env). Defaults mirror .env.example."""

    model_config = SettingsConfigDict(
        env_file=(str(ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Supabase
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""
    database_url: str = ""
    storage_bucket_recordings: str = "recordings"
    storage_bucket_evidence: str = "proctor-evidence"
    signed_url_ttl_seconds: int = 3600

    # Wiring
    app_url: str = "http://localhost:3000"
    cors_origins: str = "http://localhost:3000"
    sandbox_url: str = "http://sandbox:8080"
    sandbox_token: str = "change-me-sandbox-token"

    # Admin bootstrap
    admin_email: str = ""
    admin_first_name: str = "Admin"
    admin_last_name: str = "Owner"
    run_migrations_on_start: bool = True
    run_seed_on_start: bool = True
    seed_synthetic_candidates: bool = True

    # LLM
    llm_provider: Literal["gemini", "openai"] = "gemini"
    candidate_ai_api_key: str = ""
    candidate_ai_model: str = ""
    admin_reviewer_ai_api_key: str = ""
    admin_reviewer_ai_model: str = ""
    judge_model: str = ""
    embedding_model: str = ""
    ai_max_output_tokens: int = 900
    ai_temperature: float = 0.2
    ai_thinking_budget: int | None = 0
    judge_max_output_tokens: int = 3000
    judge_temperature: float = 0.1
    ai_request_timeout_seconds: int = 60
    ai_cost_per_1k_input: float = 0.0003
    ai_cost_per_1k_output: float = 0.0025

    # Email
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_pass: str = ""
    smtp_from: str = "Assessment <no-reply@example.com>"
    smtp_security: Literal["starttls", "ssl", "none"] = "starttls"
    dev_otp_bypass: bool = False
    otp_resend_cooldown_seconds: int = 30
    email_reports_enabled: bool = True

    # Demo-tunable behavior
    ai_hotkey: str = "Ctrl+Shift+L"
    idle_prompt_seconds: int = 120
    gaze_away_seconds: float = 5
    proctor_sensitivity: Literal["low", "medium", "high"] = "medium"
    proctor_confirm_frames: int = 5
    proctor_sensitivity_scales: str = "low:1.4,medium:1.0,high:0.65"
    proctor_face_min_confidence: float = 0.6
    proctor_object_min_score: float = 0.55
    proctor_gaze_yaw_degrees: float = 25
    proctor_gaze_pitch_degrees: float = 20
    proctor_interval_ms: int = 400
    proctor_object_interval_ms: int = 1500
    proctor_event_cooldown_seconds: int = 20
    proctor_snapshot_max_kb: int = 60
    mic_check_seconds: float = 3
    mic_min_level: float = 0.04
    background_max_edge_density: float = 0.14
    proctor_paste_alert_chars: int = 200
    proctor_mediapipe_wasm_url: str = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm"
    proctor_face_model_url: str = (
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
    )
    proctor_coco_base: Literal["lite_mobilenet_v2", "mobilenet_v1", "mobilenet_v2"] = "lite_mobilenet_v2"
    recording_chunk_seconds: int = 10
    recording_video_bits_per_second: int = 350_000
    context_summarize_after_turns: int = 4
    context_keep_recent_turns: int = 2
    token_amber_percent: float = 70
    token_red_percent: float = 90
    high_consumption_multiplier: float = 2
    similarity_threshold: float = 0.85
    similarity_method: Literal["token", "embedding"] = "token"
    prompt_spam_seconds: float = 8
    debug_token_penalty_percent: float = 30
    debug_token_penalty_points: float = 2
    pass_threshold: float = 60
    default_time_limit_minutes: int = 30
    default_token_budget: int = 12_000
    timer_grace_seconds: int = 15
    autosave_debounce_ms: int = 3000
    split_default_left_percent: float = 30
    split_max_percent: float = 80
    editor_default_height_percent: float = 65
    sweeper_interval_seconds: int = 30
    sweeper_batch_size: int = 50
    scoring_stale_minutes: int = 5
    idempotency_stale_seconds: int = 180
    idempotency_ttl_hours: int = 24
    efficiency_excellent_max_used_percent: float = 45
    efficiency_good_max_used_percent: float = 65
    efficiency_average_max_used_percent: float = 85
    efficiency_waste_downgrade_percent: float = 25
    scoring_runner_retries: int = 2
    scoring_runner_retry_seconds: float = 5
    mutation_max_attempts: int = 6
    override_reason_min_chars: int = 10
    export_max_rows: int = 5000
    improvement_area_percent: float = 75

    # Sandbox
    sandbox_provider: Literal["docker", "piston", "judge0", "local"] = "docker"
    sandbox_timeout_seconds: float = 10
    sandbox_per_test_timeout_ms: int = 2000
    sandbox_memory_mb: int = 256
    sandbox_cpus: float = 0.5
    sandbox_pids_limit: int = 64
    sandbox_max_output_kb: int = 256
    sandbox_python_image: str = "python:3.12-slim"
    sandbox_node_image: str = "node:22-slim"
    piston_url: str = "https://emkc.org/api/v2/piston"
    piston_python_version: str = "3.10.0"
    piston_node_version: str = "18.15.0"
    judge0_url: str = ""
    judge0_key: str = ""
    judge0_host: str = ""
    judge0_python_language_id: int = 71
    judge0_js_language_id: int = 63

    extra_skills: list[str] = Field(default_factory=list)

    @field_validator("ai_thinking_budget", mode="before")
    @classmethod
    def _empty_int(cls, v):
        if v in ("", None):
            return None
        return v

    @model_validator(mode="after")
    def _resolve_vercel_urls(self) -> Settings:
        if os.getenv("VERCEL") and self.app_url.rstrip("/") == "http://localhost:3000":
            host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL") or os.getenv("VERCEL_BRANCH_URL") or os.getenv("VERCEL_URL")
            if host:
                self.app_url = f"https://{host.strip().rstrip('/')}"
                if self.cors_origins.strip() == "http://localhost:3000":
                    self.cors_origins = self.app_url
        return self

    def request_app_url(self, request: Request | None = None) -> str:
        """Resolves the public frontend origin from the incoming request when available."""
        if request is not None:
            origin = (request.headers.get("origin") or "").strip().rstrip("/")
            if origin.startswith(("http://", "https://")):
                return origin
            host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip()
            if host:
                proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "https").split(",")[0].strip()
                return f"{proto}://{host}"
        return self.app_url.rstrip("/")

    # Derived values -----------------------------------------------------
    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def sensitivity_scale(self) -> float:
        scales: dict[str, float] = {}
        for part in self.proctor_sensitivity_scales.split(","):
            if ":" in part:
                k, v = part.split(":", 1)
                try:
                    scales[k.strip().lower()] = float(v)
                except ValueError:
                    continue
        return scales.get(self.proctor_sensitivity, 1.0)

    @property
    def sqlalchemy_url(self) -> str:
        url = self.database_url
        for prefix in ("postgresql+psycopg://", "postgresql://", "postgres://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url

    def proctor_effective(self) -> dict:
        """Thresholds after applying PROCTOR_SENSITIVITY. A lower scale means stricter detection."""
        s = self.sensitivity_scale
        # Confidence cutoffs move by up to 0.2 in either direction around the configured value.
        conf_shift = max(-0.2, min(0.2, (s - 1.0) * 0.4))
        return {
            "sensitivity": self.proctor_sensitivity,
            "scale": s,
            "confirm_frames": max(1, round(self.proctor_confirm_frames * s)),
            "gaze_away_seconds": round(self.gaze_away_seconds * s, 2),
            "face_min_confidence": round(min(0.95, max(0.2, self.proctor_face_min_confidence + conf_shift)), 3),
            "object_min_score": round(min(0.95, max(0.2, self.proctor_object_min_score + conf_shift)), 3),
            "gaze_yaw_degrees": round(self.proctor_gaze_yaw_degrees * s, 1),
            "gaze_pitch_degrees": round(self.proctor_gaze_pitch_degrees * s, 1),
            "interval_ms": self.proctor_interval_ms,
            "object_interval_ms": self.proctor_object_interval_ms,
            "cooldown_seconds": self.proctor_event_cooldown_seconds,
            "snapshot_max_kb": self.proctor_snapshot_max_kb,
            "mic_check_seconds": self.mic_check_seconds,
            "mic_min_level": self.mic_min_level,
            "background_max_edge_density": round(self.background_max_edge_density * s, 3),
            "paste_alert_chars": self.proctor_paste_alert_chars,
            "mediapipe_wasm_url": self.proctor_mediapipe_wasm_url,
            "face_model_url": self.proctor_face_model_url,
            "coco_base": self.proctor_coco_base,
            "evidence_bucket": self.storage_bucket_evidence,
        }

    def public_config(self) -> dict:
        return {
            "supabase": {"url": self.supabase_url, "anon_key": self.supabase_anon_key},
            "app_url": self.app_url,
            "ai_hotkey": self.ai_hotkey,
            "idle_prompt_seconds": self.idle_prompt_seconds,
            "autosave_debounce_ms": self.autosave_debounce_ms,
            "otp_resend_cooldown_seconds": self.otp_resend_cooldown_seconds,
            "dev_otp_bypass": self.dev_otp_bypass,
            "pass_threshold": self.pass_threshold,
            "token": {
                "amber_percent": self.token_amber_percent,
                "red_percent": self.token_red_percent,
                "high_consumption_multiplier": self.high_consumption_multiplier,
                "summarize_after_turns": self.context_summarize_after_turns,
            },
            "proctor": self.proctor_effective(),
            "recording": {
                "chunk_seconds": self.recording_chunk_seconds,
                "video_bits_per_second": self.recording_video_bits_per_second,
                "bucket": self.storage_bucket_recordings,
            },
            "split": {
                "default_left_percent": self.split_default_left_percent,
                "max_percent": self.split_max_percent,
                "editor_default_height_percent": self.editor_default_height_percent,
            },
            "skills": SKILLS,
            "review": {"override_reason_min_chars": self.override_reason_min_chars},
        }

    def safe_settings(self) -> list[dict]:
        """Settings shown to admins. Secrets are reported only as set or not set."""
        secret = {
            "supabase_service_role_key",
            "supabase_jwt_secret",
            "database_url",
            "candidate_ai_api_key",
            "admin_reviewer_ai_api_key",
            "smtp_pass",
            "sandbox_token",
            "judge0_key",
        }
        rows = []
        for name in type(self).model_fields:
            if name == "extra_skills":
                continue
            value = getattr(self, name)
            if name in secret:
                rows.append({"key": name.upper(), "value": "set" if value else "not set", "secret": True})
            else:
                rows.append({"key": name.upper(), "value": str(value), "secret": False})
        return rows


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
