"use client";

import { useMemo, useState } from "react";
import { Status } from "@/components/ui/status";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { fmtClock } from "@/lib/format";
import type { MutationSite, RevisionWithDiff } from "@/types/api";
import { diffStats, lineDiff } from "./line-diff";

const SOURCE: Record<RevisionWithDiff["source"], string> = {
  starter: "Starter code",
  ai: "From the assistant",
  manual: "Edited by the candidate",
  bug: "Injected bug",
  submit: "Submitted",
};

const selectClass =
  "h-control rounded-control border border-line bg-surface-1 px-2 text-base text-fg transition-tone hover:border-line-strong focus:border-accent focus:outline-none";

function offset(iso: string, start: string | null): string {
  if (!start) return "";
  return fmtClock((new Date(iso).getTime() - new Date(start).getTime()) / 1000);
}

/** Revision history with a line diff against any earlier revision, or the full code. */
export function RevisionViewer({
  revisions,
  startedAt,
  site,
  preBugId,
  finalId,
}: {
  revisions: RevisionWithDiff[];
  startedAt: string | null;
  site: MutationSite | null;
  preBugId: string | null;
  finalId: string | null;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(finalId ?? revisions[revisions.length - 1]?.id ?? null);
  const [baseId, setBaseId] = useState<string | "prev">("prev");
  const [mode, setMode] = useState<"diff" | "full">("diff");

  const index = revisions.findIndex((r) => r.id === selectedId);
  const current = index >= 0 ? revisions[index] : null;
  const base = baseId === "prev" ? (index > 0 ? revisions[index - 1] : null) : revisions.find((r) => r.id === baseId) ?? null;
  const diff = useMemo(() => (current ? lineDiff(base?.code ?? "", current.code) : []), [base, current]);
  const stats = diffStats(diff);

  if (!revisions.length) {
    return (
      <Tile>
        <TileHeader title="Code revisions" as="h2" />
        <Empty title="No code was recorded" />
      </Tile>
    );
  }

  return (
    <Tile aria-labelledby="rev-title">
      <TileHeader title={<span id="rev-title">Code revisions</span>} as="h2" meta={`${revisions.length} revisions`} />
      {site && !site.skipped && site.description ? (
        <div className="flex flex-col gap-1 border-b border-line px-4 py-3">
          <span className="text-sm text-fg-muted">
            Injected bug on line {site.line}, revision {site.revision_seq}
            {site.failing_tests?.length ? `, failing ${site.failing_tests.join(", ")}` : ""}
          </span>
          <span className="font-mono text-sm text-fg">{site.description}</span>
          {site.before && site.after ? (
            <span className="font-mono text-sm">
              <span className="text-fail">- {site.before.trim()}</span>
              <br />
              <span className="text-pass">+ {site.after.trim()}</span>
            </span>
          ) : null}
        </div>
      ) : site?.skipped ? (
        <p className="border-b border-line px-4 py-3 text-sm text-fg-muted">Bug injection was skipped: {site.reason}</p>
      ) : null}
      <div className="grid min-h-0 lg:grid-cols-4">
        <ol className="flex max-h-menu flex-col overflow-auto border-b border-line py-1 lg:max-h-none lg:border-b-0 lg:border-r" aria-label="Revisions">
          {revisions.map((r) => {
            const on = r.id === selectedId;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-current={on ? "true" : undefined}
                  onClick={() => setSelectedId(r.id)}
                  className={cn(
                    "tap flex w-full flex-col items-start gap-1 px-4 py-2 text-left transition-tone",
                    on ? "bg-surface-4 shadow-inset-hi" : "hover:bg-surface-3 hover:shadow-inset-hi",
                  )}
                >
                  <span className="flex w-full items-center gap-2 text-base text-fg">
                    Revision {r.seq}
                    <span className="num ml-auto text-sm text-fg-muted">{offset(r.created_at, startedAt)}</span>
                  </span>
                  <span className="flex flex-wrap gap-2 text-sm text-fg-muted">
                    {SOURCE[r.source]}
                    {r.source === "bug" ? <Status tone="fail">Bug</Status> : null}
                    {r.id === preBugId ? <Status tone="pass">Before bug</Status> : null}
                    {r.id === finalId ? <Status tone="accent">Final</Status> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="flex min-w-0 flex-col lg:col-span-3">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
            <div className="flex gap-1" role="radiogroup" aria-label="View">
              {(["diff", "full"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                  className={cn(
                    "tap h-control rounded-control px-2 text-sm transition-tone",
                    mode === m ? "bg-surface-5 text-fg shadow-inset-hi" : "text-fg-muted hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi",
                  )}
                >
                  {m === "diff" ? "Changes" : "Full code"}
                </button>
              ))}
            </div>
            {mode === "diff" ? (
              <label className="flex items-center gap-2 text-sm text-fg-muted">
                Compared with
                <select className={selectClass} value={baseId} onChange={(e) => setBaseId(e.target.value)}>
                  <option value="prev">Previous revision</option>
                  {revisions
                    .filter((r) => r.id !== selectedId)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        Revision {r.seq}, {SOURCE[r.source].toLowerCase()}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
            {mode === "diff" ? (
              <span className="num ml-auto text-sm">
                <span className="text-pass">+{stats.added}</span> <span className="text-fail">-{stats.removed}</span>
              </span>
            ) : null}
          </div>
          {current ? (
            <pre className="scroll-area max-h-sheet min-h-0 overflow-auto py-2 font-mono text-sm leading-6" aria-label={`Revision ${current.seq} ${mode === "diff" ? "changes" : "code"}`}>
              {mode === "full"
                ? current.code.split("\n").map((text, i) => (
                    <div key={i} className="flex px-4">
                      <span className="num w-8 shrink-0 select-none pr-3 text-right text-fg-faint">{i + 1}</span>
                      <span className="whitespace-pre text-fg">{text || " "}</span>
                    </div>
                  ))
                : diff.map((l, i) => (
                    <div key={i} className={cn("flex px-4", l.kind === "add" && "bg-pass-soft", l.kind === "del" && "bg-fail-soft")}>
                      <span className="num w-8 shrink-0 select-none pr-1 text-right text-fg-faint">{l.a ?? ""}</span>
                      <span className="num w-8 shrink-0 select-none pr-3 text-right text-fg-faint">{l.b ?? ""}</span>
                      <span aria-hidden className={cn("w-4 shrink-0 select-none", l.kind === "add" ? "text-pass" : l.kind === "del" ? "text-fail" : "text-fg-faint")}>
                        {l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}
                      </span>
                      <span className="sr-only">{l.kind === "add" ? "Added: " : l.kind === "del" ? "Removed: " : ""}</span>
                      <span className="whitespace-pre text-fg">{l.text || " "}</span>
                    </div>
                  ))}
            </pre>
          ) : null}
        </div>
      </div>
    </Tile>
  );
}
