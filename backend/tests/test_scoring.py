"""Scoring rules: component scaling, explanations, efficiency, and personalized tips."""

import datetime as dt
import json
from pathlib import Path

from app.seed.challenges import CHALLENGES
from app.services import judge
from app.services.scoring import (
    Evidence,
    PromptView,
    RunView,
    efficiency,
    render,
    score_debug,
    score_improvement,
    score_prompt_quality,
    score_tests,
)

RUBRIC = json.loads((Path(__file__).resolve().parents[1] / "app" / "seed" / "rubric.json").read_text(encoding="utf-8"))
TWO_SUM = next(c for c in CHALLENGES if c["slug"] == "two-sum")
T0 = dt.datetime(2026, 1, 1, 12, 0, tzinfo=dt.timezone.utc)
DETAILED = (
    "Write a Python function two_sum(nums: list[int], target: int) -> list[int] that returns the indices of the two numbers "
    "adding up to target. Each input has exactly one solution and you may not use the same element twice. Handle negative "
    "numbers, duplicate values and zeros. nums.length is up to 10^4, so use a hash map for O(n) time. "
    "Example: nums = [2, 7, 11, 15], target = 9 returns [0, 1]."
)
SITE = {
    "before": "        need = target - value",
    "after": "        need = target + value",
    "description": "Line 4: `need = target - value` became `need = target + value` (arithmetic sign flipped).",
}


def prompt(seq, text, charged=400, *, minutes=0.0, phase="coding", rate=None, warnings=()):
    return PromptView(
        seq=seq,
        phase=phase,
        text=text,
        charged=charged,
        pass_rate_after=rate,
        warnings=list(warnings),
        created_at=T0 + dt.timedelta(minutes=minutes),
        context_before=charged + 200,
        context_after=charged,
    )


def results(passed, total, hidden_from=None):
    out = []
    for i in range(total):
        ok = i < passed
        out.append(
            {
                "id": str(i),
                "name": f"Case {i + 1}",
                "category": "edge" if i % 2 else "basic",
                "visibility": "hidden" if hidden_from is not None and i >= hidden_from else "public",
                "status": "pass" if ok else "fail",
                "input": "nums = [1, 2]",
                "expected": "[0, 1]",
                "actual": "[0, 1]" if ok else "[1, 0]",
                "error": None,
                "stdout": "",
                "duration_ms": 3,
            }
        )
    return out


def run(passed, total, kind="final_prebug", minutes=0.0, hidden_from=5):
    return RunView(kind=kind, passed=passed, total=total, results=results(passed, total, hidden_from), created_at=T0 + dt.timedelta(minutes=minutes))


def evidence(prompts, *, prebug=None, final=None, runs=(), tokens=None, bug=False, site=None, code=""):
    return Evidence(
        title=TWO_SUM["title"],
        statement=TWO_SUM["statement"],
        constraints=TWO_SUM["constraints"],
        entry="two_sum",
        language="python",
        rubric=RUBRIC,
        required_specifics=TWO_SUM["required_specifics"],
        budget=8000,
        tokens_used=tokens if tokens is not None else sum(p.charged for p in prompts),
        prompts=list(prompts),
        runs=list(runs),
        prebug=prebug,
        final=final,
        bug_injected=bug,
        mutation_site=site,
        final_code=code,
        started_at=T0,
        submitted_at=T0 + dt.timedelta(minutes=25),
        bug_injected_at=T0 + dt.timedelta(minutes=10) if bug else None,
    )


def components(ev):
    return [score_prompt_quality(ev), score_improvement(ev), score_tests(ev), score_debug(ev)], efficiency(ev)


def efficient_profile():
    runs = [run(5, 5, "public", 3, None), run(2, 5, "bug_check", 3.1, None), run(5, 5, "debug", 8, None)]
    return evidence(
        [prompt(1, DETAILED, charged=900, rate=1.0)],
        prebug=run(10, 10),
        final=run(10, 10, "final_debug"),
        runs=runs,
        bug=True,
        site=SITE,
        code=TWO_SUM["reference"]["python"],
    )


def wasteful_profile():
    restated = {"kind": "restated_statement", "message": "You re-pasted the problem statement", "tokens": 640}
    repeated = {"kind": "repeated_prompt", "message": "Similar to the previous prompt"}
    heavy = {"kind": "high_consumption", "message": "More than twice your average"}
    ps = [
        prompt(1, "Solve Two Sum. " + TWO_SUM["statement"], charged=2200, warnings=[restated]),
        prompt(2, "Solve Two Sum correctly.", charged=2100, minutes=0.05, warnings=[repeated]),
        prompt(3, "Please solve Two Sum correctly.", charged=2400, minutes=1, warnings=[repeated, heavy]),
    ]
    return evidence(ps, prebug=run(6, 10), runs=[run(2, 5, "public", 0.5, None)], tokens=6700)


def test_spec_example_of_poor_improvement_scores_low():
    ps = [prompt(1, "Solve Two Sum.", minutes=0), prompt(2, "Solve Two Sum correctly.", minutes=1), prompt(3, "Please solve Two Sum correctly.", minutes=2)]
    c = score_improvement(evidence(ps))
    assert c["score"] <= 2
    assert c["band"] == "Repeated or ineffective"
    assert sum(1 for ln in c["lines"] if ln["kind"] == "deduction" and "reworded" in ln["text"]) == 2


