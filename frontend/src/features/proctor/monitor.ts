"use client";

import type { ProctorConfig } from "@/types/config";
import { loadFaceLandmarker, loadObjectDetector, readFaces } from "./vision";

export type VisionEvent = "face_missing" | "multiple_faces" | "gaze_away" | "phone_detected" | "book_detected" | "device_detected" | "extra_person";

export interface LiveState {
  status: "loading" | "ok" | "warn" | "error";
  faces: number;
  away: boolean;
  objects: string[];
  message: string | null;
}

interface Rule {
  hits: number;
  firing: boolean;
  lastFired: number;
}

const DEVICE_CLASSES = new Set(["laptop", "tv"]);

/**
 * Runs face checks every interval and object checks on a slower interval. A condition must hold
 * for the confirm-frame count before an event fires, fires once per episode, and then cools down.
 */
export class ProctorMonitor {
  private rules = new Map<VisionEvent, Rule>();
  private faceTimer: number | undefined;
  private objectTimer: number | undefined;
  private awaySince: number | null = null;
  private busy = false;
  private stopped = false;
  state: LiveState = { status: "loading", faces: 0, away: false, objects: [], message: null };

  constructor(
    private video: HTMLVideoElement,
    private cfg: ProctorConfig,
    private onEvent: (type: VisionEvent, info: { confidence?: number; details: Record<string, unknown> }) => void,
    private onState: (s: LiveState) => void,
  ) {}

  async start() {
    try {
      const face = await loadFaceLandmarker(this.cfg);
      if (this.stopped) return;
      this.faceTimer = window.setInterval(() => {
        if (this.video.readyState < 2 || document.visibilityState === "hidden") return;
        try {
          this.onFaces(readFaces(face.detectForVideo(this.video, performance.now())));
        } catch {
          /* a dropped frame is not an event */
        }
      }, this.cfg.interval_ms);
      this.update({ status: "ok", message: null });
    } catch {
      this.update({ status: "error", message: "Face detection could not load. Recording continues." });
    }
    try {
      const coco = await loadObjectDetector(this.cfg);
      if (this.stopped) return;
      this.objectTimer = window.setInterval(async () => {
        if (this.busy || this.video.readyState < 2 || document.visibilityState === "hidden") return;
        this.busy = true;
        try {
          const preds = await coco.detect(this.video, 10, this.cfg.object_min_score);
          this.onObjects(preds.map((p) => ({ cls: p.class, score: p.score })));
        } catch {
          /* ignore a failed frame */
        } finally {
          this.busy = false;
        }
      }, this.cfg.object_interval_ms);
    } catch {
      /* object detection is optional; face checks keep running */
    }
  }

  stop() {
    this.stopped = true;
    window.clearInterval(this.faceTimer);
    window.clearInterval(this.objectTimer);
  }

  private update(p: Partial<LiveState>) {
    this.state = { ...this.state, ...p };
    this.onState(this.state);
  }

  private rule(key: VisionEvent): Rule {
    let r = this.rules.get(key);
    if (!r) {
      r = { hits: 0, firing: false, lastFired: 0 };
      this.rules.set(key, r);
    }
    return r;
  }

  private check(key: VisionEvent, active: boolean, frames: number, info: { confidence?: number; details: Record<string, unknown> }) {
    const r = this.rule(key);
    if (!active) {
      r.hits = 0;
      r.firing = false;
      return;
    }
    r.hits++;
    const now = Date.now();
    if (r.hits >= frames && !r.firing && now - r.lastFired >= this.cfg.cooldown_seconds * 1000) {
      r.firing = true;
      r.lastFired = now;
      this.onEvent(key, info);
    }
  }

  private onFaces(f: { faces: number; yaw: number | null; pitch: number | null }) {
    const frames = this.cfg.confirm_frames;
    this.check("face_missing", f.faces === 0, frames, { details: {} });
    this.check("multiple_faces", f.faces > 1, frames, { details: { faces: f.faces } });

    const away = f.faces === 1 && f.yaw !== null && f.pitch !== null && (Math.abs(f.yaw) > this.cfg.gaze_yaw_degrees || Math.abs(f.pitch) > this.cfg.gaze_pitch_degrees);
    const now = Date.now();
    if (away) this.awaySince ??= now;
    else this.awaySince = null;
    const awayLong = this.awaySince !== null && now - this.awaySince >= this.cfg.gaze_away_seconds * 1000;
    this.check("gaze_away", awayLong, 1, {
      details: { yaw: Math.round(f.yaw ?? 0), pitch: Math.round(f.pitch ?? 0), seconds: this.awaySince ? Math.round((now - this.awaySince) / 1000) : 0 },
    });

    const message = f.faces === 0 ? "Face not visible" : f.faces > 1 ? "More than one face" : awayLong ? "Looking away" : null;
    this.update({ faces: f.faces, away: awayLong, status: message ? "warn" : this.state.objects.length ? "warn" : "ok", message: message ?? this.state.message });
  }

  private onObjects(preds: { cls: string; score: number }[]) {
    // Object checks run less often, so they confirm over a third of the face confirm frames.
    const frames = Math.max(1, Math.round(this.cfg.confirm_frames / 3));
    const best = (pred: (c: string) => boolean) => preds.filter((p) => pred(p.cls)).sort((a, b) => b.score - a.score)[0];
    const phone = best((c) => c === "cell phone");
    const book = best((c) => c === "book");
    const device = best((c) => DEVICE_CLASSES.has(c));
    const persons = preds.filter((p) => p.cls === "person").length;
    this.check("phone_detected", Boolean(phone), frames, { confidence: phone?.score, details: { object: "cell phone" } });
    this.check("book_detected", Boolean(book), frames, { confidence: book?.score, details: { object: "book" } });
    this.check("device_detected", Boolean(device), frames, { confidence: device?.score, details: { object: device?.cls } });
    this.check("extra_person", persons >= 2, frames, { details: { persons } });
    const objects = [phone && "phone", book && "book", device && device.cls, persons >= 2 && "another person"].filter(Boolean) as string[];
    this.update({ objects, status: objects.length || this.state.message ? "warn" : "ok", message: objects.length ? `Detected: ${objects.join(", ")}` : this.state.faces === 1 && !this.state.away ? null : this.state.message });
  }
}
