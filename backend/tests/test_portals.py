import datetime as dt
import io
from types import SimpleNamespace

from openpyxl import load_workbook

from app.api.admin import ChallengeIn, _problems
from app.api.reviewer import EXPORT_HEADERS, _correctness, _pearson, build_workbook
from app.seed.challenges import TOP_K
from app.seed.synthetic import PERSONAS, Ask
from app.services.report_view import effective_scores


def _row(**over) -> dict:
    row = {
        "candidate": {"name": "Ava Chen", "email": "ava.chen@synthetic.example", "synthetic": True},
        "challenge": {"title": "Top K Frequent Elements", "slug": "top-k-frequent-elements"},
        "language": "python",
        "components": {"prompt_quality": 36.5, "prompt_improvement": 9.0, "tests": 30.0, "debug": 20.0},
        "total": 95.5,
        "tokens_used": 1360,
        "budget": 12000,
        "efficiency_percent": 88.7,
        "efficiency_rating": "Excellent",
        "time_taken_seconds": 630,
        "submitted_at": "2026-11-21T15:10:30+00:00",
        "auto_submitted": False,
        "passed": True,
        "proctor": {"total": 1, "flagged": 0, "high": 0},
    }
    row.update(over)
    return row


def test_export_has_spec_columns_and_formats():
    data = build_workbook([_row(), _row(candidate={"name": "", "email": "x@synthetic.example", "synthetic": True}, time_taken_seconds=None)])
    wb = load_workbook(io.BytesIO(data))
    ws = wb["Results"]
    assert [c.value for c in ws[1]] == EXPORT_HEADERS
    assert ws["A2"].value == "Ava Chen"
    assert ws["A3"].value == "x@synthetic.example"
    assert ws["F2"].value == 95.5
    assert ws["G2"].number_format == "#,##0"
    assert abs(ws["I2"].value - 0.887) < 1e-9
    assert ws["I2"].number_format == "0.0%"
    assert ws["J2"].number_format == "[h]:mm:ss"
    assert ws.freeze_panes == "B2"
    assert "Details" in wb.sheetnames


def test_effective_scores_use_latest_override():
    card = SimpleNamespace(components=[{"key": "tests", "score": 24.0}, {"key": "debug", "score": 10.0}])
    t0 = dt.datetime(2026, 11, 1, tzinfo=dt.timezone.utc)
    overrides = [
        SimpleNamespace(component="debug", override_score=14.0, created_at=t0),
        SimpleNamespace(component="debug", override_score=16.0, created_at=t0 + dt.timedelta(minutes=5)),
    ]
    assert effective_scores(card, overrides) == {"tests": 24.0, "debug": 16.0}
    assert effective_scores(card, []) == {"tests": 24.0, "debug": 10.0}


def _body(**over) -> ChallengeIn:
    data = {
        "title": TOP_K["title"],
        "difficulty": TOP_K["difficulty"],
        "statement": TOP_K["statement"],
        "constraints": TOP_K["constraints"],
        "samples": TOP_K["samples"],
        "languages": ["python"],
        "time_limit_minutes": 30,
        "token_budget": 12000,
        "mode": TOP_K["mode"],
        "comparator": TOP_K["comparator"],
        "param_names": TOP_K["param_names"],
        "signatures": {"python": TOP_K["signatures"]["python"]},
        "reference": {"python": TOP_K["reference"]["python"]},
        "required_specifics": TOP_K["required_specifics"],
        "tests": [{**t, "visibility": v} for v in ("public", "hidden") for t in TOP_K["tests"][v]],
        "mutations": [m for m in TOP_K["mutations"] if m["language"] == "python"],
    }
    data.update(over)
    return ChallengeIn(**data)


def test_demo_challenge_shape_is_valid():
    body = _body()
    assert _problems(body) == []
    assert sum(1 for t in body.tests if t.visibility == "public") == 5
    assert sum(1 for t in body.tests if t.visibility == "hidden") == 5
    assert len(body.mutations) == 1


def test_challenge_problems_are_reported():
    assert any("add up to 100" in p for p in _problems(_body(rubric_weights={"prompt_quality": 40, "prompt_improvement": 10, "tests": 30, "debug": 30})))
    assert _problems(_body(rubric_weights={"prompt_quality": 30, "prompt_improvement": 20, "tests": 30, "debug": 20})) == []
    bad_op = [{"name": "x", "language": "python", "operators": [{"op": "not_an_operator"}]}]
    assert any("unknown operator" in p for p in _problems(_body(mutations=bad_op)))
    unnamed = [{"name": "x", "language": "python", "operators": [{"op": "call_arg_off_by_one", "params": {"names": [" "]}}]}]
    assert any("function name" in p for p in _problems(_body(mutations=unnamed)))
    public_only = [{**t, "visibility": "public"} for t in TOP_K["tests"]["public"]]
    assert any("hidden test" in p for p in _problems(_body(tests=public_only)))
    js_mutation = [m for m in TOP_K["mutations"] if m["language"] == "javascript"]
    assert any("does not offer" in p for p in _problems(_body(mutations=js_mutation)))
    assert any("reference solution" in p for p in _problems(_body(reference={})))


def test_correctness_uses_rubric_maximums():
    assert _correctness({"components": {"tests": 30.0, "debug": 10.0}, "component_max": {"tests": 30.0, "debug": 20.0}}) == 80.0
    assert _correctness({"components": {"tests": 20.0, "debug": 20.0}, "component_max": {"tests": 40.0, "debug": 40.0}}) == 50.0
    assert _correctness({"components": None, "component_max": None}) == 0.0


def test_pearson_needs_three_points():
    assert _pearson([1, 2], [1, 2]) is None
    assert _pearson([1, 2, 3], [2, 4, 6]) == 1.0
    assert _pearson([1, 2, 3], [5, 5, 5]) is None


def test_personas_cover_the_five_required_profiles():
    by_key = {p.key: p for p in PERSONAS}
    assert len(by_key) == 5
    asks = {k: [s for s in p.steps if isinstance(s, Ask)] for k, p in by_key.items()}
    budget = TOP_K["token_budget"]
    # Exhausted budget: planned charges reach the budget; the replay caps the last prompt at what is left.
    assert sum(a.charged for a in asks["diego.alvarez"]) >= budget
    # Correct but wasteful: well above the efficient candidate's usage.
    assert sum(a.charged for a in asks["ben.okafor"]) > 5 * sum(a.charged for a in asks["ava.chen"])
    # Debug-stage spend above the penalty allowance only for the wasteful candidate.
    debug_ben = sum(a.charged for a in asks["ben.okafor"] if a.minute > 6.2)
    assert debug_ben > 0.3 * budget
    assert by_key["diego.alvarez"].auto_submit
    for p in PERSONAS:
        assert p.submit_minute <= TOP_K["time_limit_minutes"]
        assert all(s.minute < p.submit_minute for s in p.steps)
        for a in asks[p.key]:
            assert "\u2014" not in a.text and "\u2014" not in a.reply
