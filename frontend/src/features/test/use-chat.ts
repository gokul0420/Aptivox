"use client";

import { useCallback, useEffect } from "react";
import { ApiError, newIdempotencyKey } from "@/lib/api";
import { toast } from "@/components/ui/toast";
import type { PromptRecord, Revision, TokenState } from "@/types/api";
import { streamChat } from "./chat-stream";
import { useRoom } from "./store";

const pendingKey = (sid: string) => `pending-chat:${sid}`;

interface DonePayload {
  prompt: PromptRecord;
  tokens: TokenState;
  revision: Revision | null;
}

async function run(sessionId: string, text: string, key: string) {
  const room = useRoom.getState();
  room.setStream({ key, userText: text, text: "" });
  sessionStorage.setItem(pendingKey(sessionId), JSON.stringify({ key, text }));
  try {
    await streamChat({
      sessionId,
      text,
      code: room.code,
      idempotencyKey: key,
      onRetry: () => useRoom.getState().setStream((p) => (p ? { ...p, text: "", error: null } : p)),
      onEvent: (e) => {
        const st = useRoom.getState();
        switch (e.event) {
          case "meta":
            st.setStream((p) => (p ? { ...p, contextBefore: e.data.context_before, contextAfter: e.data.context_after } : p));
            break;
          case "context_reduced":
            st.setStream((p) => (p ? { ...p, reduced: { before: e.data.before, after: e.data.after } } : p));
            break;
          case "delta":
            st.setStream((p) => (p ? { ...p, text: p.text + e.data.text } : p));
            break;
          case "done": {
            const d = e.data as DonePayload;
            st.addPrompt(d.prompt, d.tokens, d.revision);
            st.setStream(null);
            const high = d.prompt.warnings.find((w) => w.kind === "high_consumption");
            if (high) toast.error("High token consumption", high.message);
            if (d.revision) toast.info(`Revision R${d.revision.seq} is in the editor`, "Earlier revisions stay in the revision tabs.");
            if (d.tokens.locked) toast.error("Token budget used up", "The assistant is locked. You can still edit code and run tests.");
            break;
          }
          case "error":
            st.setStream((p) => (p ? { ...p, error: e.data.message } : p));
            if (e.data.code === "budget_exhausted" && st.tokens) useRoom.setState({ tokens: { ...st.tokens, locked: true } });
            break;
        }
      },
    });
  } catch (err) {
    const message = err instanceof ApiError ? err.message : "The assistant could not answer. Try again.";
    useRoom.getState().setStream((p) => (p ? { ...p, error: message } : p));
  } finally {
    sessionStorage.removeItem(pendingKey(sessionId));
  }
}

export function useChat(sessionId: string) {
  // A prompt that was in flight when the page reloaded is resumed with the same key: no double charge.
  useEffect(() => {
    const raw = sessionStorage.getItem(pendingKey(sessionId));
    if (!raw) return;
    try {
      const { key, text } = JSON.parse(raw) as { key: string; text: string };
      void run(sessionId, text, key);
    } catch {
      sessionStorage.removeItem(pendingKey(sessionId));
    }
  }, [sessionId]);

  const send = useCallback(
    (text: string) => {
      const st = useRoom.getState();
      const clean = text.trim();
      if (!clean || st.stream || st.tokens?.locked) return;
      st.setChatDraft("");
      void run(sessionId, clean, newIdempotencyKey());
    },
    [sessionId],
  );

  const retry = useCallback(() => {
    const st = useRoom.getState().stream;
    if (st) void run(sessionId, st.userText, st.key);
  }, [sessionId]);

  const dismiss = useCallback(() => {
    const st = useRoom.getState();
    if (st.stream) st.setChatDraft(st.stream.userText);
    st.setStream(null);
  }, []);

  return { send, retry, dismiss };
}
