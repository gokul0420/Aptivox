// Test harness executed inside the sandbox. Reads a JSON payload from stdin (or a PAYLOAD global),
// runs the candidate code in a fresh vm context with per-test timeouts, and prints one result line.
"use strict";
const vm = require("vm");
const MARK = "__HARNESS_RESULT__";

function key(x) {
  return JSON.stringify(x);
}

function eq(a, e) {
  if (typeof e === "number" && typeof a === "number") return Math.abs(a - e) <= 1e-6;
  if (Array.isArray(e) && Array.isArray(a)) return a.length === e.length && a.every((x, i) => eq(x, e[i]));
  if (e && typeof e === "object" && a && typeof a === "object") {
    const ka = Object.keys(a).sort();
    const ke = Object.keys(e).sort();
    return key(ka) === key(ke) && ke.every((k) => eq(a[k], e[k]));
  }
  return a === e;
}

function compare(actual, expected, comparator) {
  if (comparator === "sorted" || comparator === "unordered") {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    const sa = [...actual].sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
    const se = [...expected].sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
    return eq(sa, se);
  }
  if (comparator === "set") {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    const a = new Set(actual.map(key));
    const e = new Set(expected.map(key));
    return a.size === e.size && [...e].every((x) => a.has(x));
  }
  return eq(actual, expected);
}

function safe(value, limit = 4000) {
  const text = JSON.stringify(value === undefined ? null : value);
  if (text && text.length > limit) return text.slice(0, limit) + "...";
  return value === undefined ? null : value;
}

function describe(err) {
  const msg = err && err.name ? `${err.name}: ${err.message}` : String(err);
  const m = err && err.stack ? /solution\.js:(\d+)/.exec(err.stack) : null;
  return m ? `${msg} (line ${m[1]})` : msg;
}

function variants(name) {
  const snake = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const camel = name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  return [...new Set([name, camel, snake])];
}

function main(payload) {
  const { code, entry, tests } = payload;
  const mode = payload.mode || "function";
  const comparator = payload.comparator || "exact";
  const per = Math.max(100, payload.per_test_timeout_ms || 2000);
  const maxOut = payload.max_stdout || 2000;
  let logs = [];
  const fmt = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  const sandboxConsole = {
    log: (...a) => logs.push(a.map(fmt).join(" ")),
    info: (...a) => logs.push(a.map(fmt).join(" ")),
    warn: (...a) => logs.push(a.map(fmt).join(" ")),
    error: (...a) => logs.push(a.map(fmt).join(" ")),
  };
  const module = { exports: {} };
  const ctx = vm.createContext({ console: sandboxConsole, module, exports: module.exports });

  const names = variants(entry).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
  const lookup = names.map((n) => `(typeof ${n} !== "undefined" ? ${n} : undefined)`).join(" ?? ");
  const exportsLookup = names.map((n) => `(module.exports && module.exports[${JSON.stringify(n)}])`).join(" ?? ");
  let loadError = null;
  try {
    vm.runInContext(`${code}\n;globalThis.__entry = ${lookup} ?? ${exportsLookup} ?? (typeof module.exports === "function" ? module.exports : undefined);`, ctx, {
      filename: "solution.js",
      timeout: per * 2,
    });
    if (typeof ctx.__entry !== "function") loadError = `Define \`${entry}\` so the tests can call it.`;
  } catch (err) {
    loadError = "Code failed to load: " + describe(err);
  }
  const loadLogs = logs.join("\n");

  const results = [];
  for (const t of tests) {
    if (loadError) {
      results.push({ id: t.id, status: "error", actual: null, error: loadError, stdout: loadLogs.slice(0, maxOut), duration_ms: 0 });
      continue;
    }
    logs = [];
    let status = "pass";
    let actual = null;
    let error = null;
    const start = process.hrtime.bigint();
    try {
      ctx.__args = JSON.stringify(t.args);
      const script =
        mode === "function"
          ? `(() => { const r = __entry(...JSON.parse(__args)); return JSON.stringify(r === undefined ? null : r); })()`
          : `(() => { const [ops, params] = JSON.parse(__args); const obj = new __entry(...params[0]); const out = [null];
               for (let i = 1; i < ops.length; i++) { const r = obj[ops[i]](...params[i]); out.push(r === undefined ? null : r); }
               return JSON.stringify(out); })()`;
      const raw = vm.runInContext(script, ctx, { timeout: per, filename: "harness-call.js" });
      actual = JSON.parse(raw);
      status = compare(actual, t.expected, comparator) ? "pass" : "fail";
    } catch (err) {
      if (err && err.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
        status = "timeout";
        error = `Exceeded the ${per} ms time limit`;
      } else {
        status = "error";
        error = describe(err);
      }
    }
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    results.push({ id: t.id, status, actual: safe(actual), error, stdout: logs.join("\n").slice(0, maxOut), duration_ms: Math.round(ms * 100) / 100 });
  }
  process.stdout.write("\n" + MARK + JSON.stringify({ results }) + "\n");
}

const payload = typeof PAYLOAD !== "undefined" ? PAYLOAD : JSON.parse(require("fs").readFileSync(0, "utf8"));
main(payload);
