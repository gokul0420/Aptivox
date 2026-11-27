"use client";

import {
  CaretRight,
  ChalkboardTeacher,
  ClipboardText,
  Command as CommandIcon,
  Gauge,
  GearSix,
  List,
  SignOut,
  SquaresFour,
  UsersThree,
} from "@phosphor-icons/react";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { IconButton } from "@/components/ui/button";
import { Avatar } from "@/components/ui/blur-image";
import { HoverMenu } from "@/components/ui/hover-menu";
import { BottomSheet } from "@/components/ui/sheet";
import { Kbd } from "@/components/ui/tile";
import { useMe } from "@/hooks/use-me";
import { cn } from "@/lib/cn";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { useTransitionNavigate } from "@/lib/view-transition";
import type { Role } from "@/types/api";
import { Brand } from "./brand";
import { useCommandStore } from "./commands";
import { TransitionLink } from "./transition-link";

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  exact?: boolean;
}

const NAV: Record<Role, NavItem[]> = {
  admin: [
    { href: "/admin", label: "Overview", icon: <SquaresFour size={16} />, exact: true },
    { href: "/admin/reviewers", label: "Reviewers", icon: <UsersThree size={16} /> },
    { href: "/admin/challenges", label: "Challenges", icon: <ClipboardText size={16} /> },
    { href: "/admin/assignments", label: "Assignments", icon: <ChalkboardTeacher size={16} /> },
    { href: "/reviewer", label: "Candidate review", icon: <Gauge size={16} /> },
    { href: "/admin/settings", label: "Settings", icon: <GearSix size={16} /> },
  ],
  reviewer: [{ href: "/reviewer", label: "Candidate review", icon: <Gauge size={16} />, exact: true }],
  candidate: [{ href: "/candidate", label: "Dashboard", icon: <SquaresFour size={16} />, exact: true }],
};

function NavLinks({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="flex flex-col gap-1">
      {items.map((it) => {
        const active = it.exact ? pathname === it.href : pathname === it.href || pathname.startsWith(`${it.href}/`);
        return (
          <li key={it.href}>
            <TransitionLink
              href={it.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "tap flex h-control items-center gap-2 rounded-control px-2 text-base transition-tone",
                active ? "bg-surface-4 text-fg shadow-inset-hi" : "text-fg-muted hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi",
              )}
            >
              <span aria-hidden>{it.icon}</span>
              {it.label}
            </TransitionLink>
          </li>
        );
      })}
    </ul>
  );
}

export function AppShell({ role, title, actions, children }: { role: Role; title: string; actions?: ReactNode; children: ReactNode }) {
  const me = useMe();
  const navigate = useTransitionNavigate();
  const setCmd = useCommandStore((s) => s.setOpen);
  const [navOpen, setNavOpen] = useState(false);
  const items = NAV[role];

  const signOut = async () => {
    await supabaseBrowser().auth.signOut();
    navigate("/login", { replace: true });
  };

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 z-nav hidden h-dvh w-sidebar shrink-0 flex-col border-r border-line bg-surface-1 pl-safe md:flex">
        <div className="flex h-nav items-center px-4">
          <Brand />
        </div>
        <nav aria-label="Primary" className="flex-1 px-2 py-2">
          <NavLinks items={items} />
        </nav>
        <div className="border-t border-line px-2 py-2">
          <HoverMenu
            label="Account"
            align="end"
            trigger={({ open, id }) => (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                aria-haspopup="dialog"
                className={cn(
                  "tap flex w-full items-center gap-2 rounded-control px-2 py-2 text-left transition-tone hover:bg-surface-3 hover:shadow-inset-hi",
                  open && "bg-surface-3",
                )}
              >
                <Avatar first={me.data?.first_name} last={me.data?.last_name} src={me.data?.avatar_url} hash={me.data?.avatar_blurhash} size={32} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base text-fg">{me.data ? `${me.data.first_name} ${me.data.last_name}` : "Account"}</span>
                  <span className="truncate text-sm capitalize text-fg-muted">{role}</span>
                </span>
                <CaretRight size={14} aria-hidden className="shrink-0 text-fg-muted" />
              </button>
            )}
          >
            {(close) => (
              <div className="flex flex-col py-2">
                <div className="flex flex-col gap-1 border-b border-line px-3 pb-2">
                  <span className="truncate text-base text-fg">{me.data ? `${me.data.first_name} ${me.data.last_name}` : "Account"}</span>
                  <span className="truncate text-sm text-fg-muted">{me.data?.email ?? ""}</span>
                </div>
                <div className="flex flex-col gap-1 px-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      setCmd(true);
                    }}
                    className="tap flex h-control items-center gap-2 rounded-control px-2 text-base text-fg-muted transition-tone hover:bg-surface-4 hover:text-fg hover:shadow-inset-hi"
                  >
                    <CommandIcon size={16} aria-hidden />
                    Command menu
                    <span className="ml-auto">
                      <Kbd>Ctrl K</Kbd>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={signOut}
                    className="tap flex h-control items-center gap-2 rounded-control px-2 text-base text-fg-muted transition-tone hover:bg-surface-4 hover:text-fg hover:shadow-inset-hi"
                  >
                    <SignOut size={16} aria-hidden />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </HoverMenu>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-nav border-b border-line bg-bg pt-safe px-safe">
          <div className="flex h-nav items-center gap-3 px-4">
            <IconButton label="Open navigation" size="sm" className="md:hidden" onClick={() => setNavOpen(true)}>
              <List size={18} />
            </IconButton>
            <h1 className="truncate text-md font-medium">{title}</h1>
            <div className="ml-auto flex items-center gap-2">
              {actions}
              <button
                type="button"
                onClick={() => setCmd(true)}
                className="tap hidden h-control items-center gap-2 rounded-control border border-line bg-surface-2 px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi sm:inline-flex"
              >
                <CommandIcon size={14} aria-hidden />
                Commands
                <Kbd>Ctrl K</Kbd>
              </button>
            </div>
          </div>
        </header>
        <main id="main" className="flex-1 px-safe">
          {children}
        </main>
      </div>

      <BottomSheet open={navOpen} onOpenChange={setNavOpen} title="Navigation" id="nav-sheet">
        <nav aria-label="Primary mobile">
          <NavLinks items={items} onNavigate={() => setNavOpen(false)} />
        </nav>
        <div className="mt-4 border-t border-line pt-4">
          <button
            type="button"
            onClick={signOut}
            className="tap flex h-tap w-full items-center gap-2 rounded-control px-2 text-base text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
          >
            <SignOut size={16} aria-hidden /> Sign out
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto flex w-full max-w-page flex-col gap-3 px-4 py-6", className)}>{children}</div>;
}
