"""Pure scoring rules for the 40/10/30/20 model and the informational token efficiency rating.

Inputs are plain dataclasses so every rule can be tested without a database. Each component returns a summary and
individual award, deduction and note lines, so a report never shows a bare number.
"""

from __future__ import annotations

import datetime as dt
import json
import re
from collections import Counter
from dataclasses import dataclass, field

from app.core.config import settings
from app.services.similarity import content_words, cosine, is_exact_repeat, new_information_ratio, words

WASTE_WARNINGS = {"repeated_prompt", "restated_statement", "pasted_code"}
REDUNDANT_WARNINGS = {"restated_statement", "pasted_code"}
RATINGS = ["Excellent", "Good", "Average", "Poor"]
MAX_FAILURE_LINES = 6

REQUEST = re.compile(
    r"\b(write|implement|create|build|return|fix|change|update|add|handle|explain|why|optimi[sz]e|use|refactor|debug|"
    r"find|show|rewrite|modify|check|ensure|keep|remove|replace)\b",
    re.I,
)
CONSTRAINT = re.compile(
    r"(10\s*\^\s*\d+|\b10\*\*\d+|\b\d{3,}\b|<=|>=|\bconstraints?\b|\blimits?\b|\bat most\b|\bat least\b|\bup to\b|"
    r"\bbounded\b|\bguarantee\w*|\brange\b|\blength\b|\bcapacity\b)",
    re.I,
)
IO = re.compile(
    r"(\breturns?\b|\binput\b|\boutput\b|\bexample\b|\be\.g\.|->|=>|\blist of\b|\barray of\b|\bboolean\b|\btrue\b|"
    r"\bfalse\b|\bformat\b|\bsignature\b|\bparameters?\b)",
    re.I,
)
ALGO = re.compile(
    r"(\bo\s*\([^)]{1,20}\)|\bhash\w*|\bheaps?\b|\bheapq\b|\bstack\b|\bqueue\b|\bdeque\b|\blinear\b|\blogarithmic\b|"
    r"\bbuckets?\b|\bcomplexity\b|\boptimi[sz]\w*|\bdictionary\b|\bdict\b|\bhashmap\b|\btwo[- ]pointers?\b|\bsort\w*|"
    r"\blinked list\b|\bordereddict\b|\bcounter\b|\bdoubly\b)",
    re.I,
)
TYPES = re.compile(r"\b(int|integer|list|array|string|str|dict|bool|boolean|tuple|class|method|function|type hints?)\b", re.I)
EDGE = (
    "empty", "edge", "duplicat", "negative", "zero", "single", "tie", "boundar", "null", "none", "overflow", "large",
    "minimum", "maximum", "invalid", "capacity", "nested", "unbalanced", "evict", "extreme",
)
FAILURE_WORDS = ("fail", "error", "expected", "actual", "wrong", "bug", "incorrect", "exception", "traceback", "test", "broken", "mismatch")


# Inputs ---------------------------------------------------------------------------------------------------------


@dataclass
class PromptView:
    seq: int
    phase: str
    text: str
    charged: int
    completion: int = 0
    similarity: float | None = None
    pass_rate_after: float | None = None
    warnings: list[dict] = field(default_factory=list)
    created_at: dt.datetime | None = None
    context_before: int = 0
    context_after: int = 0

    @property
    def warning_kinds(self) -> set[str]:
        return {str(w.get("kind", "")) for w in self.warnings}


@dataclass
class RunView:
    kind: str
    passed: int
    total: int
    results: list[dict]
    created_at: dt.datetime | None = None

    @property
    def fraction(self) -> float:
        return self.passed / self.total if self.total else 0.0

    @property
    def failed(self) -> list[dict]:
        return [r for r in self.results if r.get("status") != "pass"]

    @property
    def all_passed(self) -> bool:
        return self.total > 0 and self.passed == self.total


@dataclass
class Evidence:
    title: str
    statement: str
    constraints: list[str]
    entry: str
    language: str
    rubric: dict
    required_specifics: list[dict]
    budget: int
    tokens_used: int
    prompts: list[PromptView]
    runs: list[RunView]
    prebug: RunView | None
    final: RunView | None = None
    bug_injected: bool = False
    bug_skipped: bool = False
    mutation_site: dict | None = None
    final_code: str = ""
    started_at: dt.datetime | None = None
    submitted_at: dt.datetime | None = None
    bug_injected_at: dt.datetime | None = None
    auto_submitted: bool = False


