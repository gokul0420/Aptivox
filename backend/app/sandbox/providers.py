"""Sandbox adapters. Each one executes a harness source with a JSON payload on stdin and returns raw output."""

from __future__ import annotations

import asyncio
import base64
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Protocol

import httpx

from app.core.config import settings


class SandboxUnavailable(Exception):
    """The configured executor cannot be reached or rejected the job."""


@dataclass
class ExecResult:
    stdout: str
    stderr: str
    exit_code: int | None
    timed_out: bool
    duration_ms: int


class SandboxProvider(Protocol):
    name: str

    async def execute(self, *, language: str, source: str, stdin: str, timeout_seconds: float) -> ExecResult: ...


def _limit(text: str) -> str:
    cap = settings.sandbox_max_output_kb * 1024
    return text if len(text) <= cap else text[:cap]


class DockerExecutorProvider:
    """Talks to the sandbox service, which runs each job in a fresh locked-down container."""

    name = "docker"

    async def execute(self, *, language: str, source: str, stdin: str, timeout_seconds: float) -> ExecResult:
        body = {
            "language": language,
            "source": source,
            "stdin": stdin,
            "timeout_seconds": timeout_seconds,
            "memory_mb": settings.sandbox_memory_mb,
            "cpus": settings.sandbox_cpus,
            "pids_limit": settings.sandbox_pids_limit,
            "max_output_kb": settings.sandbox_max_output_kb,
        }
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds + 20) as client:
                r = await client.post(f"{settings.sandbox_url.rstrip('/')}/run", json=body, headers={"X-Sandbox-Token": settings.sandbox_token})
        except httpx.HTTPError as exc:
            raise SandboxUnavailable(f"Sandbox service unreachable: {exc}") from exc
        if r.status_code != 200:
            raise SandboxUnavailable(f"Sandbox service returned {r.status_code}: {r.text[:200]}")
        d = r.json()
        return ExecResult(d.get("stdout", ""), d.get("stderr", ""), d.get("exit_code"), bool(d.get("timed_out")), int(d.get("duration_ms", 0)))


class PistonProvider:
    name = "piston"

    async def execute(self, *, language: str, source: str, stdin: str, timeout_seconds: float) -> ExecResult:
        lang, version, filename = (
            ("python", settings.piston_python_version, "main.py")
            if language == "python"
            else ("javascript", settings.piston_node_version, "main.js")
        )
        body = {
            "language": lang,
            "version": version,
            "files": [{"name": filename, "content": source}],
            "stdin": stdin,
            "run_timeout": int(timeout_seconds * 1000),
            "compile_timeout": 10000,
            "run_memory_limit": settings.sandbox_memory_mb * 1024 * 1024,
        }
        started = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds + 20) as client:
                r = await client.post(f"{settings.piston_url.rstrip('/')}/execute", json=body)
        except httpx.HTTPError as exc:
            raise SandboxUnavailable(f"Piston unreachable: {exc}") from exc
        if r.status_code != 200:
            raise SandboxUnavailable(f"Piston returned {r.status_code}: {r.text[:200]}")
        run = r.json().get("run", {})
        signal = run.get("signal")
        return ExecResult(
            _limit(run.get("stdout", "")),
            _limit(run.get("stderr", "")),
            run.get("code"),
            signal == "SIGKILL" and run.get("code") is None,
            int((time.monotonic() - started) * 1000),
        )


class Judge0Provider:
    name = "judge0"

    async def execute(self, *, language: str, source: str, stdin: str, timeout_seconds: float) -> ExecResult:
        b64 = lambda s: base64.b64encode(s.encode()).decode()  # noqa: E731
        body = {
            "source_code": b64(source),
            "language_id": settings.judge0_python_language_id if language == "python" else settings.judge0_js_language_id,
            "stdin": b64(stdin),
            "cpu_time_limit": timeout_seconds,
            "wall_time_limit": timeout_seconds + 2,
            "memory_limit": settings.sandbox_memory_mb * 1024,
        }
        headers = {}
        if settings.judge0_key:
            if settings.judge0_host:
                headers = {"X-RapidAPI-Key": settings.judge0_key, "X-RapidAPI-Host": settings.judge0_host}
            else:
                headers = {"X-Auth-Token": settings.judge0_key}
        started = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=timeout_seconds + 30) as client:
                r = await client.post(
                    f"{settings.judge0_url.rstrip('/')}/submissions?base64_encoded=true&wait=true", json=body, headers=headers
                )
        except httpx.HTTPError as exc:
            raise SandboxUnavailable(f"Judge0 unreachable: {exc}") from exc
        if r.status_code not in (200, 201):
            raise SandboxUnavailable(f"Judge0 returned {r.status_code}: {r.text[:200]}")
        d = r.json()
        dec = lambda s: base64.b64decode(s).decode(errors="replace") if s else ""  # noqa: E731
        status = (d.get("status") or {}).get("id")
        return ExecResult(
            _limit(dec(d.get("stdout"))),
            _limit(dec(d.get("stderr")) + dec(d.get("compile_output"))),
            d.get("exit_code"),
            status == 5,
            int((time.monotonic() - started) * 1000),
        )


class LocalProvider:
    """Runs the harness as a local subprocess. Development only: there is no isolation."""

    name = "local"

    async def execute(self, *, language: str, source: str, stdin: str, timeout_seconds: float) -> ExecResult:
        if language == "python":
            cmd = [sys.executable, "-I", "-c", source]
        else:
            node = shutil.which("node")
            if not node:
                raise SandboxUnavailable("Node.js is not installed for the local sandbox")
            cmd = [node, "-e", source]

        def run() -> ExecResult:
            started = time.monotonic()
            try:
                p = subprocess.run(cmd, input=stdin, capture_output=True, text=True, timeout=timeout_seconds, encoding="utf-8")
                return ExecResult(_limit(p.stdout), _limit(p.stderr), p.returncode, False, int((time.monotonic() - started) * 1000))
            except subprocess.TimeoutExpired as exc:
                out = exc.stdout.decode(errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
                return ExecResult(_limit(out), "", None, True, int((time.monotonic() - started) * 1000))

        return await asyncio.to_thread(run)


@lru_cache
def provider() -> SandboxProvider:
    return {
        "docker": DockerExecutorProvider,
        "piston": PistonProvider,
        "judge0": Judge0Provider,
        "local": LocalProvider,
    }[settings.sandbox_provider]()
