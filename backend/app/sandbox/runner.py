"""Runs a set of test cases against candidate code through the configured sandbox."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from app.core.config import settings
from app.models import Challenge, TestCase
from app.sandbox.providers import SandboxProvider, SandboxUnavailable, provider

HARNESS_DIR = Path(__file__).parent / "harness"
HARNESS = {
    "python": (HARNESS_DIR / "harness.py").read_text(encoding="utf-8"),
    "javascript": (HARNESS_DIR / "harness.js").read_text(encoding="utf-8"),
}
MARK = "__HARNESS_RESULT__"


@dataclass
class RunOutcome:
    results: list[dict]
    passed: int
    total: int
    duration_ms: int
    error: str | None = None

    @property
    def all_passed(self) -> bool:
        return self.total > 0 and self.passed == self.total


def _short(value: object, limit: int = 160) -> str:
    text = value if isinstance(value, str) else json.dumps(value)
    return text if len(text) <= limit else text[: limit - 3] + "..."


def input_display(challenge: Challenge, args: list) -> str:
    if challenge.mode == "class":
        ops, params = args
        preview = ", ".join(f"{op}({', '.join(json.dumps(a) for a in p)})" for op, p in list(zip(ops, params))[:4])
        more = f", plus {len(ops) - 4} more" if len(ops) > 4 else ""
        return _short(f"{preview}{more}", 200)
    names = challenge.param_names or [f"arg{i + 1}" for i in range(len(args))]
    return ", ".join(f"{n} = {_short(a, 80)}" for n, a in zip(names, args))


def _parse(stdout: str) -> list[dict] | None:
    for line in reversed(stdout.splitlines()):
        if line.startswith(MARK):
            try:
                return json.loads(line[len(MARK) :])["results"]
            except (ValueError, KeyError):
                return None
    return None


def _tail(text: str, lines: int = 6) -> str:
    return "\n".join(text.strip().splitlines()[-lines:])


async def run_tests(*, code: str, language: str, challenge: Challenge, tests: list[TestCase], executor: SandboxProvider | None = None) -> RunOutcome:
    entry = challenge.signatures.get(language, {}).get("entry", "")
    payload = {
        "code": code,
        "mode": challenge.mode,
        "entry": entry,
        "comparator": challenge.comparator,
        "tests": [{"id": str(t.id), "args": t.args, "expected": t.expected} for t in tests],
        "per_test_timeout_ms": settings.sandbox_per_test_timeout_ms,
        "max_stdout": 2000,
    }
    timeout = max(settings.sandbox_timeout_seconds, settings.sandbox_per_test_timeout_ms * len(tests) / 1000 + 3)
    res = await (executor or provider()).execute(language=language, source=HARNESS[language], stdin=json.dumps(payload), timeout_seconds=timeout)
    parsed = _parse(res.stdout)
    by_id = {r["id"]: r for r in parsed or []}

    run_error: str | None = None
    missing_status = "error"
    if parsed is None:
        if res.timed_out:
            run_error, missing_status = f"The run exceeded the {int(timeout)} second limit.", "timeout"
        else:
            detail = _tail(res.stderr) or _tail(res.stdout) or f"exit code {res.exit_code}"
            run_error = f"The program crashed: {detail}"

    out: list[dict] = []
    for t in tests:
        r = by_id.get(str(t.id)) or {"status": missing_status, "actual": None, "error": run_error or "No result was reported", "stdout": "", "duration_ms": 0}
        out.append(
            {
                "id": str(t.id),
                "name": t.name,
                "category": t.category,
                "visibility": t.visibility,
                "status": r["status"],
                "input": input_display(challenge, t.args),
                "expected": _short(json.dumps(t.expected), 400),
                "actual": None if r.get("actual") is None and r["status"] != "fail" else _short(json.dumps(r.get("actual")), 400),
                "error": r.get("error"),
                "stdout": r.get("stdout") or "",
                "duration_ms": r.get("duration_ms", 0),
            }
        )
    passed = sum(1 for r in out if r["status"] == "pass")
    return RunOutcome(out, passed, len(out), res.duration_ms, run_error)
