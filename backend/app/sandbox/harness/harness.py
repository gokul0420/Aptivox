# Test harness executed inside the sandbox. Reads a JSON payload from stdin (or a PAYLOAD global),
# runs the candidate code against each test, and prints one result line prefixed with the marker.
import contextlib
import copy
import io
import json
import re
import signal
import sys
import time
import traceback

MARK = "__HARNESS_RESULT__"


class _Timeout(Exception):
    pass


def _on_alarm(signum, frame):
    raise _Timeout()


def _arm(seconds):
    if hasattr(signal, "setitimer"):
        signal.signal(signal.SIGALRM, _on_alarm)
        signal.setitimer(signal.ITIMER_REAL, seconds)


def _disarm():
    if hasattr(signal, "setitimer"):
        signal.setitimer(signal.ITIMER_REAL, 0)


def _norm(v):
    if isinstance(v, (list, tuple)):
        return [_norm(x) for x in v]
    if isinstance(v, (set, frozenset)):
        return sorted((_norm(x) for x in v), key=_key)
    if isinstance(v, dict):
        return {str(k): _norm(x) for k, x in v.items()}
    return v


def _key(x):
    return json.dumps(x, sort_keys=True, default=repr)


def _eq(a, e):
    if isinstance(e, bool) or isinstance(a, bool):
        return isinstance(a, bool) and isinstance(e, bool) and a == e
    if isinstance(e, float) or isinstance(a, float):
        try:
            return abs(float(a) - float(e)) <= 1e-6
        except (TypeError, ValueError):
            return False
    if isinstance(e, list) and isinstance(a, list):
        return len(a) == len(e) and all(_eq(x, y) for x, y in zip(a, e))
    if isinstance(e, dict) and isinstance(a, dict):
        return a.keys() == e.keys() and all(_eq(a[k], e[k]) for k in e)
    return a == e


def _compare(actual, expected, comparator):
    a, e = _norm(actual), _norm(expected)
    if comparator in ("sorted", "unordered"):
        if not isinstance(a, list) or not isinstance(e, list):
            return False
        return _eq(sorted(a, key=_key), sorted(e, key=_key))
    if comparator == "set":
        return isinstance(a, list) and isinstance(e, list) and {_key(x) for x in a} == {_key(x) for x in e}
    return _eq(a, e)


def _safe(value, limit=4000):
    try:
        text = json.dumps(_norm(value))
    except (TypeError, ValueError):
        return repr(value)[:limit]
    if len(text) > limit:
        return text[:limit] + "..."
    return json.loads(text)


def _describe(exc):
    line = None
    for frame in traceback.extract_tb(exc.__traceback__):
        if frame.filename == "solution.py":
            line = frame.lineno
    msg = "".join(traceback.format_exception_only(type(exc), exc)).strip()
    return f"{msg} (line {line})" if line else msg


def _variants(name):
    snake = re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()
    parts = name.split("_")
    camel = parts[0] + "".join(p[:1].upper() + p[1:] for p in parts[1:])
    return [name, snake, camel]


def _resolve(ns, mode, entry):
    for name in _variants(entry):
        obj = ns.get(name)
        if obj is not None and callable(obj):
            return obj
    if mode == "function":
        sol = ns.get("Solution")
        if sol is not None:
            inst = sol()
            for name in _variants(entry):
                if hasattr(inst, name):
                    return getattr(inst, name)
    return None


def _run_class(cls, args):
    ops, params = args
    obj = cls(*params[0])
    out = [None]
    for op, a in zip(ops[1:], params[1:]):
        out.append(getattr(obj, op)(*a))
    return out


def main():
    payload = globals().get("PAYLOAD") or json.loads(sys.stdin.read())
    code = payload["code"]
    mode = payload.get("mode", "function")
    entry = payload["entry"]
    comparator = payload.get("comparator", "exact")
    tests = payload["tests"]
    per = max(0.1, payload.get("per_test_timeout_ms", 2000) / 1000)
    max_out = payload.get("max_stdout", 2000)
    sys.setrecursionlimit(10000)

    results = []
    ns = {"__name__": "solution"}
    load_out = io.StringIO()
    load_error = None
    try:
        with contextlib.redirect_stdout(load_out):
            _arm(per * 2)
            exec(compile(code, "solution.py", "exec"), ns)
            _disarm()
    except _Timeout:
        load_error = "Code took too long to load"
    except BaseException as exc:  # noqa: BLE001
        load_error = "Code failed to load: " + _describe(exc)
    finally:
        _disarm()

    target = None if load_error else _resolve(ns, mode, entry)
    if not load_error and target is None:
        load_error = f"Define `{entry}` so the tests can call it."

    for t in tests:
        if load_error:
            results.append({"id": t["id"], "status": "error", "actual": None, "error": load_error, "stdout": load_out.getvalue()[:max_out], "duration_ms": 0})
            continue
        out = io.StringIO()
        status, actual, error = "pass", None, None
        start = time.perf_counter()
        try:
            args = copy.deepcopy(t["args"])
            with contextlib.redirect_stdout(out):
                _arm(per)
                actual = target(*args) if mode == "function" else _run_class(target, args)
                _disarm()
            status = "pass" if _compare(actual, t["expected"], comparator) else "fail"
        except _Timeout:
            status, error = "timeout", f"Exceeded the {int(per * 1000)} ms time limit"
        except RecursionError:
            status, error = "error", "RecursionError: maximum recursion depth exceeded"
        except MemoryError:
            status, error = "error", "MemoryError: the memory limit was exceeded"
        except BaseException as exc:  # noqa: BLE001
            status, error = "error", _describe(exc)
        finally:
            _disarm()
        results.append(
            {
                "id": t["id"],
                "status": status,
                "actual": _safe(actual),
                "error": error,
                "stdout": out.getvalue()[:max_out],
                "duration_ms": round((time.perf_counter() - start) * 1000, 2),
            }
        )

    sys.stdout.write("\n" + MARK + json.dumps({"results": results}) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
