export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
  /** Line number in the older revision. */
  a: number | null;
  /** Line number in the newer revision. */
  b: number | null;
}

// Above this many cell comparisons the LCS table gets slow, so the diff falls back to a full replace.
const MAX_CELLS = 400_000;

function lines(src: string): string[] {
  const out = src.replace(/\r\n/g, "\n").split("\n");
  if (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/** Line diff based on the longest common subsequence. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = lines(before);
  const b = lines(after);
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) {
    return [
      ...a.map((text, i) => ({ kind: "del" as const, text, a: i + 1, b: null })),
      ...b.map((text, j) => ({ kind: "add" as const, text, a: null, b: j + 1 })),
    ];
  }
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i], a: i + 1, b: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i], a: i + 1, b: null });
      i++;
    } else {
      out.push({ kind: "add", text: b[j], a: null, b: j + 1 });
      j++;
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i], a: ++i, b: null });
  while (j < m) out.push({ kind: "add", text: b[j], a: null, b: ++j });
  return out;
}

export function diffStats(d: DiffLine[]): { added: number; removed: number } {
  return { added: d.filter((l) => l.kind === "add").length, removed: d.filter((l) => l.kind === "del").length };
}
