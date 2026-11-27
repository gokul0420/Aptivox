import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Tile({ className, children, ...rest }: HTMLAttributes<HTMLElement> & { children?: ReactNode }) {
  return (
    <section className={cn("tile flex min-h-0 flex-col", className)} {...rest}>
      {children}
    </section>
  );
}

export function TileHeader({
  title,
  meta,
  actions,
  className,
  as: Tag = "h2",
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
  as?: "h1" | "h2" | "h3";
}) {
  return (
    <header className={cn("flex min-h-tap shrink-0 items-center gap-3 border-b border-line px-4", className)}>
      <Tag className="text-base font-medium text-fg">{title}</Tag>
      {meta ? <div className="text-sm text-fg-muted">{meta}</div> : null}
      {actions ? <div className="ml-auto flex items-center gap-1">{actions}</div> : null}
    </header>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-control border border-line bg-surface-3 px-1 font-mono text-xs text-fg-muted">
      {children}
    </kbd>
  );
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-8">
      <p className="text-md font-medium text-fg">{title}</p>
      {body ? <p className="max-w-prose text-base text-fg-muted">{body}</p> : null}
      {action}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm text-fg-muted">{label}</span>
      <span className="num text-xl text-fg">{value}</span>
      {sub ? <span className="text-sm text-fg-muted">{sub}</span> : null}
    </div>
  );
}
