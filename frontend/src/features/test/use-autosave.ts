"use client";

import { useCallback, useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { useConfig } from "@/lib/config";
import type { DraftState } from "@/types/api";
import { useRoom } from "./store";

const localKey = (sid: string) => `draft:${sid}`;

export function readLocalDraft(sid: string): DraftState | null {
  try {
    const raw = localStorage.getItem(localKey(sid));
    return raw ? (JSON.parse(raw) as DraftState) : null;
  } catch {
    return null;
  }
}

/**
 * Saves the working copy and chat draft after a pause in typing. Every change is written to
 * localStorage at once, so a crash or an offline period loses nothing; the server copy follows.
 */
export function useAutosave(sessionId: string, enabled: boolean) {
  const cfg = useConfig();
  const delay = cfg?.autosave_debounce_ms ?? 3000;
  const code = useRoom((s) => s.code);
  const chatDraft = useRoom((s) => s.chatDraft);
  const viewId = useRoom((s) => s.viewRevisionId);
  const setSave = useRoom((s) => s.setSave);
  const timer = useRef<number | undefined>(undefined);
  const lastSent = useRef<string>("");
  const inflight = useRef(false);

  const flush = useCallback(async () => {
    const st = useRoom.getState();
    const body = { code: st.code, chat_draft: st.chatDraft, active_revision_id: st.viewRevisionId };
    const sig = JSON.stringify(body);
    if (sig === lastSent.current || inflight.current) return;
    inflight.current = true;
    setSave("saving");
    try {
      const res = await api<{ saved_at: string }>(`/sessions/${sessionId}/draft`, { method: "PUT", body, retries: 1 });
      lastSent.current = sig;
      setSave("saved", res.saved_at);
    } catch {
      setSave("offline");
    } finally {
      inflight.current = false;
    }
  }, [sessionId, setSave]);

  useEffect(() => {
    if (!enabled) return;
    const draft: DraftState = { code, chat_draft: chatDraft, active_revision_id: viewId, saved_at: new Date().toISOString() };
    try {
      localStorage.setItem(localKey(sessionId), JSON.stringify(draft));
    } catch {
      /* storage full or disabled */
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), delay);
    return () => window.clearTimeout(timer.current);
  }, [code, chatDraft, viewId, enabled, delay, flush, sessionId]);

  useEffect(() => {
    if (!enabled) return;
    const online = () => void flush();
    const hidden = () => document.visibilityState === "hidden" && void flush();
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [enabled, flush]);

  return { flush };
}
