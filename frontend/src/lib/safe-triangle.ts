"use client";

import { useCallback, useEffect, useRef } from "react";

type Point = { x: number; y: number };

function sign(p1: Point, p2: Point, p3: Point) {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

export function pointInTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, c);
  const d3 = sign(p, c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/**
 * Amazon-style safe triangle for hover menus. While the pointer moves from the trigger
 * toward the submenu inside the triangle (last pointer position, submenu near corners),
 * closing is deferred so diagonal movement does not dismiss the menu.
 */
export function useSafeTriangle(opts: {
  open: boolean;
  submenu: React.RefObject<HTMLElement | null>;
  trigger?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  side?: "right" | "left" | "bottom";
  graceMs?: number;
}) {
  const { open, submenu, trigger, onClose, side = "right", graceMs = 350 } = opts;
  const origin = useRef<Point | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const inSafeZone = useCallback(
    (p: Point) => {
      const el = submenu.current;
      const o = origin.current;
      if (!el || !o) return false;
      const r = el.getBoundingClientRect();
      if (side === "right") return pointInTriangle(p, o, { x: r.left, y: r.top - 8 }, { x: r.left, y: r.bottom + 8 });
      if (side === "left") return pointInTriangle(p, o, { x: r.right, y: r.top - 8 }, { x: r.right, y: r.bottom + 8 });
      return pointInTriangle(p, o, { x: r.left - 8, y: r.top }, { x: r.right + 8, y: r.top });
    },
    [submenu, side],
  );

  useEffect(() => {
    if (!open) {
      clear();
      origin.current = null;
      return;
    }
    const onMove = (e: PointerEvent) => {
      const p = { x: e.clientX, y: e.clientY };
      const el = submenu.current;
      const overTrigger = trigger?.current?.contains(e.target as Node);
      if ((el && el.contains(e.target as Node)) || overTrigger) {
        clear();
        origin.current = p;
        return;
      }
      if (inSafeZone(p)) {
        clear();
        timer.current = setTimeout(onClose, graceMs);
      }
      origin.current = p;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      clear();
    };
  }, [open, submenu, trigger, onClose, graceMs, inSafeZone]);

  /** Call from the trigger's pointerleave. Closes now unless the pointer is heading into the submenu. */
  const requestClose = useCallback(
    (e: React.PointerEvent | PointerEvent) => {
      const p = { x: e.clientX, y: e.clientY };
      const el = submenu.current;
      if (el && el.contains(document.elementFromPoint(p.x, p.y))) return;
      if (inSafeZone(p)) {
        clear();
        timer.current = setTimeout(onClose, graceMs);
        return;
      }
      onClose();
    },
    [submenu, inSafeZone, onClose, graceMs],
  );

  const cancelClose = useCallback(() => clear(), []);

  return { requestClose, cancelClose };
}