# Formatting -----------------------------------------------------------------------------------------------------


def r1(x: float) -> float:
    return round(float(x) + 1e-9, 1)


def fmt(x: float) -> str:
    s = f"{float(x):.1f}"
    return s[:-2] if s.endswith(".0") else s


def fmt_int(x: float) -> str:
    return f"{int(round(x)):,}"


def pct(fraction: float) -> str:
    return f"{round(fraction * 100)} percent"


def plural(n: int, word: str, many: str | None = None) -> str:
    return f"{n} {word if n == 1 else (many or word + 's')}"


def seq_list(seqs: list[int]) -> str:
    items = sorted(set(seqs))
    if not items:
        return "no prompts"
    if len(items) == 1:
        return f"prompt {items[0]}"
    return "prompts " + ", ".join(str(s) for s in items[:-1]) + f" and {items[-1]}"


def line(kind: str, text: str, points: float | None = None) -> dict:
    return {"kind": kind, "text": text, "points": None if points is None else r1(points)}


def award(text: str, points: float | None = None) -> dict:
    return line("award", text, None if points is None else abs(points))


def deduct(text: str, points: float) -> dict:
    return line("deduction", text, -abs(points))


def note(text: str) -> dict:
    return line("note", text)


def _max(rubric: dict, key: str) -> float:
    return float(rubric["components"][key]["max"])


def band(rubric: dict, key: str, score: float, maximum: float) -> str:
    bands = rubric.get("bands", {}).get(key) or []
    for threshold, label in bands:
        if score >= float(threshold) * maximum - 0.01:
            return label
    return bands[-1][1] if bands else ""


def component(rubric: dict, key: str, score: float, summary: str, lines: list[dict], **extra) -> dict:
    meta = rubric["components"][key]
    maximum = float(meta["max"])
    value = r1(min(maximum, max(0.0, score)))
    return {
        "key": key,
        "label": meta["label"],
        "score": value,
        "max": int(maximum) if maximum.is_integer() else maximum,
        "band": band(rubric, key, value, maximum),
        "summary": summary.strip(),
        "lines": lines,
        **extra,
    }


def render(c: dict) -> str:
    return f"Score {fmt(c['score'])}/{fmt(c['max'])}. Reason: {c['summary']}"


def criteria_spec(rubric: dict) -> list[dict]:
    """Prompt Quality criteria with their maximum marks, scaled so the weights always sum to the component max."""
    crits = rubric.get("prompt_quality_criteria") or []
    total = sum(float(c["weight"]) for c in crits) or 1.0
    maximum = _max(rubric, "prompt_quality")
    return [
        {"key": c["key"], "label": c["label"], "max": r1(float(c["weight"]) * maximum / total), "description": c.get("description", "")}
        for c in crits
    ]


# Shared evidence helpers ----------------------------------------------------------------------------------------


def _clip(value: object, limit: int = 60) -> str:
    text = value if isinstance(value, str) else json.dumps(value)
    return text if len(text) <= limit else text[: limit - 3] + "..."


def describe_failure(r: dict) -> str:
    status = r.get("status")
    if status == "timeout":
        return "timed out"
    if status == "error":
        err = (r.get("error") or "").strip().splitlines()
        return f"raised {_clip(err[-1], 80)}" if err else "raised an error"
    actual = r.get("actual")
    return f"expected {_clip(r.get('expected'))}, got {_clip(actual) if actual is not None else 'no value'}"


def _failure_lines(run: RunView, per_test: float) -> list[dict]:
    out = []
    failed = run.failed
    for r in failed[:MAX_FAILURE_LINES]:
        vis = str(r.get("visibility", "public")).capitalize()
        out.append(deduct(f'{vis} test "{r.get("name")}" ({r.get("category", "basic")}) {describe_failure(r)}.', per_test))
    rest = len(failed) - MAX_FAILURE_LINES
    if rest > 0:
        out.append(deduct(f"{plural(rest, 'more test')} failed.", per_test * rest))
    return out


def _split(run: RunView) -> tuple[list[dict], list[dict]]:
    return (
        [r for r in run.results if r.get("visibility") != "hidden"],
        [r for r in run.results if r.get("visibility") == "hidden"],
    )


def _passed(rows: list[dict]) -> int:
    return sum(1 for r in rows if r.get("status") == "pass")


