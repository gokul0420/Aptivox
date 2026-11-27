"use client";

import type { Icon } from "@phosphor-icons/react";
import { motion } from "motion/react";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";

export interface RailItem {
  id: string;
  label: string;
  icon: Icon;
  onSelect: () => void;
  active?: boolean;
  badge?: ReactNode;
  shortcut?: string;
}

const COLLAPSED = 56;
const EXPANDED = 232;

/** Icon rail that expands on hover or keyboard focus and overlays the content instead of pushing it. */
export function IconRail({ items, footer }: { items: RailItem[]; footer?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const schedule = (next: boolean, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), ms);
  };

  return (
    <div className="relative hidden w-rail shrink-0 md:block">
      <motion.nav
        aria-label="Test tools"
        onPointerEnter={(e) => e.pointerType === "mouse" && schedule(true, 160)}
        onPointerLeave={() => schedule(false, 120)}
        onFocus={() => schedule(true, 0)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) schedule(false, 0);
        }}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        initial={false}
        animate={{ width: open ? EXPANDED : COLLAPSED }}
        transition={spring.snappy}
        className={cn(
          "absolute inset-y-0 left-0 z-flyout flex flex-col overflow-hidden border-r border-line py-2",
          open ? "floating-layer rounded-none" : "bg-surface-1",
        )}
      >
        <ul className="flex flex-col gap-1 px-2">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => {
                  it.onSelect();
                  setOpen(false);
                }}
                aria-current={it.active ? "true" : undefined}
                aria-label={it.label}
                className={cn(
                  "tap relative flex h-tap w-full items-center gap-3 rounded-control px-3 text-base transition-tone hover:bg-surface-4 hover:text-fg hover:shadow-inset-hi",
                  it.active ? "bg-surface-3 text-fg" : "text-fg-muted",
                )}
              >
                {it.active ? <span aria-hidden className="absolute inset-y-3 left-0 w-px bg-accent" /> : null}
                <it.icon size={20} className="shrink-0" weight={it.active ? "fill" : "regular"} />
                <span className={cn("flex flex-1 items-center gap-2 whitespace-nowrap", !open && "sr-only")}>
                  {it.label}
                  {it.shortcut ? <span className="ml-auto font-mono text-xs text-fg-muted">{it.shortcut}</span> : null}
                </span>
                {it.badge && !open ? <span className="absolute right-2 top-2">{it.badge}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {footer ? <div className={cn("mt-auto px-2", !open && "items-center")}>{footer}</div> : null}
      </motion.nav>
    </div>
  );
}
