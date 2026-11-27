"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Two-pane resizable split. The separator is focusable: arrow keys move 2 percent, Shift moves 10,
 * Home and End jump to the limits, Enter restores the default. The position is persisted per id.
 */
export function SplitPane({
  id,
  orientation = "horizontal",
  defaultPercent,
  maxPercent,
  first,
  second,
  firstLabel,
  secondLabel,
}: {
  id: string;
  orientation?: "horizontal" | "vertical";
  defaultPercent: number;
  maxPercent: number;
  first: ReactNode;
  second: ReactNode;
  firstLabel: string;
  secondLabel: string;
}) {
  const min = 100 - maxPercent;
  const clamp = useCallback((v: number) => Math.min(maxPercent, Math.max(min, v)), [maxPercent, min]);
  const storageKey = `split:${id}`;
  const [pct, setPct] = useState(defaultPercent);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const horizontal = orientation === "horizontal";

  useEffect(() => {
    const saved = Number(localStorage.getItem(storageKey));
    if (saved) setPct(clamp(saved));
  }, [storageKey, clamp]);

  const commit = useCallback(
    (v: number) => {
      const next = clamp(v);
      setPct(next);
      localStorage.setItem(storageKey, String(Math.round(next * 10) / 10));
    },
    [clamp, storageKey],
  );

  const fromPointer = (e: PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    commit(horizontal ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100);
  };

  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 2;
    const dec = horizontal ? "ArrowLeft" : "ArrowUp";
    const inc = horizontal ? "ArrowRight" : "ArrowDown";
    if (e.key === dec) commit(pct - step);
    else if (e.key === inc) commit(pct + step);
    else if (e.key === "Home") commit(min);
    else if (e.key === "End") commit(maxPercent);
    else if (e.key === "Enter") commit(defaultPercent);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={box} className={cn("flex min-h-0 min-w-0 flex-1", horizontal ? "flex-row" : "flex-col")}>
      <div className="flex min-h-0 min-w-0 flex-col" style={{ flexBasis: `${pct}%` }} aria-label={firstLabel} role="region">
        {first}
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation={horizontal ? "vertical" : "horizontal"}
        aria-valuemin={Math.round(min)}
        aria-valuemax={Math.round(maxPercent)}
        aria-valuenow={Math.round(pct)}
        aria-label={`Resize ${firstLabel} and ${secondLabel}`}
        onKeyDown={onKey}
        onDoubleClick={() => commit(defaultPercent)}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => dragging.current && fromPointer(e)}
        onPointerUp={(e) => {
          dragging.current = false;
          e.currentTarget.releasePointerCapture(e.pointerId);
        }}
        className={cn(
          "group relative z-10 shrink-0 touch-none outline-none",
          horizontal ? "w-px cursor-col-resize" : "h-px cursor-row-resize",
          "bg-line hover:bg-line-strong focus-visible:bg-accent",
        )}
      >
        {/* Wider invisible hit area around the 1px line. */}
        <span aria-hidden className={cn("absolute", horizontal ? "inset-y-0 -left-1 -right-1" : "inset-x-0 -top-1 -bottom-1")} />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ flexBasis: `${100 - pct}%` }} aria-label={secondLabel} role="region">
        {second}
      </div>
    </div>
  );
}