def _robustness(run: RunView) -> str:
    statuses = {r.get("status") for r in run.results}
    failed_cats = sorted({str(r.get("category", "basic")) for r in run.failed})
    passed_cats = sorted({str(r.get("category", "basic")) for r in run.results if r.get("status") == "pass"} - set(failed_cats))
    parts = []
    if not run.failed:
        parts.append(f"Every case passed, including {', '.join(passed_cats)} tests." if passed_cats else "Every case passed.")
    else:
        parts.append(f"Failures were in {', '.join(failed_cats)} tests.")
        if passed_cats:
            parts.append(f"{', '.join(passed_cats).capitalize()} tests were handled correctly.")
    if "timeout" in statuses:
        parts.append("At least one test timed out, so the solution is too slow for the largest inputs.")
    if "error" in statuses:
        parts.append("Some tests raised runtime errors instead of returning a value.")
    return " ".join(parts)


def _all_text(ev: Evidence) -> str:
    return "\n".join(p.text for p in ev.prompts)


def _entry_variants(entry: str) -> set[str]:
    if not entry:
        return set()
    snake = re.sub(r"(?<!^)(?=[A-Z])", "_", entry).lower()
    parts = [p for p in snake.split("_") if p]
    camel = parts[0] + "".join(x.capitalize() for x in parts[1:]) if parts else entry
    return {entry.lower(), snake, camel.lower()}


def _hits(pattern: re.Pattern, prompts: list[PromptView]) -> tuple[list[str], list[int]]:
    found: list[str] = []
    seqs: list[int] = []
    for p in prompts:
        ms = [re.sub(r"\s+", " ", m.group(0).strip().lower()) for m in pattern.finditer(p.text)]
        if ms:
            seqs.append(p.seq)
            found.extend(m for m in ms if m not in found)
    return found, seqs


def _edge_terms(text: str) -> set[str]:
    ws = words(text)
    return {t for t in EDGE if any(w.startswith(t) for w in ws)}


def _edge_hits(prompts: list[PromptView]) -> tuple[list[str], list[int]]:
    found: list[str] = []
    seqs: list[int] = []
    for p in prompts:
        hit = sorted(_edge_terms(p.text))
        if hit:
            seqs.append(p.seq)
            found.extend(t for t in hit if t not in found)
    return found, seqs


def _mentioned(found: list[str], seqs: list[int], none_text: str) -> str:
    if not found:
        return none_text
    return f"Mentioned {', '.join(found[:4])} in {seq_list(seqs)}."


def specifics(ev: Evidence) -> tuple[list[str], list[str]]:
    low = _all_text(ev).lower()
    present, missing = [], []
    for spec in ev.required_specifics:
        terms = [str(t).lower() for t in spec.get("any", [])]
        (present if any(t in low for t in terms) else missing).append(spec["label"])
    return present, missing


def _detail_terms(text: str) -> set[str]:
    cons = {re.sub(r"\s+", " ", m.group(0).strip().lower()) for m in CONSTRAINT.finditer(text)}
    algo = {re.sub(r"\s+", " ", m.group(0).strip().lower()) for m in ALGO.finditer(text)}
    return _edge_terms(text) | cons | algo


def _is_duplicate(prev: PromptView, cur: PromptView) -> tuple[str | None, float]:
    sim = cur.similarity if cur.similarity is not None else cosine(prev.text, cur.text)
    if is_exact_repeat(prev.text, cur.text):
        return "exact", sim
    if sim >= settings.similarity_threshold:
        return "semantic", sim
    return None, sim


# Test Cases, 30 -------------------------------------------------------------------------------------------------


def score_tests(ev: Evidence) -> dict:
    key = "tests"
    maximum = _max(ev.rubric, key)
    run = ev.prebug
    if run is None or run.total == 0:
        return component(ev.rubric, key, 0, "No solution was available to test, so no test marks were awarded.", [deduct("No code was tested.", maximum)])
    pub, hid = _split(run)
    which = "the accepted solution from before the bug was injected" if ev.bug_injected else "the submitted solution"
    score = run.fraction * maximum
    lines = [award(f"Passed {_passed(pub)} of {len(pub)} public and {_passed(hid)} of {len(hid)} hidden tests on {which}.", score)]
    lines += _failure_lines(run, maximum / run.total)
    summary = f"{run.passed} of {run.total} tests passed ({pct(run.fraction)}) on {which}. {_robustness(run)}"
    return component(ev.rubric, key, score, summary, lines)


# Debug Test Cases, 20 -------------------------------------------------------------------------------------------


