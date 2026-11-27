"use client";

import { Command } from "cmdk";
import * as RD from "@radix-ui/react-dialog";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { usePathname } from "next/navigation";
import { useEffect, useMemo } from "react";
import { useMe } from "@/hooks/use-me";
import { spring } from "@/lib/motion";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { useTransitionNavigate } from "@/lib/view-transition";
import { useBackDismiss } from "@/lib/history-state";
import { useCommandStore, type Command as Cmd } from "./commands";

const PUBLIC = ["/login", "/register", "/verify", "/check-email"];

function navFor(role: string | undefined): { label: string; href: string }[] {
  if (role === "admin")
    return [
      { label: "Admin overview", href: "/admin" },
      { label: "Reviewers", href: "/admin/reviewers" },
      { label: "Challenges", href: "/admin/challenges" },
      { label: "Assignments", href: "/admin/assignments" },
      { label: "Settings", href: "/admin/settings" },
      { label: "Candidate review", href: "/reviewer" },
    ];
  if (role === "reviewer") return [{ label: "Candidate review", href: "/reviewer" }];
  if (role === "candidate") return [{ label: "Dashboard", href: "/candidate" }];
  return [
    { label: "Sign in", href: "/login" },
    { label: "Create account", href: "/register" },
  ];
}

export function CommandMenu() {
  const { open, setOpen, extra } = useCommandStore();
  const pathname = usePathname();
  const isPublic = PUBLIC.some((p) => pathname.startsWith(p));
  const me = useMe(!isPublic);
  const navigate = useTransitionNavigate();
  useBackDismiss(open, () => setOpen(false), "command-menu");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useCommandStore.getState().open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const groups = useMemo(() => {
    const role = isPublic ? undefined : me.data?.role;
    const base: Cmd[] = navFor(role).map((n) => ({ id: `nav:${n.href}`, label: n.label, group: "Go to", run: () => navigate(n.href) }));
    if (role) {
      base.push({
        id: "account:signout",
        label: "Sign out",
        group: "Account",
        run: async () => {
          await supabaseBrowser().auth.signOut();
          navigate("/login", { replace: true });
        },
      });
    }
    const all = [...Object.values(extra).flat(), ...base];
    const map = new Map<string, Cmd[]>();
    for (const c of all) map.set(c.group, [...(map.get(c.group) ?? []), c]);
    return [...map.entries()];
  }, [extra, me.data?.role, isPublic, navigate]);

  return (
    <RD.Root open={open} onOpenChange={setOpen}>
      <AnimatePresence>
        {open ? (
          <RD.Portal forceMount>
            <RD.Overlay asChild forceMount>
              <motion.div className="fixed inset-0 z-overlay bg-black/50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={spring.snappy} />
            </RD.Overlay>
            <div className="pointer-events-none fixed inset-0 z-overlay flex items-start justify-center pl-safe-4 pr-safe-4 pt-16">
              <RD.Content asChild forceMount aria-describedby={undefined}>
                <motion.div
                  className="floating-layer pointer-events-auto w-full max-w-dialog overflow-hidden rounded-card"
                  initial={{ opacity: 0, y: -8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.98 }}
                  transition={spring.snappy}
                >
                  <RD.Title className="sr-only">Command menu</RD.Title>
                  <Command label="Command menu" loop>
                    <div className="flex items-center gap-2 border-b border-line px-3">
                      <MagnifyingGlass size={16} className="text-fg-muted" aria-hidden />
                      <Command.Input
                        autoFocus
                        placeholder="Type a command or page"
                        className="h-tap flex-1 bg-transparent text-md text-fg placeholder:text-fg-faint focus:outline-none"
                      />
                    </div>
                    <Command.List className="scroll-area max-h-menu p-1">
                      <Command.Empty className="px-3 py-4 text-base text-fg-muted">No matching commands.</Command.Empty>
                      {groups.map(([group, cmds]) => (
                        <Command.Group
                          key={group}
                          heading={group}
                          className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-sm [&_[cmdk-group-heading]]:text-fg-muted"
                        >
                          {cmds.map((c) => (
                            <Command.Item
                              key={c.id}
                              value={`${c.label} ${(c.keywords ?? []).join(" ")}`}
                              onSelect={() => {
                                setOpen(false);
                                c.run();
                              }}
                              className="flex h-tap cursor-default items-center gap-2 rounded-control px-2 text-base text-fg data-[selected=true]:bg-surface-5 data-[selected=true]:shadow-inset-hi"
                            >
                              <span className="flex-1">{c.label}</span>
                              {c.shortcut ? <span className="font-mono text-xs text-fg-muted">{c.shortcut}</span> : null}
                            </Command.Item>
                          ))}
                        </Command.Group>
                      ))}
                    </Command.List>
                  </Command>
                </motion.div>
              </RD.Content>
            </div>
          </RD.Portal>
        ) : null}
      </AnimatePresence>
    </RD.Root>
  );
}
