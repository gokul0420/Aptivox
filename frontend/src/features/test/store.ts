"use client";

import { create } from "zustand";
import type { MutationInfo, Phase, PromptRecord, Revision, SessionState, TestRun, TokenState } from "@/types/api";

export type LeftView = "chat" | "problem" | "usage";

export interface StreamState {
  key: string;
  userText: string;
  text: string;
  contextBefore?: number;
  contextAfter?: number;
  reduced?: { before: number; after: number } | null;
  error?: string | null;
}

export type SaveStatus = "idle" | "saving" | "saved" | "offline";

interface RoomState {
  s: SessionState | null;
  phase: Phase;
  prompts: PromptRecord[];
  revisions: Revision[];
  tokens: TokenState | null;
  lastRun: TestRun | null;
  bug: MutationInfo | null;

  code: string;
  chatDraft: string;
  viewRevisionId: string | null;
  diff: boolean;
  leftView: LeftView;
  stream: StreamState | null;
  running: boolean;
  save: { status: SaveStatus; at: string | null };
  clockOffsetMs: number;
  deadlineMs: number | null;

  init: (s: SessionState, code: string, chatDraft: string) => void;
  setCode: (code: string) => void;
  setChatDraft: (text: string) => void;
  setView: (id: string | null) => void;
  setDiff: (on: boolean) => void;
  setLeftView: (v: LeftView) => void;
  setStream: (s: StreamState | null | ((prev: StreamState | null) => StreamState | null)) => void;
  setRunning: (on: boolean) => void;
  setSave: (status: SaveStatus, at?: string | null) => void;
  addPrompt: (p: PromptRecord, tokens: TokenState, revision: Revision | null) => void;
  applyRun: (run: TestRun, tokens: TokenState | null, phase: Phase, bug: MutationInfo | null, revision: Revision | null) => void;
  setPhase: (phase: Phase) => void;
}

export const useRoom = create<RoomState>((set, get) => ({
  s: null,
  phase: "pending",
  prompts: [],
  revisions: [],
  tokens: null,
  lastRun: null,
  bug: null,
  code: "",
  chatDraft: "",
  viewRevisionId: null,
  diff: false,
  leftView: "chat",
  stream: null,
  running: false,
  save: { status: "idle", at: null },
  clockOffsetMs: 0,
  deadlineMs: null,

  init: (s, code, chatDraft) =>
    set({
      s,
      phase: s.phase,
      prompts: s.prompts,
      revisions: s.revisions,
      tokens: s.tokens,
      lastRun: s.last_run,
      bug: s.bug,
      code,
      chatDraft,
      viewRevisionId: null,
      clockOffsetMs: new Date(s.server_now).getTime() - Date.now(),
      deadlineMs: s.deadline_at ? new Date(s.deadline_at).getTime() : null,
      save: { status: "idle", at: s.draft?.saved_at ?? null },
    }),
  setCode: (code) => set({ code }),
  setChatDraft: (chatDraft) => set({ chatDraft }),
  setView: (viewRevisionId) => set({ viewRevisionId }),
  setDiff: (diff) => set({ diff }),
  setLeftView: (leftView) => set({ leftView }),
  setStream: (next) => set({ stream: typeof next === "function" ? next(get().stream) : next }),
  setRunning: (running) => set({ running }),
  setSave: (status, at) => set({ save: { status, at: at === undefined ? get().save.at : at } }),
  addPrompt: (p, tokens, revision) => {
    const prompts = get().prompts.filter((x) => x.id !== p.id).concat(p);
    const revisions = revision && !get().revisions.some((r) => r.id === revision.id) ? [...get().revisions, revision] : get().revisions;
    set({ prompts, tokens, revisions, ...(revision ? { code: revision.code, viewRevisionId: null } : {}) });
  },
  applyRun: (run, tokens, phase, bug, revision) => {
    // Revisions from before the injected bug are hidden during debugging, on the server and here.
    const revisions = bug && revision ? [revision] : revision && !get().revisions.some((r) => r.id === revision.id) ? [...get().revisions, revision] : get().revisions;
    set({
      lastRun: run,
      phase,
      bug: bug ?? get().bug,
      revisions,
      ...(tokens ? { tokens } : {}),
      ...(revision ? { code: revision.code, viewRevisionId: null } : {}),
    });
  },
  setPhase: (phase) => set({ phase }),
}));

export const latestRevision = (revs: Revision[]) => (revs.length ? revs[revs.length - 1] : null);
