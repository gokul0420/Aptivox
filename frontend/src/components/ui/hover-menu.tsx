"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { spring } from "@/lib/motion";
import { useSafeTriangle } from "@/lib/safe-triangle";
import { cn } from "@/lib/cn";

/**
 * Hover-opened flyout with a safe triangle between trigger and panel.
 * Also opens on focus and click so keyboard and touch users can reach it.
 */
export function HoverMenu({
  trigger,
  children,
  side = "right",
  align = "start",
  className,
  label,
}: {
  trigger: (props: { open: boolean; id: string }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  side?: "right" | "bottom";
  /** Which trigger edge the panel lines up with: top or left for start, bottom or right for end. */
  align?: "start" | "end";
  className?: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const { requestClose, cancelClose } = useSafeTriangle({ open, submenu: panel, trigger: triggerRef, onClose: close, side });

  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <div
        ref={triggerRef}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") {
            cancelClose();
            setOpen(true);
          }
        }}
        onPointerLeave={(e) => e.pointerType === "mouse" && requestClose(e)}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
      >
        {trigger({ open, id })}
      </div>
      <AnimatePresence>
        {open ? (
          <motion.div
            ref={panel}
            id={id}
            role="dialog"
            aria-label={label}
            className={cn(
              "floating-layer absolute z-flyout w-flyout rounded-card",
              side === "right" ? cn("left-full ml-2", align === "end" ? "bottom-0" : "top-0") : cn("top-full mt-2", align === "end" ? "right-0" : "left-0"),
              className,
            )}
            initial={{ opacity: 0, x: side === "right" ? -6 : 0, y: side === "bottom" ? -6 : 0 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, x: side === "right" ? -6 : 0, y: side === "bottom" ? -6 : 0 }}
            transition={spring.snappy}
            onPointerEnter={cancelClose}
            onPointerLeave={(e) => {
              if (e.pointerType !== "mouse") return;
              if (triggerRef.current?.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
              setOpen(false);
            }}
          >
            {typeof children === "function" ? children(close) : children}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
