"use client";

import * as RD from "@radix-ui/react-dialog";
import { X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { spring } from "@/lib/motion";
import { cn } from "@/lib/cn";
import { IconButton } from "./button";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open ? (
          <RD.Portal forceMount>
            <RD.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-overlay bg-black/60"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={spring.snappy}
              />
            </RD.Overlay>
            <div className="pointer-events-none fixed inset-0 z-overlay flex items-center justify-center py-4 pl-safe-4 pr-safe-4">
              <RD.Content asChild forceMount>
                <motion.div
                  className={cn(
                    "floating-layer pointer-events-auto flex max-h-sheet w-full max-w-dialog flex-col rounded-card outline-none",
                    className,
                  )}
                  initial={{ opacity: 0, scale: 0.97, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: 8 }}
                  transition={spring.snappy}
                >
                  <header className="flex items-start gap-3 border-b border-line px-4 py-3">
                    <div className="flex flex-1 flex-col gap-1">
                      <RD.Title className="text-md font-medium text-fg">{title}</RD.Title>
                      {description ? (
                        <RD.Description className="text-base text-fg-muted">{description}</RD.Description>
                      ) : (
                        <RD.Description className="sr-only">{title}</RD.Description>
                      )}
                    </div>
                    <RD.Close asChild>
                      <IconButton label="Close" size="sm">
                        <X size={16} />
                      </IconButton>
                    </RD.Close>
                  </header>
                  <div className="scroll-area flex-1 px-4 py-4">{children}</div>
                  {footer ? <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer> : null}
                </motion.div>
              </RD.Content>
            </div>
          </RD.Portal>
        ) : null}
      </AnimatePresence>
    </RD.Root>
  );
}
