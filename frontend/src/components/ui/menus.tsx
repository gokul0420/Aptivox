"use client";

import * as CM from "@radix-ui/react-context-menu";
import * as DM from "@radix-ui/react-dropdown-menu";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
}

const panel = "floating-layer z-flyout min-w-sidebar overflow-hidden rounded-card p-1";
const item =
  "tap flex h-control cursor-default select-none items-center gap-2 rounded-control px-2 text-base text-fg outline-none data-[disabled]:text-fg-faint data-[highlighted]:bg-surface-5 data-[highlighted]:shadow-inset-hi";

function Row({ it }: { it: MenuItem }) {
  return (
    <>
      <span className="text-fg-muted">{it.icon}</span>
      <span className={cn("flex-1", it.danger && "text-fail")}>{it.label}</span>
      {it.shortcut ? <span className="font-mono text-xs text-fg-muted">{it.shortcut}</span> : null}
    </>
  );
}

/** Right-click menu. Radix handles keyboard access (Shift+F10, context menu key). */
export function ContextMenu({ items, children, label }: { items: MenuItem[]; children: ReactNode; label?: string }) {
  return (
    <CM.Root>
      <CM.Trigger asChild>{children}</CM.Trigger>
      <CM.Portal>
        <CM.Content className={panel} aria-label={label}>
          {items.map((it) => (
            <CM.Item key={it.label} className={item} disabled={it.disabled} onSelect={it.onSelect}>
              <Row it={it} />
            </CM.Item>
          ))}
        </CM.Content>
      </CM.Portal>
    </CM.Root>
  );
}

export interface DropdownGroup {
  label?: string;
  items: MenuItem[];
  submenu?: { label: string; items: MenuItem[] };
}

/** Click dropdown. Submenus use Radix pointer grace, which is a safe-triangle implementation. */
export function Dropdown({ trigger, groups, align = "end" }: { trigger: ReactNode; groups: DropdownGroup[]; align?: "start" | "end" }) {
  return (
    <DM.Root>
      <DM.Trigger asChild>{trigger}</DM.Trigger>
      <DM.Portal>
        <DM.Content align={align} sideOffset={8} className={panel}>
          {groups.map((g, gi) => (
            <DM.Group key={gi}>
              {gi > 0 ? <DM.Separator className="my-1 h-px bg-line" /> : null}
              {g.label ? <DM.Label className="px-2 py-1 text-sm text-fg-muted">{g.label}</DM.Label> : null}
              {g.items.map((it) => (
                <DM.Item key={it.label} className={item} disabled={it.disabled} onSelect={it.onSelect}>
                  <Row it={it} />
                </DM.Item>
              ))}
              {g.submenu ? (
                <DM.Sub>
                  <DM.SubTrigger className={item}>
                    <span className="flex-1">{g.submenu.label}</span>
                    <span aria-hidden className="text-fg-muted">
                      &rsaquo;
                    </span>
                  </DM.SubTrigger>
                  <DM.Portal>
                    <DM.SubContent sideOffset={4} className={panel}>
                      {g.submenu.items.map((it) => (
                        <DM.Item key={it.label} className={item} onSelect={it.onSelect}>
                          <Row it={it} />
                        </DM.Item>
                      ))}
                    </DM.SubContent>
                  </DM.Portal>
                </DM.Sub>
              ) : null}
            </DM.Group>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}