def fixed_at_site(site: dict | None, code: str) -> bool | None:
    """True when the mutated line is gone and the original line is back. None when there is no site to compare."""
    if not site or not site.get("before"):
        return None
    lines = {ln.strip() for ln in code.splitlines()}
    before = str(site.get("before", "")).strip()
    after = str(site.get("after", "")).strip()
    still_mutated = bool(after) and after != "pass" and after in lines and after != before
    return before in lines and not still_mutated


def score_debug(ev: Evidence) -> dict:
    key = "debug"
    maximum = _max(ev.rubric, key)
    if ev.bug_skipped:
        run = ev.prebug
        if run is None or run.total == 0:
            return component(ev.rubric, key, 0, "No bug could be injected and no code was tested.", [deduct("No test results.", maximum)])
        score = run.fraction * maximum
        return component(
            ev.rubric,
            key,
            score,
            "No mutation made a public test fail on this solution, so no bug was injected. The debug marks follow the final test results.",
            [note("The mutation engine found no change that broke a public test."), award(f"{run.passed} of {run.total} tests passed on the final code.", score)],
        )
    if not ev.bug_injected:
        return component(
            ev.rubric,
            key,
            0,
            "The debug stage was not reached. The public tests never all passed, so no bug was injected.",
            [deduct("Debug stage not reached.", maximum)],
        )
    run = ev.final
    if run is None or run.total == 0:
        return component(ev.rubric, key, 0, "The debugged code could not be tested.", [deduct("No test results for the debugged code.", maximum)])

    base = run.fraction * maximum
    debug_prompts = [p for p in ev.prompts if p.phase == "debug"]
    debug_tokens = sum(p.charged for p in debug_prompts)
    allowance = settings.debug_token_penalty_percent / 100 * ev.budget
    lines = [award(f"After the fix, {run.passed} of {run.total} public and hidden tests passed.", base)]
    lines += _failure_lines(run, maximum / run.total)
    penalty = 0.0
    if debug_tokens > allowance:
        penalty = settings.debug_token_penalty_points
        lines.append(
            deduct(
                f"Debugging used {fmt_int(debug_tokens)} tokens, more than {fmt(settings.debug_token_penalty_percent)} percent "
                f"of the {fmt_int(ev.budget)} token budget ({fmt_int(allowance)} tokens).",
                penalty,
            )
        )
    else:
        lines.append(note(f"Debugging used {fmt_int(debug_tokens)} tokens, within the {fmt(settings.debug_token_penalty_percent)} percent allowance of {fmt_int(allowance)} tokens."))

    site = ev.mutation_site or {}
    desc = str(site.get("description") or "the injected change").rstrip(".")
    fixed = fixed_at_site(site, ev.final_code)
    debug_runs = [r for r in ev.runs if r.kind == "debug"]
    first_green = next((r for r in debug_runs if r.all_passed), None)

    parts = []
    if fixed:
        parts.append(f"The injected bug was found and the original line restored ({desc})")
    elif run.all_passed:
        parts.append(f"All tests pass after a fix that differs from the original line ({desc})")
    else:
        parts.append(f"The injected bug was not fully fixed ({desc})")
    effort = f"Debugging took {plural(len(debug_runs), 'test run')} and {plural(len(debug_prompts), 'AI prompt')}"
    if first_green and first_green.created_at and ev.bug_injected_at:
        minutes = max(0.0, (first_green.created_at - ev.bug_injected_at).total_seconds() / 60)
        effort += f", with the first fully passing run {fmt(minutes)} minutes after the bug appeared"
    parts.append(effort)
    last = debug_runs[-1] if debug_runs else None
    parts.append("The fix was re-tested before submitting" if last and last.all_passed else "The fix was not confirmed with a fully passing test run before submitting")
    return component(ev.rubric, key, base - penalty, ". ".join(parts) + ".", lines, debug_tokens=debug_tokens)


# Prompt Quality, 40 ---------------------------------------------------------------------------------------------


