"use client";

import type { ReactNode } from "react";
import { Drawer } from "vaul";
import { useBackDismiss } from "@/lib/history-state";

/** Mobile bottom sheet: swipe down to dismiss, browser and predictive back close it first. */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  id,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  id: string;
}) {
  useBackDismiss(open, () => onOpenChange(false), id);
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-overlay bg-black/60" />
        <Drawer.Content className="floating-layer fixed inset-x-0 bottom-0 z-overlay flex max-h-sheet flex-col rounded-t-card border-b-0 pb-safe px-safe outline-none">
          <div className="mx-auto mt-3 h-1 w-8 rounded-full bg-line-strong" aria-hidden />
          <div className="flex flex-col gap-1 px-4 pb-3 pt-3">
            <Drawer.Title className="text-md font-medium text-fg">{title}</Drawer.Title>
            {description ? <Drawer.Description className="text-base text-fg-muted">{description}</Drawer.Description> : null}
          </div>
          <div className="scroll-area flex-1 px-4 pb-6">{children}</div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
