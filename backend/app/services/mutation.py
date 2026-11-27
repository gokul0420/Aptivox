"""Deterministic bug injection.

Python sites are located with the AST and changed with an exact text splice, so formatting and comments
survive. JavaScript sites are found with regular expressions over a copy where strings and comments are
blanked out. Candidates are tried in a fixed order; the first one that still loads but fails at least one
public test is used. The same code always yields the same bug.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass

from app.core.config import settings
from app.core.logging import log
from app.models import BugMutation, Challenge, TestCase
from app.sandbox.providers import SandboxProvider
from app.sandbox.runner import RunOutcome, run_tests

OP_LABELS = {
    "arith_sign_flip": "arithmetic sign flipped",
    "range_off_by_one": "loop range shortened by one",
    "eq_flip": "equality or membership check inverted",
    "comparison_strict": "comparison strictness changed",
    "drop_not_in_return": "negation removed from a return",
    "swap_bool_returns": "boolean return inverted",
    "call_arg_off_by_one": "call argument reduced by one",
    "slice_off_by_one": "slice bound shifted by one",
    "reverse_flag": "sort direction flipped",
    "popitem_last_flip": "eviction end flipped",
    "drop_call_statement": "a required call removed",
    "strict_eq_flip": "strict equality inverted",
    "statement_deletion": "a statement removed",
}

NAMED_OPS = {"call_arg_off_by_one", "drop_call_statement"}

FALLBACK = {"python": ["statement_deletion"], "javascript": ["statement_deletion"]}


@dataclass(frozen=True)
class Edit:
    start: int
    end: int
    text: str


@dataclass
class Mutant:
    operator: str
    code: str
    line: int
    before: str
    after: str

    @property
    def description(self) -> str:
        return f"Line {self.line}: `{self.before.strip()}` became `{self.after.strip()}` ({OP_LABELS.get(self.operator, self.operator)})."


def _apply(code: str, e: Edit, operator: str) -> Mutant:
    new = code[: e.start] + e.text + code[e.end :]
    line = code.count("\n", 0, e.start) + 1
    old_line = code.splitlines()[line - 1] if code.splitlines() else ""
    new_line = new.splitlines()[line - 1] if new.splitlines() else ""
    return Mutant(operator, new, line, old_line, new_line)


# ---------------------------------------------------------------------------------------------- Python


class _Src:
    def __init__(self, code: str):
        self.code = code
        self.lines = code.splitlines(keepends=True)
        self.starts = [0]
        for ln in self.lines:
            self.starts.append(self.starts[-1] + len(ln))

    def off(self, lineno: int, col: int) -> int:
        line = self.lines[lineno - 1] if lineno - 1 < len(self.lines) else ""
        chars = len(line.encode("utf-8")[:col].decode("utf-8", errors="ignore"))
        return self.starts[lineno - 1] + chars

    def start(self, node: ast.AST) -> int:
        return self.off(node.lineno, node.col_offset)  # type: ignore[attr-defined]

    def end(self, node: ast.AST) -> int:
        return self.off(node.end_lineno, node.end_col_offset)  # type: ignore[attr-defined]


def _ordered(tree: ast.AST) -> list[ast.AST]:
    nodes = [n for n in ast.walk(tree) if hasattr(n, "lineno")]
    return sorted(nodes, key=lambda n: (n.lineno, n.col_offset))  # type: ignore[attr-defined]


def _token_between(src: _Src, a: ast.AST, b: ast.AST, pattern: str) -> tuple[int, int] | None:
    lo, hi = src.end(a), src.start(b)
    seg = src.code[lo:hi]
    m = re.search(pattern, seg)
    return (lo + m.start(), lo + m.end()) if m else None


def _callee(call: ast.Call) -> str | None:
    if isinstance(call.func, ast.Name):
        return call.func.id
    if isinstance(call.func, ast.Attribute):
        return call.func.attr
    return None


def _py_sites(code: str, op: str, params: dict) -> Iterator[Edit]:
    tree = ast.parse(code)
    src = _Src(code)
    nodes = _ordered(tree)
    names = set(params.get("names", []))

    if op == "arith_sign_flip":
        for want, repl in ((ast.Sub, "+"), (ast.Add, "-")):
            for n in nodes:
                if isinstance(n, ast.BinOp) and isinstance(n.op, want):
                    tok = _token_between(src, n.left, n.right, r"-" if want is ast.Sub else r"\+")
                    if tok:
                        yield Edit(tok[0], tok[1], repl)
    elif op == "range_off_by_one":
        for n in nodes:
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "range" and n.args:
                yield Edit(src.end(n.args[-1]), src.end(n.args[-1]), " - 1")
    elif op == "eq_flip":
        flips = {ast.Eq: (r"==", "!="), ast.NotEq: (r"!=", "=="), ast.In: (r"\bin\b", "not in"), ast.NotIn: (r"\bnot\s+in\b", "in")}
        for n in nodes:
            if isinstance(n, ast.Compare) and len(n.ops) == 1 and type(n.ops[0]) in flips:
                pat, repl = flips[type(n.ops[0])]
                tok = _token_between(src, n.left, n.comparators[0], pat)
                if tok:
                    yield Edit(tok[0], tok[1], repl)
    elif op == "comparison_strict":
        flips = {ast.Lt: (r"<", "<="), ast.LtE: (r"<=", "<"), ast.Gt: (r">", ">="), ast.GtE: (r">=", ">")}
        for n in nodes:
            if isinstance(n, ast.Compare) and len(n.ops) == 1 and type(n.ops[0]) in flips:
                pat, repl = flips[type(n.ops[0])]
                tok = _token_between(src, n.left, n.comparators[0], pat)
                if tok:
                    yield Edit(tok[0], tok[1], repl)
    elif op == "drop_not_in_return":
        for n in nodes:
            if isinstance(n, ast.Return) and isinstance(n.value, ast.UnaryOp) and isinstance(n.value.op, ast.Not):
                yield Edit(src.start(n.value), src.start(n.value.operand), "")
    elif op == "swap_bool_returns":
        for n in nodes:
            if isinstance(n, ast.Return) and isinstance(n.value, ast.Constant) and isinstance(n.value.value, bool):
                yield Edit(src.start(n.value), src.end(n.value), "False" if n.value.value else "True")
    elif op == "call_arg_off_by_one":
        for n in nodes:
            if isinstance(n, ast.Call) and _callee(n) in names and n.args:
                yield Edit(src.end(n.args[0]), src.end(n.args[0]), " - 1")
    elif op == "slice_off_by_one":
        for n in nodes:
            if isinstance(n, ast.Subscript) and isinstance(n.slice, ast.Slice):
                if n.slice.upper is not None:
                    yield Edit(src.end(n.slice.upper), src.end(n.slice.upper), " - 1")
                elif n.slice.lower is not None:
                    yield Edit(src.end(n.slice.lower), src.end(n.slice.lower), " + 1")
    elif op == "reverse_flag":
        for n in nodes:
            if isinstance(n, ast.Call):
                for kw in n.keywords:
                    if kw.arg == "reverse" and isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, bool):
                        yield Edit(src.start(kw.value), src.end(kw.value), "False" if kw.value.value else "True")
    elif op == "popitem_last_flip":
        for n in nodes:
            if isinstance(n, ast.Call) and _callee(n) == "popitem":
                kws = [kw for kw in n.keywords if kw.arg == "last" and isinstance(kw.value, ast.Constant)]
                if kws:
                    v = kws[0].value
                    yield Edit(src.start(v), src.end(v), "True" if v.value is False else "False")  # type: ignore[attr-defined]
                elif not n.args:
                    yield Edit(src.end(n) - 1, src.end(n) - 1, "last=False")
    elif op in ("drop_call_statement", "statement_deletion"):
        for n in nodes:
            if not isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.For, ast.While, ast.If, ast.With)):
                continue
            body = n.body
            for st in body:
                if op == "drop_call_statement":
                    ok = isinstance(st, ast.Expr) and isinstance(st.value, ast.Call) and _callee(st.value) in names
                else:
                    ok = isinstance(st, (ast.Assign, ast.AugAssign, ast.AnnAssign, ast.Expr)) and len(body) > 1 and not (
                        isinstance(st, ast.Expr) and isinstance(st.value, ast.Constant)
                    )
                if ok:
                    yield Edit(src.start(st), src.end(st), "pass")


# ------------------------------------------------------------------------------------------ JavaScript

_JS_TOKENS = re.compile(r"//[^\n]*|/\*.*?\*/|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\"", re.S)


def _blank(m: re.Match) -> str:
    s = m.group(0)
    if s[0] in "'\"`":
        return s[0] + re.sub(r"[^\n]", " ", s[1:-1]) + s[-1]
    return re.sub(r"[^\n]", " ", s)


def _mask(code: str) -> str:
    """Blanks out strings and comments, keeping offsets and line breaks, so patterns only match real code."""
    return _JS_TOKENS.sub(_blank, code)


def _js_sites(code: str, op: str, params: dict) -> Iterator[Edit]:
    masked = _mask(code)
    if op == "arith_sign_flip":
        for m in re.finditer(r"(?<=[\w\]\)])(\s*)-(?![-=])(?=\s*[\w(\[])", masked):
            yield Edit(m.start() + len(m.group(1)), m.end(), "+")
    elif op == "comparison_strict":
        for m in re.finditer(r"(?<![<>=!])(<=|>=)|(?<![<>=!\-])([<>])(?![<>=])", masked):
            tok = m.group(0)
            repl = {"<=": "<", ">=": ">", "<": "<=", ">": ">="}[tok]
            yield Edit(m.start(), m.end(), repl)
    elif op == "strict_eq_flip":
        for m in re.finditer(r"===|!==", masked):
            yield Edit(m.start(), m.end(), "!==" if m.group(0) == "===" else "===")
    elif op == "swap_bool_returns":
        for m in re.finditer(r"\breturn\s+(true|false)\b", masked):
            yield Edit(m.start(1), m.end(1), "false" if m.group(1) == "true" else "true")
    elif op == "slice_off_by_one":
        for m in re.finditer(r"\.slice\(\s*[^,()]+?\s*,\s*([^()]+?)\s*\)", masked):
            yield Edit(m.end(1), m.end(1), " - 1")
    elif op in ("statement_deletion", "drop_call_statement"):
        names = params.get("names", [])
        offset = 0
        for line in masked.splitlines(keepends=True):
            body = line.strip()
            skip = re.match(r"(return|const|let|var|function|class|if|for|while|else|switch|case|\}|\{)", body)
            if body.endswith(";") and not skip and (op == "statement_deletion" or any(n in body for n in names)):
                lead = len(line) - len(line.lstrip())
                yield Edit(offset + lead, offset + lead + len(body), ";")
            offset += len(line)


# ------------------------------------------------------------------------------------------- Engine


def candidates(code: str, language: str, operators: list[dict]) -> Iterator[Mutant]:
    finder: Callable[[str, str, dict], Iterator[Edit]] = _py_sites if language == "python" else _js_sites
    seen: set[str] = set()
    for spec in operators:
        op = spec.get("op", "")
        try:
            sites = list(finder(code, op, spec.get("params", {})))
        except SyntaxError:
            return
        for e in sites:
            m = _apply(code, e, op)
            if m.code == code or m.code in seen:
                continue
            if language == "python":
                try:
                    ast.parse(m.code)
                except SyntaxError:
                    continue
            seen.add(m.code)
            yield m


@dataclass
class Injection:
    mutation: BugMutation | None
    mutant: Mutant
    outcome: RunOutcome


def _loads(outcome: RunOutcome) -> bool:
    return not all(r["status"] == "error" and str(r.get("error") or "").startswith(("Code failed to load", "Define")) for r in outcome.results)


async def inject(challenge: Challenge, language: str, code: str, public_tests: list[TestCase], executor: SandboxProvider | None = None) -> Injection | None:
    """Returns the first mutant that still loads but fails at least one public test."""
    planned: list[tuple[BugMutation | None, list[dict]]] = [
        (m, m.operators) for m in sorted(challenge.mutations, key=lambda m: m.ordinal) if m.language == language
    ]
    planned.append((None, [{"op": op} for op in FALLBACK.get(language, [])]))

    for mutation, ops in planned:
        attempts = 0
        for mutant in candidates(code, language, ops):
            if attempts >= settings.mutation_max_attempts:
                break
            attempts += 1
            try:
                outcome = await run_tests(code=mutant.code, language=language, challenge=challenge, tests=public_tests, executor=executor)
            except Exception:  # noqa: BLE001
                log.exception("mutation check failed to run")
                return None
            if outcome.passed < outcome.total and _loads(outcome):
                return Injection(mutation, mutant, outcome)
    return None