def heuristic_criteria(ev: Evidence) -> list[dict]:
    """Rule-based criterion scores, used when the judge model is unavailable."""
    ps = ev.prompts
    n = len(ps)
    h = ev.rubric.get("heuristics", {})
    min_words = int(h.get("min_words", 12))
    text = _all_text(ev)
    low = text.lower()
    counts = [len(words(p.text)) for p in ps]
    levels: dict[str, float] = {}
    notes: dict[str, str] = {}

    clear = [p for p, c in zip(ps, counts) if c >= min_words and REQUEST.search(p.text)]
    levels["clarity"] = 0.3 + 0.7 * (len(clear) / n)
    notes["clarity"] = f"{len(clear)} of {n} prompts made a direct request in at least {min_words} words. The average prompt had {round(sum(counts) / n)} words."

    stmt = set(content_words(ev.statement + " " + " ".join(ev.constraints)))
    shared = sorted(stmt & set(content_words(text)))
    target = max(1, min(10, len(stmt) // 3))
    levels["understanding"] = min(1.0, len(shared) / target)
    notes["understanding"] = f"Prompts used {plural(len(shared), 'key term')} from the problem, such as {', '.join(shared[:4])}." if shared else "Prompts did not use the problem's key terms."

    names_entry = any(v in low for v in _entry_variants(ev.entry))
    types, _ = _hits(TYPES, ps)
    present, _missing = specifics(ev)
    ratio = len(present) / len(ev.required_specifics) if ev.required_specifics else 1.0
    levels["specificity"] = min(1.0, (0.4 if names_entry else 0.0) + (0.2 if types else 0.0) + 0.4 * ratio)
    notes["specificity"] = f"{'Named' if names_entry else 'Did not name'} the entry point {ev.entry} and covered {len(present)} of {len(ev.required_specifics)} required details."

    found, seqs = _hits(CONSTRAINT, ps)
    levels["constraints"] = 0.0 if not found else (0.6 if len(found) == 1 else 1.0)
    notes["constraints"] = _mentioned(found, seqs, "No input sizes, limits or guarantees were mentioned.")

    found, seqs = _hits(IO, ps)
    levels["io"] = 0.0 if not found else (0.5 if len(found) == 1 else 1.0)
    notes["io"] = _mentioned(found, seqs, "Input types and the expected output were not described.")

    found, seqs = _edge_hits(ps)
    levels["edge_cases"] = [0.0, 0.5, 0.8, 1.0][min(3, len(found))]
    notes["edge_cases"] = _mentioned(found, seqs, "No edge cases were mentioned.")

    algo, seqs = _hits(ALGO, ps)
    levels["algorithm"] = 0.0 if not algo else (0.6 if len(algo) == 1 else 1.0)
    notes["algorithm"] = _mentioned(algo, seqs, "No approach or target complexity was requested.")

    levels["technical_accuracy"] = 0.7 if (algo or types) else 0.5
    notes["technical_accuracy"] = (
        "Estimated by rules: technical terms were used, and no incorrect claims were detected."
        if (algo or types)
        else "Estimated by rules: few technical terms were used, so accuracy could not be shown."
    )

    out = []
    for c in criteria_spec(ev.rubric):
        level = levels.get(c["key"], 0.5)
        out.append({"key": c["key"], "label": c["label"], "max": c["max"], "score": r1(level * c["max"]), "evidence": notes.get(c["key"], "Estimated by rules.")})
    return out


def heuristic_deductions(ev: Evidence) -> tuple[list[dict], float]:
    """Length, repetition ratio and required-specifics checks applied on top of the criteria."""
    h = ev.rubric.get("heuristics", {})
    ps = ev.prompts
    n = len(ps)
    lines: list[dict] = []
    total = 0.0
    min_words = int(h.get("min_words", 12))
    short = [p.seq for p in ps if len(words(p.text)) < min_words]
    if short:
        d = float(h.get("short_prompt_deduction", 2)) * len(short) / n
        lines.append(deduct(f"{len(short)} of {n} prompts were shorter than {min_words} words ({seq_list(short)}).", d))
        total += d
    if n > 1:
        repeated = [cur.seq for prev, cur in zip(ps, ps[1:]) if _is_duplicate(prev, cur)[0]]
        if repeated:
            ratio = len(repeated) / (n - 1)
            d = float(h.get("repetition_deduction_max", 3)) * ratio
            lines.append(deduct(f"Repetition ratio {pct(ratio)}: {seq_list(repeated)} closely repeated the prompt before.", d))
            total += d
    _present, missing = specifics(ev)
    if missing:
        d = min(float(h.get("specifics_deduction_max", 2)), float(h.get("specific_missing_deduction", 0.5)) * len(missing))
        lines.append(deduct(f"Required details never mentioned: {'; '.join(missing)}.", d))
        total += d
    cap = float(h.get("max_total_deduction", 6))
    if total > cap:
        lines.append(note(f"Rule-based deductions are capped at {fmt(cap)} marks, so {fmt(total - cap)} marks were not applied."))
        total = cap
    return lines, total


def score_prompt_quality(ev: Evidence, judged: dict | None = None) -> dict:
    key = "prompt_quality"
    maximum = _max(ev.rubric, key)
    if not ev.prompts:
        crit = [{**{k: c[k] for k in ("key", "label", "max")}, "score": 0.0, "evidence": "No prompts were sent."} for c in criteria_spec(ev.rubric)]
        return component(
            ev.rubric, key, 0, "No prompts were sent to the AI assistant, so there was no prompting to assess.", [deduct("No prompts were sent.", maximum)], criteria=crit, method="none"
        )
    criteria = judged["criteria"] if judged else heuristic_criteria(ev)
    subtotal = sum(c["score"] for c in criteria)
    method = "judge" if judged else "rules"
    lines = [award(f"Criteria awarded {fmt(subtotal)} of {fmt(maximum)} ({'judge model' if judged else 'rule-based estimate'}).", subtotal)]
    for c in criteria:
        short = c["max"] - c["score"]
        if short >= 0.25:
            lines.append(deduct(f"{c['label']} ({fmt(c['score'])}/{fmt(c['max'])}): {c['evidence']}", short))
    h_lines, h_total = heuristic_deductions(ev)
    lines += h_lines

    ranked = sorted(criteria, key=lambda c: (c["score"] / c["max"]) if c["max"] else 1.0)
    weak = [c["label"].lower() for c in ranked[:2] if c["max"] and c["score"] < c["max"]]
    strong = [c["label"].lower() for c in reversed(ranked[-2:]) if c["max"] and c["score"] / c["max"] >= 0.6]
    parts = [f"Across {plural(len(ev.prompts), 'prompt')}"]
    parts.append(f"the strongest areas were {' and '.join(strong)}" if strong else "no criterion was clearly strong")
    summary = ", ".join(parts)
    summary += f", and the weakest were {' and '.join(weak)}." if weak else "."
    if h_total:
        summary += f" Rule checks removed {fmt(h_total)} marks for length, repetition or missing details."
    if judged and judged.get("summary"):
        summary += f" {judged['summary']}"
    return component(ev.rubric, key, subtotal - h_total, summary, lines, criteria=criteria, method=method)


# Prompt Improvement, 10 -----------------------------------------------------------------------------------------


def _run_between(runs: list[RunView], start: dt.datetime | None, end: dt.datetime | None) -> RunView | None:
    if end is None:
        return None
    best = None
    for r in runs:
        if r.created_at is None:
            continue
        if (start is None or r.created_at > start) and r.created_at < end:
            best = r
    return best


def _mentions_failure(text: str, run: RunView) -> bool:
    low = text.lower()
    if any(w in low for w in FAILURE_WORDS):
        return True
    return any(str(r.get("name", "")).lower() in low for r in run.failed if r.get("name"))


def score_improvement(ev: Evidence) -> dict:
    key = "prompt_improvement"
    maximum = _max(ev.rubric, key)
    imp = ev.rubric.get("improvement", {})
    ps = ev.prompts
    if not ps:
        return component(ev.rubric, key, 0, "No prompts were sent, so there was no improvement between prompts to assess.", [deduct("No prompts were sent.", maximum)])
    if len(ps) == 1:
        single = float(imp.get("single_prompt_score", 9))
        lines = [award("One prompt with no repetition or wasted requests.", single), deduct("No follow-up prompt shows learning from feedback.", maximum - single)]
        if ps[0].warning_kinds & REDUNDANT_WARNINGS:
            lines.append(deduct("The prompt re-sent content that was already in context.", imp.get("redundant_tokens", 0.5)))
            single -= float(imp.get("redundant_tokens", 0.5))
        return component(ev.rubric, key, single, "Only one prompt was sent. There was no repetition, but also no later prompt that shows learning from AI answers or test results.", lines)

    # Each follow-up prompt carries an equal share of the marks; a duplicate loses at least that share.
    share = maximum / (len(ps) - 1)
    lines: list[dict] = []
    minus = plus = 0.0
    tally: Counter = Counter()
    seen_terms = _detail_terms(ps[0].text)

    def take(text: str, points: float, kind: str) -> None:
        nonlocal minus
        lines.append(deduct(text, points))
        minus += points
        tally[kind] += 1

    def give(text: str, points: float, kind: str) -> None:
        nonlocal plus
        lines.append(award(text, points))
        plus += points
        tally[kind] += 1

    if ps[0].warning_kinds & REDUNDANT_WARNINGS:
        take(f"Prompt {ps[0].seq} re-sent content that was already in context.", float(imp.get("redundant_tokens", 0.5)), "redundant")

    for i in range(1, len(ps)):
        prev, cur = ps[i - 1], ps[i]
        tag = f"Prompt {cur.seq}"
        dup, sim = _is_duplicate(prev, cur)
        if dup == "exact":
            take(f"{tag} repeated prompt {prev.seq} word for word.", max(float(imp.get("exact_repeat", 2)), share), "duplicate")
        elif dup == "semantic":
            take(f"{tag} reworded prompt {prev.seq} without adding content (similarity {sim:.2f}).", max(float(imp.get("semantic_duplicate", 1.5)), share), "duplicate")
        elif new_information_ratio([p.text for p in ps[:i]], cur.text) < float(imp.get("new_information_ratio", 0.15)):
            take(f"{tag} added almost no new information.", max(float(imp.get("no_new_information", 1)), share / 2), "no_new")

        run = _run_between(ev.runs, prev.created_at, cur.created_at)
        if run is not None and run.failed:
            if _mentions_failure(cur.text, run):
                give(f"{tag} used the failing test results from the run before it.", float(imp.get("feedback_bonus", imp.get("new_constraint_bonus", 0.5))), "feedback")
            else:
                names = ", ".join(str(r.get("name")) for r in run.failed[:2])
                take(f"{tag} did not address the {plural(len(run.failed), 'failing test')} from the run before it ({names}).", float(imp.get("ignored_failure", 1)), "ignored")

        if prev.created_at and cur.created_at:
            gap = (cur.created_at - prev.created_at).total_seconds()
            if gap < settings.prompt_spam_seconds:
                take(f"{tag} was sent {fmt(gap)} seconds after the previous prompt.", float(imp.get("spam", 0.5)), "spam")

        if cur.warning_kinds & REDUNDANT_WARNINGS:
            tokens = sum(int(w.get("tokens") or 0) for w in cur.warnings if w.get("kind") in REDUNDANT_WARNINGS)
            extra = f" ({fmt_int(tokens)} tokens)" if tokens else ""
            take(f"{tag} re-sent content that was already in context{extra}.", float(imp.get("redundant_tokens", 0.5)), "redundant")

        if prev.pass_rate_after is not None and cur.pass_rate_after is not None and cur.pass_rate_after > prev.pass_rate_after:
            give(f"Pass rate rose from {pct(prev.pass_rate_after)} to {pct(cur.pass_rate_after)} after {tag.lower()}.", float(imp.get("pass_rate_gain_bonus", 0.5)), "gain")

        terms = _detail_terms(cur.text)
        new = sorted(terms - seen_terms)
        if new and not dup:
            give(f"{tag} added new detail: {', '.join(new[:3])}.", float(imp.get("new_constraint_bonus", 0.5)), "detail")
        seen_terms |= terms

    score = maximum - minus + plus
    follow = len(ps) - 1
    parts = [f"{plural(follow, 'follow-up prompt')}"]
    parts.append(f"{tally['duplicate']} repeated or reworded" if tally["duplicate"] else "none repeated an earlier prompt")
    if tally["no_new"]:
        parts.append(f"{tally['no_new']} added almost nothing new")
    if tally["ignored"]:
        parts.append(f"{tally['ignored']} ignored failing tests")
    if tally["detail"] or tally["feedback"]:
        parts.append(f"{tally['detail'] + tally['feedback']} added new constraints, edge cases or test feedback")
    summary = parts[0] + ": " + ", ".join(parts[1:]) + "."
    rates = [p.pass_rate_after for p in ps if p.pass_rate_after is not None]
    if len(rates) >= 2:
        summary += f" The public pass rate moved from {pct(rates[0])} to {pct(rates[-1])} over the session."
    if minus == 0:
        summary += " Each prompt built on the one before."
    return component(ev.rubric, key, score, summary, lines)


# Token efficiency (informational) -------------------------------------------------------------------------------


def efficiency(ev: Evidence) -> dict:
    ps = ev.prompts
    n = len(ps)
    used = ev.tokens_used
    budget = max(1, ev.budget)
    used_pct = used / budget * 100
    if used_pct <= settings.efficiency_excellent_max_used_percent:
        idx = 0
    elif used_pct <= settings.efficiency_good_max_used_percent:
        idx = 1
    elif used_pct <= settings.efficiency_average_max_used_percent:
        idx = 2
    else:
        idx = 3
    repeated = [cur.seq for prev, cur in zip(ps, ps[1:]) if _is_duplicate(prev, cur)[0]]
    wasted_prompts = [p for p in ps if p.warning_kinds & WASTE_WARNINGS or p.seq in repeated]
    wasted = sum(p.charged for p in wasted_prompts)
    waste_pct = wasted / used * 100 if used else 0.0
    downgraded = False
    if n and waste_pct >= settings.efficiency_waste_downgrade_percent and idx < 3:
        idx += 1
        downgraded = True
    before = sum(p.context_before for p in ps)
    after = sum(p.context_after for p in ps)
    saved = max(0, before - after)
    debug_tokens = sum(p.charged for p in ps if p.phase == "debug")
    avg = round(used / n) if n else 0

    if n:
        reason = f"Used {fmt_int(used)} of {fmt_int(ev.budget)} tokens ({fmt(r1(used_pct))} percent) across {plural(n, 'prompt')}, averaging {fmt_int(avg)} tokens each."
    else:
        reason = "No AI requests were made."
    if downgraded:
        reason += f" {fmt(r1(waste_pct))} percent went to repeated or re-sent content, which lowered the rating one level."
    if saved:
        reason += f" Context reduction saved {fmt_int(saved)} tokens."

    return {
        "rating": RATINGS[idx],
        "reason": reason,
        "total_tokens": used,
        "budget": ev.budget,
        "used_percent": r1(used_pct),
        "efficiency_percent": r1(max(0.0, 100 - used_pct)),
        "requests": n,
        "repeated_prompts": len(repeated),
        "wasted_tokens": wasted,
        "waste_percent": r1(waste_pct),
        "avg_tokens_per_prompt": avg,
        "context_tokens_before": before,
        "context_tokens_after": after,
        "context_saved_tokens": saved,
        "context_saved_percent": r1(saved / before * 100) if before else 0.0,
        "debug_tokens": debug_tokens,
        "recommendations": recommendations(ev, repeated, avg, debug_tokens),
    }


def recommendations(ev: Evidence, repeated: list[int], avg: int, debug_tokens: int) -> list[str]:
    ps = ev.prompts
    recs: list[str] = []
    if not ps:
        return ["No AI requests were made. In this assessment, prompting is part of the score, so plan at least one detailed prompt."]

    def tokens_for(kind: str) -> tuple[list[int], int]:
        hits = [p for p in ps if kind in p.warning_kinds]
        return [p.seq for p in hits], sum(p.charged for p in hits)

    seqs, cost = tokens_for("restated_statement")
    if seqs:
        recs.append(f"The problem statement is already in the assistant's context. Re-pasting it in {seq_list(seqs)} cost {fmt_int(cost)} tokens.")
    seqs, cost = tokens_for("pasted_code")
    if seqs:
        recs.append(f"The assistant already sees your latest code. Pasting code in {seq_list(seqs)} cost {fmt_int(cost)} tokens; refer to the line or function instead.")
    if repeated:
        recs.append(f"When an answer misses, say exactly what was wrong instead of resending the request ({seq_list(repeated)}).")
    heavy = [p for p in ps if "high_consumption" in p.warning_kinds]
    if heavy:
        top = max(heavy, key=lambda p: p.charged)
        recs.append(f"Prompt {top.seq} cost {fmt_int(top.charged)} tokens against your average of {fmt_int(avg)}. Ask one focused question per prompt.")
    if ev.tokens_used >= ev.budget:
        recs.append(f"The budget ran out after prompt {ps[-1].seq}. Put the function name, constraints and edge cases in the first prompt so fewer follow-ups are needed.")
    allowance = settings.debug_token_penalty_percent / 100 * ev.budget
    if debug_tokens > allowance:
        recs.append(f"Debugging used {fmt_int(debug_tokens)} tokens. Run the tests first, then share only the failing test name and its expected and actual values.")
    if not recs:
        recs.append(f"Token use was lean: {plural(len(ps), 'prompt')} averaging {fmt_int(avg)} tokens. Keep stating constraints and edge cases up front.")
    return recs[:5]


# Proctoring (reviewers only) ------------------------------------------------------------------------------------


def proctor_summary(events: list[dict]) -> dict:
    by_type = Counter(str(e.get("type")) for e in events)
    by_severity = Counter(str(e.get("severity")) for e in events)
    return {
        "total": len(events),
        "flagged": by_severity.get("medium", 0) + by_severity.get("high", 0),
        "high": by_severity.get("high", 0),
        "by_type": dict(by_type.most_common()),
        "by_severity": dict(by_severity),
    }
