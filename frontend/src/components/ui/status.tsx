import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type Tone = "neutral" | "pass" | "fail" | "warn" | "accent";

const dot: Record<Tone, string> = {
  neutral: "bg-fg-muted",
  pass: "bg-pass",
  fail: "bg-fail",
  warn: "bg-warn",
  accent: "bg-accent",
};

const text: Record<Tone, string> = {
  neutral: "text-fg-muted",
  pass: "text-pass",
  fail: "text-fail",
  warn: "text-warn",
  accent: "text-accent",
};

export function StatusDot({ tone = "neutral", className }: { tone?: Tone; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-2 w-2 shrink-0 rounded-full", dot[tone], className)} />;
}

/** Inline status label: a dot and text. Used in tables and strips, never above headlines. */
export function Status({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-sm", text[tone], className)}>
      <StatusDot tone={tone} />
      {children}
    </span>
  );
}

export function toneForPercent(pct: number, amber: number, red: number): Tone {
  if (pct >= red) return "fail";
  if (pct >= amber) return "warn";
  return "accent";
}
