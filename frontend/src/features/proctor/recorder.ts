"use client";

import { api } from "@/lib/api";
import { supabaseBrowser } from "@/lib/supabase/browser";

const TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];

export function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

interface Chunk {
  index: number;
  blob: Blob;
  startedMs: number;
  durationMs: number;
  attempts: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Records camera and microphone in self-contained chunks: the recorder restarts every chunk so each
 * file has its own header and plays on its own. Chunks upload in order through signed URLs and retry.
 */
export class ChunkRecorder {
  private mr: MediaRecorder | null = null;
  private timer: number | undefined;
  private index = 0;
  private stopped = false;
  private queue: Chunk[] = [];
  private uploading = false;
  private segmentStart = 0;
  private segmentStartedAt = new Date();
  private chunkStart = 0;
  private mime: string;
  private ext: "webm" | "mp4";
  private drained: (() => void) | null = null;

  constructor(
    private stream: MediaStream,
    private opts: { sessionId: string; segment: number; chunkSeconds: number; videoBitsPerSecond: number; onError: (msg: string) => void },
  ) {
    this.mime = pickMimeType() ?? "";
    this.ext = this.mime.includes("mp4") ? "mp4" : "webm";
  }

  start() {
    if (typeof MediaRecorder === "undefined") {
      this.opts.onError("This browser cannot record video.");
      return;
    }
    this.segmentStart = performance.now();
    this.segmentStartedAt = new Date();
    this.next();
    window.addEventListener("online", this.kick);
  }

  private kick = () => void this.pump();

  private next() {
    if (this.stopped) return;
    const parts: Blob[] = [];
    let mr: MediaRecorder;
    try {
      mr = new MediaRecorder(this.stream, {
        ...(this.mime ? { mimeType: this.mime } : {}),
        videoBitsPerSecond: this.opts.videoBitsPerSecond,
        audioBitsPerSecond: 32_000,
      });
    } catch {
      this.opts.onError("Recording could not start.");
      return;
    }
    this.mr = mr;
    const startedAt = performance.now();
    this.chunkStart = startedAt;
    mr.ondataavailable = (e) => e.data.size && parts.push(e.data);
    mr.onstop = () => {
      const ended = performance.now();
      if (parts.length) {
        this.queue.push({
          index: this.index++,
          blob: new Blob(parts, { type: this.mime || "video/webm" }),
          startedMs: Math.round(startedAt - this.segmentStart),
          durationMs: Math.round(ended - startedAt),
          attempts: 0,
        });
        void this.pump();
      }
      this.next();
    };
    mr.start();
    this.timer = window.setTimeout(() => mr.state !== "inactive" && mr.stop(), this.opts.chunkSeconds * 1000);
  }

  private async upload(c: Chunk) {
    const { sessionId, segment } = this.opts;
    const signed = await api<{ bucket: string; path: string; token: string }>(`/sessions/${sessionId}/uploads`, {
      method: "POST",
      body: { kind: "recording", segment, chunk_index: c.index, extension: this.ext },
      retries: 1,
    });
    const { error } = await supabaseBrowser()
      .storage.from(signed.bucket)
      .uploadToSignedUrl(signed.path, signed.token, c.blob, { contentType: c.blob.type, upsert: true });
    if (error) throw error;
    await api(`/sessions/${sessionId}/recordings`, {
      method: "POST",
      body: {
        segment,
        chunk_index: c.index,
        path: signed.path,
        bytes: c.blob.size,
        started_ms: c.startedMs,
        duration_ms: c.durationMs,
        mime_type: c.blob.type,
        segment_started_at: this.segmentStartedAt.toISOString(),
      },
      retries: 2,
    });
  }

  private async pump() {
    if (this.uploading) return;
    this.uploading = true;
    try {
      while (this.queue.length) {
        const c = this.queue[0];
        try {
          await this.upload(c);
          this.queue.shift();
        } catch {
          c.attempts++;
          if (!navigator.onLine) return;
          if (c.attempts >= 5) {
            this.opts.onError(`A recording chunk failed to upload after ${c.attempts} attempts. It will retry.`);
            c.attempts = 0;
            await sleep(15_000);
          } else {
            await sleep(1000 * 2 ** c.attempts);
          }
        }
      }
    } finally {
      this.uploading = false;
      if (!this.queue.length && this.drained) this.drained();
    }
  }

  /** Stops recording and waits up to timeoutMs for queued chunks to finish uploading. */
  async stop(timeoutMs = 20_000): Promise<void> {
    this.stopped = true;
    window.clearTimeout(this.timer);
    window.removeEventListener("online", this.kick);
    if (this.mr && this.mr.state !== "inactive") {
      await new Promise<void>((resolve) => {
        const mr = this.mr!;
        const prev = mr.onstop;
        mr.onstop = (e) => {
          prev?.call(mr, e);
          resolve();
        };
        mr.stop();
      });
    }
    if (!this.queue.length) return;
    await Promise.race([new Promise<void>((r) => (this.drained = r)), sleep(timeoutMs)]);
  }

  get pending(): number {
    return this.queue.length;
  }
}
