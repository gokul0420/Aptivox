"use client";

import { Sparkline as Chart } from "@/components/ui/sparkline";
import { useConfig } from "@/lib/config";
import { cn } from "@/lib/cn";
import { fmtInt } from "@/lib/format";
import type { PromptRecord, TokenState } from "@/types/api";

const SEGMENTS = 30;

function tone(pct: number, amber: number, red: number) {
  if (pct >= red) return { fill: "bg-fail", text: "text-fail", label: "Critical" };
  if (pct >= amber) return { fill: "bg-warn", text: "text-warn", label: "Low" };
  return { fill: "bg-accent", text: "text-fg", label: "Healthy" };
}

/** Segmented budget bar. Filled segments are spent tokens; outlined segments preview the next prompt. */
export function SegmentBar({ used, budget, pending = 0, compact }: { used: number; budget: number; pending?: number; compact?: boolean }) {
  const cfg = useConfig();
  const amber = cfg?.token.amber_percent ?? 70;
  const red = cfg?.token.red_percent ?? 90;
  const pct = budget ? (used / budget) * 100 : 0;
  const t = tone(pct, amber, red);
  const filled = Math.min(SEGMENTS, Math.round((used / Math.max(1, budget)) * SEGMENTS));
  const preview = Math.min(SEGMENTS - filled, Math.ceil((pending / Math.max(1, budget)) * SEGMENTS));
  const count = compact ? 15 : SEGMENTS;
  const scale = count / SEGMENTS;
  return (
    <div
      role="meter"
      aria-label="Token budget used"
      aria-valuemin={0}
      aria-valuemax={budget}
      aria-valuenow={used}
      aria-valuetext={`${fmtInt(used)} of ${fmtInt(budget)} tokens used, ${t.label.toLowerCase()}`}
      className={cn("flex items-center gap-px", compact ? "h-2 w-16" : "h-3 w-full")}
    >
      {Array.from({ length: count }, (_, i) => {
        const on = i < Math.round(filled * scale);
        const next = !on && i < Math.round((filled + preview) * scale);
        return (
          <span
            key={i}
            className={cn(
              "h-full flex-1 rounded-none transition-tone",
              on ? t.fill : next ? "bg-surface-5 shadow-inset-hi-strong" : "bg-surface-4",
            )}
          />
        );
      })}
    </div>
  );
}

/** Tokens charged per prompt. High-consumption prompts are drawn larger in the fail tone. */
export function Sparkline({ prompts, height = 48 }: { prompts: PromptRecord[]; height?: number }) {
  if (prompts.length < 2) {
    return <div className="flex items-center text-sm text-fg-muted" style={{ height }}>The trend appears after two prompts.</div>;
  }
  return (
    <Chart
      label="Tokens per prompt"
      height={height}
      points={prompts.map((p) => ({ value: p.charged_tokens, flagged: p.warnings.some((w) => w.kind === "high_consumption") }))}
    />
  );
}

export function TokenMeter({ tokens, prompts, pending }: { tokens: TokenState; prompts: PromptRecord[]; pending: number }) {
  const cfg = useConfig();
  const pct = tokens.budget ? (tokens.used / tokens.budget) * 100 : 0;
  const t = tone(pct, cfg?.token.amber_percent ?? 70, cfg?.token.red_percent ?? 90);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <span className={cn("num text-xl", t.text)}>{fmtInt(tokens.used)}</span>
        <span className="text-sm text-fg-muted">of {fmtInt(tokens.budget)} tokens</span>
        <span className={cn("ml-auto text-sm", t.text)}>{fmtInt(tokens.remaining)} left</span>
      </div>
      <SegmentBar used={tokens.used} budget={tokens.budget} pending={pending} />
      <dl className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-fg-muted">Last prompt</dt>
          <dd className="num text-fg">{fmtInt(tokens.last_prompt_tokens)}</dd>
        </div>
        <div>
          <dt className="text-fg-muted">Average</dt>
          <dd className="num text-fg">{fmtInt(tokens.running_average)}</dd>
        </div>
        <div>
          <dt className="text-fg-muted">Prompts</dt>
          <dd className="num text-fg">{fmtInt(prompts.length)}</dd>
        </div>
      </dl>
    </div>
  );
}