def test_improvement_rewards_new_detail_feedback_and_pass_rate_gain():
    ps = [
        prompt(1, "Write two_sum(nums, target) returning the indices of the two numbers that add up to target.", minutes=0, rate=0.6),
        prompt(2, "Test Case 4 failed: expected [0, 1] but got [1, 0]. Handle duplicate values and negative numbers with a hash map for O(n).", minutes=5, rate=1.0),
    ]
    c = score_improvement(evidence(ps, runs=[run(3, 5, "public", 3, None)]))
    assert c["score"] == 10
    texts = " ".join(ln["text"] for ln in c["lines"])
    assert "failing test results" in texts and "Pass rate rose" in texts and "new detail" in texts


def test_tests_component_scales_to_thirty_and_lists_each_failure():
    c = score_tests(evidence([], prebug=run(8, 10)))
    assert c["score"] == 24.0
    assert c["band"] == "Most tests passed"
    deductions = [ln for ln in c["lines"] if ln["kind"] == "deduction"]
    assert len(deductions) == 2 and all(ln["points"] == -3.0 for ln in deductions)
    assert render(c).startswith("Score 24/30. Reason: 8 of 10 tests passed")


def test_debug_not_reached_scores_zero_with_reason():
    c = score_debug(evidence([prompt(1, "Solve it")], prebug=run(3, 10)))
    assert c["score"] == 0
    assert "not reached" in c["summary"]


def test_debug_token_penalty_and_fix_evidence():
    ps = [prompt(1, DETAILED, charged=1000), prompt(2, "Case 2 fails after the change, find the bug", charged=2600, phase="debug", minutes=12)]
    runs = [run(2, 5, "bug_check", 10, None), run(5, 5, "debug", 14, None)]
    ev = evidence(ps, prebug=run(10, 10), final=run(10, 10, "final_debug"), runs=runs, bug=True, site=SITE, code=TWO_SUM["reference"]["python"])
    c = score_debug(ev)
    # 2,600 debug tokens exceed 30 percent of the 8,000 budget, so the 2 point penalty applies.
    assert c["score"] == 18.0
    assert "original line restored" in c["summary"]
    assert "re-tested" in c["summary"]
    assert any(ln["kind"] == "deduction" and "2,600 tokens" in ln["text"] for ln in c["lines"])


def test_prompt_quality_rules_prefer_specific_prompts():
    vague = score_prompt_quality(evidence([prompt(1, "Solve Two Sum.")]))
    detailed = score_prompt_quality(evidence([prompt(1, DETAILED)]))
    assert vague["method"] == "rules"
    assert len(detailed["criteria"]) == 8
    assert detailed["score"] > vague["score"] + 15
    assert any("shorter than" in ln["text"] for ln in vague["lines"])
    assert any("never mentioned" in ln["text"] for ln in vague["lines"])


def test_no_prompts_scores_zero_everywhere_prompting_counts():
    ev = evidence([], prebug=run(10, 10))
    assert score_prompt_quality(ev)["score"] == 0
    assert score_improvement(ev)["score"] == 0


def test_efficiency_rating_and_waste_downgrade():
    ps = [prompt(1, "Write two_sum using a hash map", charged=1500), prompt(2, "Now handle negative numbers and duplicates", charged=1500, minutes=2)]
    lean = efficiency(evidence(ps))
    assert lean["rating"] == "Excellent"
    assert lean["context_saved_tokens"] == 400
    restated = {"kind": "restated_statement", "message": "", "tokens": 600}
    ps[0] = prompt(1, "Write two_sum using a hash map", charged=1500, warnings=[restated])
    downgraded = efficiency(evidence(ps))
    assert downgraded["rating"] == "Good"
    assert "lowered the rating" in downgraded["reason"]


def test_every_component_explains_itself():
    for ev in (efficient_profile(), wasteful_profile()):
        comps, _eff = components(ev)
        assert sum(c["max"] for c in comps) == 100
        for c in comps:
            assert c["summary"] and c["lines"]
            assert render(c).startswith(f"Score {c['score']:g}/{c['max']}. Reason: ")


async def test_tips_are_personalized_per_session(monkeypatch):
    monkeypatch.setattr(judge, "judge_model", lambda: "")
    feedback = []
    for ev in (efficient_profile(), wasteful_profile()):
        comps, eff = components(ev)
        fb = await judge.write_feedback(ev, comps, eff)
        assert fb["source"] == "rules"
        assert fb["strengths"] and fb["improvements"]
        assert 2 <= len(fb["tips"]) <= 4
        feedback.append(fb)
    assert feedback[0]["tips"] != feedback[1]["tips"]
    assert not set(feedback[0]["tips"]) & set(feedback[1]["tips"])
    assert any("2,200 tokens" in t for t in feedback[1]["tips"])


def test_generated_text_has_no_em_dashes():
    for ev in (efficient_profile(), wasteful_profile()):
        comps, eff = components(ev)
        blob = json.dumps([comps, eff, judge.rule_feedback(ev, comps, eff)], ensure_ascii=False)
        assert "\u2014" not in blob and "\u2013" not in blob


def test_judge_reply_parsing_tolerates_fences():
    assert judge.parse_json('```json\n{"criteria": {}}\n```') == {"criteria": {}}
    assert judge.parse_json('Here you go: {"a": 1} done') == {"a": 1}
    assert judge.parse_json("not json") is None
