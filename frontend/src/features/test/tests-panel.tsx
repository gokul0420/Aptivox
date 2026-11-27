"use client";

import { CaretRight, EyeSlash } from "@phosphor-icons/react";
import { Fragment, useState } from "react";
import { BottomSheet } from "@/components/ui/sheet";
import { Status, type Tone } from "@/components/ui/status";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/cn";
import { fmtInt } from "@/lib/format";
import { withViewTransition } from "@/lib/view-transition";
import type { PublicTest, TestResult, TestStatus } from "@/types/api";
import { useRoom } from "./store";

const STATUS: Record<TestStatus, { tone: Tone; label: string }> = {
  pass: { tone: "pass", label: "Passed" },
  fail: { tone: "fail", label: "Failed" },
  error: { tone: "fail", label: "Error" },
  timeout: { tone: "warn", label: "Timed out" },
};

const DETAIL_COLUMNS = new Set(["Input", "Expected", "Actual"]);

function DetailSheet({ open, test, result, onClose }: { open: boolean; test: PublicTest | undefined; result: TestResult | undefined; onClose: () => void }) {
  const st = result ? STATUS[result.status] : null;
  const rows: [string, string | null | undefined, string?][] = [
    ["Input", test?.input],
    ["Expected", test?.expected],
    ["Actual", result ? result.actual ?? "" : null, result && result.status !== "pass" ? "text-fail" : undefined],
  ];
  return (
    <BottomSheet open={open && !!test} onOpenChange={(o) => !o && onClose()} title={test?.name ?? "Test"} description={st ? `${st.label} in ${fmtInt(result!.duration_ms)} ms` : "Not run yet"} id="test-detail">
      <dl className="flex flex-col gap-3">
        {rows
          .filter(([, v]) => v !== null && v !== undefined)
          .map(([label, value, tone]) => (
            <div key={label} className="flex flex-col gap-1">
              <dt className="text-sm text-fg-muted">{label}</dt>
              <dd className={cn("whitespace-pre-wrap break-all font-mono text-sm text-fg", tone)}>{value || "None"}</dd>
            </div>
          ))}
        {result?.error ? (
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-fg-muted">Error</dt>
            <dd className="whitespace-pre-wrap font-mono text-sm text-fail">{result.error}</dd>
          </div>
        ) : null}
        {result?.stdout ? (
          <div className="flex flex-col gap-1">
            <dt className="text-sm text-fg-muted">Printed output</dt>
            <dd className="whitespace-pre-wrap font-mono text-sm text-fg">{result.stdout}</dd>
          </div>
        ) : null}
      </dl>
    </BottomSheet>
  );
}

