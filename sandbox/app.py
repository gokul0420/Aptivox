"""Sandbox executor: runs one untrusted job per fresh container with no network, capped CPU, memory,
processes and output, a read-only root filesystem, no capabilities and an unprivileged user."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import secrets
import time
import uuid
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

log = logging.getLogger("sandbox")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

TOKEN = os.environ.get("SANDBOX_TOKEN", "")
IMAGES = {
    "python": os.environ.get("SANDBOX_PYTHON_IMAGE", "python:3.12-slim"),
    "javascript": os.environ.get("SANDBOX_NODE_IMAGE", "node:22-slim"),
}
CONCURRENCY = int(os.environ.get("SANDBOX_MAX_CONCURRENCY", "4"))
START_OVERHEAD_SECONDS = float(os.environ.get("SANDBOX_START_OVERHEAD_SECONDS", "5"))

app = FastAPI(title="Sandbox executor")
slots = asyncio.Semaphore(CONCURRENCY)


class RunIn(BaseModel):
    language: Literal["python", "javascript"]
    source: str = Field(max_length=200_000)
    stdin: str = Field(default="", max_length=16_000_000)
    timeout_seconds: float = Field(gt=0, le=120)
    memory_mb: int = Field(ge=32, le=4096)
    cpus: float = Field(gt=0, le=8)
    pids_limit: int = Field(ge=8, le=1024)
    max_output_kb: int = Field(ge=1, le=10_240)


async def _read_capped(stream: asyncio.StreamReader, cap: int) -> bytes:
    buf = bytearray()
    while True:
        chunk = await stream.read(65536)
        if not chunk:
            return bytes(buf)
        if len(buf) < cap:
            buf.extend(chunk[: cap - len(buf)])


async def _docker(*args: str) -> int:
    proc = await asyncio.create_subprocess_exec("docker", *args, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    return await proc.wait()


def _command(body: RunIn, name: str) -> list[str]:
    mem = f"{body.memory_mb}m"
    if body.language == "python":
        interp = ["python3", "-I", "-c", body.source]
    else:
        interp = ["node", f"--max-old-space-size={max(16, body.memory_mb - 32)}", "-e", body.source]
    return [
        "docker", "run", "--rm", "-i",
        "--name", name,
        "--network", "none",
        "--memory", mem, "--memory-swap", mem,
        "--cpus", str(body.cpus),
        "--pids-limit", str(body.pids_limit),
        "--read-only",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--user", "65534:65534",
        "--ulimit", "nofile=64:64",
        "--ulimit", "fsize=1048576:1048576",
        "-e", "HOME=/tmp", "-e", "PYTHONDONTWRITEBYTECODE=1",
        "-w", "/tmp",
        IMAGES[body.language],
        *interp,
    ]


@app.on_event("startup")
async def warm_images() -> None:
    async def pull(image: str) -> None:
        code = await _docker("image", "inspect", image)
        if code != 0:
            log.info("pulling %s", image)
            await _docker("pull", image)

    for image in IMAGES.values():
        asyncio.create_task(pull(image))


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "images": IMAGES}


@app.post("/run")
async def run(body: RunIn, x_sandbox_token: str = Header(default="")) -> dict:
    if not TOKEN or not secrets.compare_digest(x_sandbox_token.encode(), TOKEN.encode()):
        raise HTTPException(status_code=401, detail="invalid sandbox token")

    cap = body.max_output_kb * 1024
    name = f"job-{uuid.uuid4().hex[:16]}"
    async with slots:
        started = time.monotonic()
        proc = await asyncio.create_subprocess_exec(
            *_command(body, name),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        async def feed() -> None:
            assert proc.stdin is not None
            with contextlib.suppress(BrokenPipeError, ConnectionResetError):
                proc.stdin.write(body.stdin.encode())
                await proc.stdin.drain()
                proc.stdin.close()

        async def job() -> None:
            await feed()
            await proc.wait()

        timed_out = False
        out_task = asyncio.create_task(_read_capped(proc.stdout, cap))  # type: ignore[arg-type]
        err_task = asyncio.create_task(_read_capped(proc.stderr, cap))  # type: ignore[arg-type]
        try:
            await asyncio.wait_for(job(), timeout=body.timeout_seconds + START_OVERHEAD_SECONDS)
        except asyncio.TimeoutError:
            timed_out = True
            await _docker("kill", name)
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
            await proc.wait()
        stdout, stderr = await out_task, await err_task

    exit_code = proc.returncode
    # 137 is SIGKILL, which inside a memory-capped container means the OOM killer stopped the job.
    if exit_code == 137 and not timed_out:
        stderr += b"\nMemoryError: the memory limit was exceeded"
    return {
        "stdout": stdout.decode(errors="replace"),
        "stderr": stderr.decode(errors="replace"),
        "exit_code": exit_code,
        "timed_out": timed_out,
        "duration_ms": int((time.monotonic() - started) * 1000),
    }
