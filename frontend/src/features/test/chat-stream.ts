"use client";

import { ApiError, toError } from "@/lib/api";
import { getAccessToken } from "@/lib/supabase/browser";

export type ChatEvent =
  | { event: "meta"; data: { context_before: number; context_after: number; system_tokens: number; system_cached: boolean; summarized: boolean } }
  | { event: "context_reduced"; data: { before: number; after: number; history_before: number; history_after: number } }
  | { event: "delta"; data: { text: string } }
  | { event: "done"; data: unknown }
  | { event: "error"; data: { code: string; message: string } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseBlock(block: string): ChatEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  try {
    return { event, data: JSON.parse(data.join("\n")) } as ChatEvent;
  } catch {
    return null;
  }
}

/**
 * Sends one prompt and streams the reply. The same Idempotency-Key is reused on every retry, so a
 * dropped connection never charges twice: the server either still works on it (409, wait) or replays it.
 */
export async function streamChat(opts: {
  sessionId: string;
  text: string;
  code: string;
  idempotencyKey: string;
  onEvent: (e: ChatEvent) => void;
  onRetry?: (attempt: number) => void;
  signal?: AbortSignal;
  maxAttempts?: number;
}): Promise<void> {
  const max = opts.maxAttempts ?? 6;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      const token = await getAccessToken();
      res = await fetch(`/api/sessions/${opts.sessionId}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "Idempotency-Key": opts.idempotencyKey,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ text: opts.text, code: opts.code }),
        signal: opts.signal,
        cache: "no-store",
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      if (attempt + 1 >= max) throw new ApiError(0, "network", "The connection dropped. Your prompt is safe; try again when you are back online.");
      opts.onRetry?.(attempt + 1);
      await sleep(Math.min(8000, 600 * 2 ** attempt));
      continue;
    }

    if (res.status === 409 && res.headers.get("x-idempotency-status") === "in_progress") {
      if (attempt + 1 >= max) throw new ApiError(409, "request_in_progress", "The assistant is still answering. Refresh in a moment.");
      opts.onRetry?.(attempt + 1);
      await sleep(1500);
      continue;
    }
    if (res.status >= 500 && attempt + 1 < max) {
      opts.onRetry?.(attempt + 1);
      await sleep(Math.min(8000, 600 * 2 ** attempt));
      continue;
    }
    if (!res.ok || !res.body) throw await toError(res);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        let idx: number;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const ev = parseBlock(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 2);
          if (!ev) continue;
          if (ev.event === "done" || ev.event === "error") finished = true;
          opts.onEvent(ev);
        }
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
    }
    if (finished) return;
    if (attempt + 1 >= max) throw new ApiError(0, "network", "The reply was interrupted. Try again.");
    opts.onRetry?.(attempt + 1);
    await sleep(Math.min(8000, 600 * 2 ** attempt));
  }
}