export function TestsPanel() {
  const run = useRoom((s) => s.lastRun);
  const s = useRoom((st) => st.s);
  const running = useRoom((st) => st.running);
  const phase = useRoom((st) => st.phase);
  const wide = useMediaQuery("(min-width: 768px)");
  const [open, setOpen] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ id: string; open: boolean } | null>(null);
  const publicTests = s?.challenge.public_tests ?? [];
  const byId = new Map((run?.results ?? []).map((r) => [r.id, r]));
  const toggle = (id: string) => withViewTransition(() => setOpen((cur) => (cur === id ? null : id)));

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-1">
      <div className="flex h-tap shrink-0 items-center gap-3 border-b border-line px-4">
        <h2 className="text-base font-medium text-fg">Public tests</h2>
        {run ? (
          <span className={cn("num text-sm", run.passed === run.total ? "text-pass" : "text-fg-muted")} aria-live="polite">
            {run.passed} of {run.total} passed
          </span>
        ) : (
          <span className="text-sm text-fg-muted">Not run yet</span>
        )}
        {phase === "debug" ? <span className="text-sm text-fail">Debug stage: fix the injected bug</span> : null}
        <span className="ml-auto inline-flex items-center gap-1 text-sm text-fg-muted">
          <EyeSlash size={14} />
          {s?.challenge.hidden_test_count ?? 0} hidden tests run when you submit
        </span>
      </div>
      <div className={cn("scroll-area flex-1", running && "opacity-60")} aria-busy={running}>
        <table className="w-full border-collapse text-left text-base" aria-label="Public test results">
          <thead>
            <tr>
              <th scope="col" className="sticky top-0 z-10 h-row w-8 border-b border-line bg-surface-2 px-3">
                <span className="sr-only">Details</span>
              </th>
              {["Status", "Test", "Input", "Expected", "Actual", "Time"].map((h) => (
                <th
                  key={h}
                  scope="col"
                  className={cn(
                    "sticky top-0 z-10 h-row border-b border-line bg-surface-2 px-3 text-sm font-medium text-fg-muted",
                    h === "Time" && "text-right",
                    DETAIL_COLUMNS.has(h) && "hidden md:table-cell",
                  )}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {publicTests.map((t) => {
              const r = byId.get(t.id);
              const st = r ? STATUS[r.status] : null;
              const expanded = wide && open === t.id;
              const hasDetail = !wide || Boolean(r && (r.error || r.stdout));
              return (
                <Fragment key={t.id}>
                  <tr className="transition-tone hover:bg-surface-2">
                    <td className="h-row border-b border-line px-3">
                      {hasDetail ? (
                        <button
                          type="button"
                          aria-expanded={wide ? expanded : undefined}
                          aria-haspopup={wide ? undefined : "dialog"}
                          aria-label={`${expanded ? "Hide" : "Show"} details for ${t.name}`}
                          onClick={() => (wide ? toggle(t.id) : setSheet({ id: t.id, open: true }))}
                          className="tap inline-flex h-6 w-6 items-center justify-center rounded-control text-fg-muted transition-tone hover:bg-surface-4 hover:text-fg hover:shadow-inset-hi"
                        >
                          <CaretRight size={12} className={cn("transition-transform", expanded && "rotate-90")} />
                        </button>
                      ) : null}
                    </td>
                    <td className="h-row whitespace-nowrap border-b border-line px-3">
                      {st ? <Status tone={st.tone}>{st.label}</Status> : <Status>Not run</Status>}
                    </td>
                    <td className="h-row border-b border-line px-3 text-fg">{t.name}</td>
                    <td className="hidden h-row max-w-0 truncate border-b border-line px-3 font-mono text-sm text-fg-muted md:table-cell" title={t.input}>
                      {t.input}
                    </td>
                    <td className="hidden h-row max-w-0 truncate border-b border-line px-3 font-mono text-sm text-fg md:table-cell" title={t.expected}>
                      {t.expected}
                    </td>
                    <td
                      className={cn(
                        "hidden h-row max-w-0 truncate border-b border-line px-3 font-mono text-sm md:table-cell",
                        r?.status === "pass" ? "text-fg" : "text-fail",
                      )}
                      title={r?.actual ?? r?.error ?? ""}
                    >
                      {r ? r.actual ?? r.error ?? "" : ""}
                    </td>
                    <td className="h-row whitespace-nowrap border-b border-line px-3 text-right text-sm text-fg-muted num">
                      {r ? `${fmtInt(r.duration_ms)} ms` : ""}
                    </td>
                  </tr>
                  {expanded && r ? (
                    <tr>
                      <td colSpan={7} className="border-b border-line bg-surface-2 px-4 py-3">
                        {r.error ? <pre className="whitespace-pre-wrap font-mono text-sm text-fail">{r.error}</pre> : null}
                        {r.stdout ? (
                          <div className="mt-2 flex flex-col gap-1">
                            <span className="text-sm text-fg-muted">Printed output</span>
                            <pre className="scroll-area max-h-menu whitespace-pre-wrap font-mono text-sm text-fg">{r.stdout}</pre>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {!wide ? (
        <DetailSheet
          open={!!sheet?.open}
          test={publicTests.find((t) => t.id === sheet?.id)}
          result={sheet ? byId.get(sheet.id) : undefined}
          onClose={() => setSheet((cur) => (cur ? { ...cur, open: false } : cur))}
        />
      ) : null}
    </div>
  );
}
