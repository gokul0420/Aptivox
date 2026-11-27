"""The mutation engine must find a deterministic, loadable bug for every seeded reference solution."""

import shutil

import pytest

from app.core.config import settings
from app.seed.challenges import CHALLENGES
from app.services.mutation import FALLBACK, _mask, candidates
from tests.test_harness import _run

NODE = shutil.which("node")
CASES = [(c, lang) for c in CHALLENGES for lang in c["languages"]]


def _ops(challenge: dict, language: str) -> list[dict]:
    ops = [op for m in challenge["mutations"] if m["language"] == language for op in m["operators"]]
    return ops + [{"op": op} for op in FALLBACK[language]]


@pytest.mark.parametrize("challenge,language", CASES, ids=[f"{c['slug']}-{lang}" for c, lang in CASES])
def test_reference_gets_a_failing_mutant(challenge, language):
    if language == "javascript" and not NODE:
        pytest.skip("node is not installed")
    code = challenge["reference"][language]
    public = challenge["tests"]["public"]
    tried = 0
    for mutant in candidates(code, language, _ops(challenge, language)):
        tried += 1
        results = _run(language, challenge, mutant.code, public)
        loads = not all(r["status"] == "error" and str(r.get("error") or "").startswith(("Code failed to load", "Define")) for r in results)
        if loads and any(r["status"] != "pass" for r in results):
            assert mutant.line >= 1 and mutant.before != mutant.after
            return
        assert tried < settings.mutation_max_attempts * 2, "no failing mutant within the attempt budget"
    pytest.fail("no candidate mutant was produced")


@pytest.mark.parametrize("challenge,language", CASES, ids=[f"{c['slug']}-{lang}" for c, lang in CASES])
def test_mutation_is_deterministic(challenge, language):
    code = challenge["reference"][language]
    first = [m.code for m in candidates(code, language, _ops(challenge, language))][:3]
    second = [m.code for m in candidates(code, language, _ops(challenge, language))][:3]
    assert first and first == second


def test_python_operator_sites():
    code = "def f(a, b):\n    if a <= b:\n        return True\n    return a - b == 0\n"
    flipped = {m.operator: m.code for m in candidates(code, "python", [{"op": "comparison_strict"}, {"op": "arith_sign_flip"}, {"op": "swap_bool_returns"}])}
    assert "if a < b:" in flipped["comparison_strict"]
    assert "return a + b == 0" in flipped["arith_sign_flip"]
    assert "return False" in flipped["swap_bool_returns"]


def test_js_masking_ignores_strings_and_comments():
    code = 'const s = "a === b"; // x === y\nif (p === q) return 1;\n'
    masked = _mask(code)
    assert len(masked) == len(code)
    mutants = list(candidates(code, "javascript", [{"op": "strict_eq_flip"}]))
    assert len(mutants) == 1
    assert "p !== q" in mutants[0].code and '"a === b"' in mutants[0].code
