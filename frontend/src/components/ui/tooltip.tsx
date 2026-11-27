"use client";

import * as RT from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <RT.Provider delayDuration={300} skipDelayDuration={200}>
      {children}
    </RT.Provider>
  );
}

export function Tooltip({ content, children, side = "top" }: { content: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <RT.Root>
      <RT.Trigger asChild>{children}</RT.Trigger>
      <RT.Portal>
        <RT.Content
          side={side}
          sideOffset={8}
          className="floating-layer z-toast max-w-prose rounded-control px-2 py-1 text-sm text-fg"
        >
          {content}
        </RT.Content>
      </RT.Portal>
    </RT.Root>
  );
}
