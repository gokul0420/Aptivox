"use client";

import { useEffect, useRef } from "react";
import { create } from "zustand";

export interface Command {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  keywords?: string[];
  run: () => void;
}

interface CommandState {
  open: boolean;
  setOpen: (open: boolean) => void;
  extra: Record<string, Command[]>;
  register: (scope: string, cmds: Command[]) => void;
  unregister: (scope: string) => void;
}

export const useCommandStore = create<CommandState>((set, get) => ({
  open: false,
  setOpen: (open) => set({ open }),
  extra: {},
  register: (scope, cmds) => set({ extra: { ...get().extra, [scope]: cmds } }),
  unregister: (scope) => {
    const next = { ...get().extra };
    delete next[scope];
    set({ extra: next });
  },
}));

/** Lets a page add its own commands to the command menu while mounted. */
export function useRegisterCommands(scope: string, cmds: Command[]) {
  const register = useCommandStore((s) => s.register);
  const unregister = useCommandStore((s) => s.unregister);
  const latest = useRef(cmds);
  latest.current = cmds;
  const signature = cmds.map((c) => `${c.id}:${c.label}`).join("|");
  useEffect(() => {
    register(
      scope,
      latest.current.map((c) => ({ ...c, run: () => latest.current.find((x) => x.id === c.id)?.run() })),
    );
    return () => unregister(scope);
  }, [scope, signature, register, unregister]);
}
