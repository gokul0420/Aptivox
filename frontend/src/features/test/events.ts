"use client";

import { ApiError, api, newIdempotencyKey } from "@/lib/api";

export type Severity = "low" | "medium" | "high";

export interface ClientEvent {
  type: string;
  severity?: Severity;
  confidence?: number;
  details?: Record<string, unknown>;
  snapshot_path?: string | null;
  snapshot_blurhash?: string | null;
  offset_ms?: number | null;
}

interface Queued {
  key: string;
  body: ClientEvent & { client_ts: string };
}

const storeKey = (sid: string) => `events:${sid}`;
const flushing = new Set<string>();

function read(sid: string): Queued[] {
  try {
    return JSON.parse(localStorage.getItem(storeKey(sid)) ?? "[]") as Queued[];
  } catch {
    return [];
  }
}

function write(sid: string, q: Queued[]) {
  try {
    localStorage.setItem(storeKey(sid), JSON.stringify(q.slice(-200)));
  } catch {
    /* storage unavailable */
  }
}

/**
 * Integrity and proctoring events go through a persistent outbox. Each event keeps its
 * Idempotency-Key across retries, so an event sent while offline is recorded exactly once.
 */
export function logEvent(sid: string, ev: ClientEvent) {
  const q = read(sid);
  q.push({ key: newIdempotencyKey(), body: { ...ev, client_ts: new Date().toISOString() } });
  write(sid, q);
  void flushEvents(sid);
}

export async function flushEvents(sid: string) {
  if (flushing.has(sid)) return;
  flushing.add(sid);
  try {
    for (;;) {
      const q = read(sid);
      const next = q[0];
      if (!next) return;
      try {
        await api(`/sessions/${sid}/events`, { method: "POST", body: next.body, idempotencyKey: next.key, retries: 1 });
      } catch (err) {
        // Network trouble: keep the event and try again later. Rejected events are dropped.
        if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500 || err.status === 429) return;
      }
      write(sid, read(sid).filter((x) => x.key !== next.key));
    }
  } finally {
    flushing.delete(sid);
  }
}

export function installEventFlush(sid: string): () => void {
  const on = () => void flushEvents(sid);
  window.addEventListener("online", on);
  const id = window.setInterval(on, 15000);
  void flushEvents(sid);
  return () => {
    window.removeEventListener("online", on);
    window.clearInterval(id);
  };
}
