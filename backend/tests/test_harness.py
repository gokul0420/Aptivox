"""Every seeded reference solution must pass all of its own tests through the real harness."""

import json
import shutil
import subprocess
import sys

import pytest

from app.sandbox.runner import HARNESS, MARK
from app.seed.challenges import CHALLENGES

NODE = shutil.which("node")


def _run(language: str, challenge: dict, code: str, tests: list[dict]) -> list[dict]:
    payload = {
        "code": code,
        "mode": challenge["mode"],
        "entry": challenge["signatures"][language]["entry"],
        "comparator": challenge["comparator"],
        "tests": [{"id": str(i), "args": t["args"], "expected": t["expected"]} for i, t in enumerate(tests)],
        "per_test_timeout_ms": 5000,
        "max_stdout": 2000,
    }
    cmd = [sys.executable, "-I", "-c", HARNESS["python"]] if language == "python" else [NODE, "-e", HARNESS["javascript"]]
    p = subprocess.run(cmd, input=json.dumps(payload), capture_output=True, text=True, timeout=60, encoding="utf-8")
    line = next(ln for ln in reversed(p.stdout.splitlines()) if ln.startswith(MARK))
    return json.loads(line[len(MARK) :])["results"]


CASES = [(c, lang) for c in CHALLENGES for lang in c["languages"]]


@pytest.mark.parametrize("challenge,language", CASES, ids=[f"{c['slug']}-{lang}" for c, lang in CASES])
def test_reference_passes_all_tests(challenge, language):
    if language == "javascript" and not NODE:
        pytest.skip("node is not installed")
    tests = challenge["tests"]["public"] + challenge["tests"]["hidden"]
    results = _run(language, challenge, challenge["reference"][language], tests)
    failing = [(tests[int(r["id"])]["name"], r["status"], r.get("error")) for r in results if r["status"] != "pass"]
    assert not failing, failing


@pytest.mark.parametrize("challenge,language", CASES, ids=[f"{c['slug']}-{lang}" for c, lang in CASES])
def test_starter_fails_public_tests(challenge, language):
    if language == "javascript" and not NODE:
        pytest.skip("node is not installed")
    results = _run(language, challenge, challenge["signatures"][language]["starter"], challenge["tests"]["public"])
    assert any(r["status"] != "pass" for r in results)


def test_syntax_error_is_reported_with_line():
    challenge = CHALLENGES[0]
    results = _run("python", challenge, "def two_sum(nums, target):\n    return [0, 1\n", challenge["tests"]["public"][:1])
    assert results[0]["status"] == "error"
    assert "SyntaxError" in results[0]["error"]
