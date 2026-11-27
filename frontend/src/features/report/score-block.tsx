"use client";

import { CaretDown } from "@phosphor-icons/react";
import { useId, useState, type ReactNode } from "react";
import { Table, Td, Th } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { fmtScore } from "@/lib/format";
import type { Criterion, ScoreComponent, ScoreLine } from "@/types/api";

export function effectiveScore(c: ScoreComponent): number {
  return c.override ? c.override.score : c.score;
}

function points(p: number | null | undefined): string {
  if (p === null || p === undefined) return "";
  return p > 0 ? `+${fmtScore(p)}` : fmtScore(p);
}

export function ScoreLineItem({ line }: { line: ScoreLine }) {
  return (
    <li className="flex gap-3 text-base">
      <span
        className={cn(
          "num w-12 shrink-0 text-right",
          line.kind === "deduction" ? "text-fail" : line.kind === "award" ? "text-pass" : "text-fg-muted",
        )}
      >
        {points(line.points)}
      </span>
      <span className={line.kind === "note" ? "text-fg-muted" : "text-fg"}>{line.text}</span>
    </li>
  );
}

function CriteriaTable({ criteria, method }: { criteria: Criterion[]; method?: ScoreComponent["method"] }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-fg-muted">
        {method === "judge" ? "Criteria graded by the judge model." : "Criteria estimated by rules because the judge model was not available."}
      </p>
      <Table label="Prompt quality criteria" className="rounded-control border border-line">
        <thead>
          <tr>
            <Th>Criterion</Th>
            <Th className="text-right">Score</Th>
            <Th>Evidence</Th>
          </tr>
        </thead>
        <tbody>
          {criteria.map((c) => (
            <tr key={c.key}>
              <Td className="whitespace-nowrap">{c.label}</Td>
              <Td numeric>
                {fmtScore(c.score)}/{fmtScore(c.max)}
              </Td>
              <Td className="py-2 text-fg-muted">{c.evidence}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/** One scoring component: "Score X/Y. Reason: ..." with every award and deduction listed. */
export function ScoreBlock({ c, defaultOpen = false, actions }: { c: ScoreComponent; defaultOpen?: boolean; actions?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const score = effectiveScore(c);
  const pct = c.max ? Math.min(100, (score / c.max) * 100) : 0;
  const deductions = c.lines.filter((l) => l.kind === "deduction").length;
  return (
    <section className="tile flex flex-col" aria-labelledby={`${id}-title`}>
      <header className="flex items-start gap-3 px-4 pt-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 id={`${id}-title`} className="text-md font-medium text-fg">
            {c.label}
          </h3>
          <span className="text-sm text-fg-muted">{c.band}</span>
        </div>
        <div className="flex items-baseline gap-1">
          <span className="num text-2xl text-fg">{fmtScore(score)}</span>
          <span className="text-sm text-fg-muted">/ {c.max}</span>
        </div>
        {actions}
      </header>
      <div className="px-4 pt-3" aria-hidden>
        <div className="h-bar w-full bg-surface-4">
          <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <p className="px-4 pt-3 text-base text-fg">
        <span className="text-fg-muted">
          Score {fmtScore(score)}/{c.max}. Reason:{" "}
        </span>
        {c.summary}
      </p>
      {c.override ? (
        <p className="px-4 pt-2 text-sm text-warn">
          Adjusted by {c.override.reviewer} from {fmtScore(c.override.original_score)}. Reason: {c.override.reason}
        </p>
      ) : null}
      <div className="px-2 py-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-lines`}
          onClick={() => setOpen((v) => !v)}
          className="tap flex h-control items-center gap-2 rounded-control px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
        >
          <CaretDown size={12} aria-hidden className={cn("transition-transform duration-tone", open && "rotate-180")} />
          {open ? "Hide details" : `Show details (${deductions} ${deductions === 1 ? "deduction" : "deductions"})`}
        </button>
      </div>
      <div id={`${id}-lines`} className={cn("flex-col gap-3 border-t border-line px-4 py-3", open ? "flex" : "hidden")}>
        <ul className="flex flex-col gap-2" aria-label={`${c.label} awards and deductions`}>
          {c.lines.map((l, i) => (
            <ScoreLineItem key={i} line={l} />
          ))}
        </ul>
        {c.criteria?.length ? <CriteriaTable criteria={c.criteria} method={c.method} /> : null}
      </div>
    </section>
  );
}
