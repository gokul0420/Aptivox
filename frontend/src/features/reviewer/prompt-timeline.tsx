"use client";

import { CaretDown, Warning } from "@phosphor-icons/react";
import { useId, useState } from "react";
import { Sparkline } from "@/components/ui/sparkline";
import { Status } from "@/components/ui/status";
import { Empty, Stat, Tile, TileHeader } from "@/components/ui/tile";
import { Markdown } from "@/features/test/markdown";
import { cn } from "@/lib/cn";
import { fmtClock, fmtCost, fmtInt, fmtPercent } from "@/lib/format";
import type { PromptRecord } from "@/types/api";

function offset(iso: string, start: string | null): string {
  if (!start) return "";
  return fmtClock((new Date(iso).getTime() - new Date(start).getTime()) / 1000);
}

function PromptItem({ p, max, startedAt }: { p: PromptRecord; max: number; startedAt: string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const pct = max ? (p.charged_tokens / max) * 100 : 0;
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen((v) => !v)}
        className="tap flex w-full flex-col gap-2 px-4 py-3 text-left transition-tone hover:bg-surface-3 hover:shadow-inset-hi"
      >
        <span className="flex w-full flex-wrap items-center gap-3">
          <span className="text-base font-medium text-fg">Prompt {p.seq}</span>
          <Status tone={p.phase === "debug" ? "warn" : "neutral"}>{p.phase === "debug" ? "Debug stage" : "Coding stage"}</Status>
          <span className="num text-sm text-fg-muted">{offset(p.created_at, startedAt)}</span>
          {p.warnings.length ? (
            <span className="inline-flex items-center gap-1 text-sm text-warn">
              <Warning size={14} aria-hidden />
              {p.warnings.length} {p.warnings.length === 1 ? "warning" : "warnings"}
            </span>
          ) : null}
          <span className="num ml-auto text-base text-fg">{fmtInt(p.charged_tokens)} tokens</span>
          <CaretDown size={12} aria-hidden className={cn("text-fg-muted transition-transform duration-tone", open && "rotate-180")} />
        </span>
        <span className="line-clamp-2 text-base text-fg-muted">{p.user_text}</span>
        <span className="h-bar w-full bg-surface-4" aria-hidden>
          <span className={cn("block h-full", p.warnings.some((w) => w.kind === "high_consumption") ? "bg-fail" : "bg-accent")} style={{ width: `${pct}%` }} />
        </span>
      </button>
      <div id={`${id}-body`} className={cn("flex-col gap-4 px-4 pb-4", open ? "flex" : "hidden")}>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-6">
          <Stat label="Prompt tokens" value={fmtInt(p.prompt_tokens)} sub={p.cached_tokens ? `${fmtInt(p.cached_tokens)} cached` : undefined} />
          <Stat label="Completion" value={fmtInt(p.completion_tokens)} />
          <Stat label="Charged" value={fmtInt(p.charged_tokens)} sub={fmtCost(p.est_cost)} />
          <Stat
            label="Context"
            value={fmtInt(p.context_tokens_after)}
            sub={p.context_tokens_before > p.context_tokens_after ? `reduced from ${fmtInt(p.context_tokens_before)}` : p.summarized ? "summarized" : undefined}
          />
          <Stat label="Similarity to previous" value={p.similarity_to_prev === null ? "First prompt" : fmtPercent(p.similarity_to_prev * 100)} />
          <Stat label="Public tests after" value={p.pass_rate_after === null ? "Not run" : fmtPercent(p.pass_rate_after * 100)} />
        </div>
        {p.warnings.length ? (
          <ul className="flex flex-col gap-1">
            {p.warnings.map((w, i) => (
              <li key={i} className="flex gap-2 text-base text-warn">
                <Warning size={14} aria-hidden className="mt-1 shrink-0" />
                {w.message}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium text-fg-muted">Candidate prompt</h4>
          <p className="whitespace-pre-wrap rounded-control border border-line bg-surface-1 px-3 py-2 text-base text-fg">{p.user_text}</p>
        </div>
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium text-fg-muted">Assistant answer</h4>
          <div className="rounded-control border border-line bg-surface-1 px-3 py-2">
            <Markdown source={p.assistant_text || "No answer was recorded."} />
          </div>
        </div>
      </div>
    </li>
  );
}

export function PromptTimeline({ prompts, startedAt, budget }: { prompts: PromptRecord[]; startedAt: string | null; budget: number }) {
  const max = Math.max(0, ...prompts.map((p) => p.charged_tokens));
  const total = prompts.reduce((s, p) => s + p.charged_tokens, 0);
  const debug = prompts.filter((p) => p.phase === "debug");
  const warned = prompts.filter((p) => p.warnings.length).length;
  return (
    <Tile aria-labelledby="prompts-title">
      <TileHeader
        title={<span id="prompts-title">Prompt timeline</span>}
        as="h2"
        meta={`${prompts.length} prompts, ${fmtInt(total)} of ${fmtInt(budget)} tokens`}
      />
      {prompts.length ? (
        <>
          <div className="grid gap-4 border-b border-line px-4 py-4 md:grid-cols-4">
            <div className="md:col-span-3">
              <Sparkline
                points={prompts.map((p) => ({ value: p.charged_tokens, flagged: p.warnings.some((w) => w.kind === "high_consumption") }))}
                label="Tokens charged per prompt"
                height={64}
              />
            </div>
            <div className="grid grid-cols-3 gap-4 md:grid-cols-1">
              <Stat label="Debug-stage prompts" value={fmtInt(debug.length)} sub={`${fmtInt(debug.reduce((s, p) => s + p.charged_tokens, 0))} tokens`} />
              <Stat label="Prompts with warnings" value={fmtInt(warned)} />
            </div>
          </div>
          <ol aria-label="Prompts in order">
            {prompts.map((p) => (
              <PromptItem key={p.id} p={p} max={max} startedAt={startedAt} />
            ))}
          </ol>
        </>
      ) : (
        <Empty title="No prompts were sent" body="The candidate did not use the AI assistant." />
      )}
    </Tile>
  );
}
