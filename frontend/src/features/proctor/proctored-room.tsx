"use client";

import { ArrowsOut, VideoCamera, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useConfig } from "@/lib/config";
import type { Phase, SessionState } from "@/types/api";
import { logEvent, type ClientEvent } from "@/features/test/events";
import { TestRoom } from "@/features/test/test-room";
import { ProctorMonitor, type LiveState, type VisionEvent } from "./monitor";
import { ChunkRecorder } from "./recorder";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { snapshot } from "./vision";

const EVENT_COPY: Record<VisionEvent, string> = {
  face_missing: "Your face is not visible. Stay in view of the camera.",
  multiple_faces: "More than one face is visible.",
  gaze_away: "You looked away from the screen for a while.",
  phone_detected: "A phone was detected in view.",
  book_detected: "A book or notes were detected in view.",
  device_detected: "Another screen or device was detected in view.",
  extra_person: "Another person was detected in view.",
};

async function uploadSnapshot(sessionId: string, video: HTMLVideoElement, maxKb: number) {
  const shot = await snapshot(video, maxKb);
  if (!shot) return { snapshot_path: null, snapshot_blurhash: null };
  try {
    const signed = await api<{ bucket: string; path: string; token: string }>(`/sessions/${sessionId}/uploads`, {
      method: "POST",
      body: { kind: "snapshot", extension: "jpg" },
      retries: 1,
    });
    const { error } = await supabaseBrowser().storage.from(signed.bucket).uploadToSignedUrl(signed.path, signed.token, shot.blob, { contentType: "image/jpeg" });
    if (error) throw error;
    return { snapshot_path: signed.path, snapshot_blurhash: shot.blurhash };
  } catch {
    return { snapshot_path: null, snapshot_blurhash: shot.blurhash };
  }
}

function useBrowserSignals(sessionId: string, active: boolean, pasteLimit: number) {
  useEffect(() => {
    if (!active) return;
    const log = (ev: ClientEvent) => logEvent(sessionId, ev);
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt) {
        log({ type: "tab_hidden", details: { seconds: Math.round((Date.now() - hiddenAt) / 1000) } });
        hiddenAt = 0;
      }
    };
    let blurAt = 0;
    const onBlur = () => (blurAt = Date.now());
    const onFocus = () => {
      if (blurAt && document.visibilityState === "visible") {
        const secs = Math.round((Date.now() - blurAt) / 1000);
        if (secs >= 2) log({ type: "window_blur", details: { seconds: secs } });
      }
      blurAt = 0;
    };
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text") ?? "";
      if (text.length >= pasteLimit) log({ type: "paste_large", details: { chars: text.length, lines: text.split("\n").length } });
    };
    const onCopy = () => {
      const sel = window.getSelection()?.toString() ?? "";
      if (sel.length >= pasteLimit) log({ type: "copy", details: { chars: sel.length } });
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("copy", onCopy, true);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("paste", onPaste, true);
      document.removeEventListener("copy", onCopy, true);
    };
  }, [sessionId, active, pasteLimit]);
}

function useFullscreen(sessionId: string, active: boolean) {
  const [inFs, setInFs] = useState(true);
  useEffect(() => {
    if (!active || !document.documentElement.requestFullscreen) return;
    let leftAt = 0;
    const onChange = () => {
      const now = Boolean(document.fullscreenElement);
      setInFs(now);
      if (!now) leftAt = Date.now();
      else if (leftAt) {
        logEvent(sessionId, { type: "fullscreen_exit", details: { seconds: Math.round((Date.now() - leftAt) / 1000) } });
        leftAt = 0;
      }
    };
    setInFs(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [sessionId, active]);
  return inFs;
}

function ProctorBadge({ live, stream, recording }: { live: LiveState; stream: MediaStream; recording: boolean }) {
  const tone = live.status === "warn" ? "warn" : live.status === "error" ? "fail" : live.status === "loading" ? "neutral" : "pass";
  const attach = useCallback(
    (el: HTMLVideoElement | null) => {
      if (el && el.srcObject !== stream) {
        el.srcObject = stream;
        void el.play().catch(() => undefined);
      }
    },
    [stream],
  );
  return (
    <div className="flex items-center gap-2" title={live.message ?? "Proctoring is on"}>
      <video ref={attach} muted playsInline autoPlay className="h-8 w-12 rounded-control bg-surface-3 object-cover -scale-x-100" aria-hidden />
      <span className="hidden items-center gap-1 text-sm text-fg-muted xl:inline-flex" role="status">
        <StatusDot tone={tone} />
        {live.message ?? (recording ? "Recording" : "Proctoring on")}
      </span>
      <span className="sr-only" aria-live="polite">
        {live.message ?? ""}
      </span>
    </div>
  );
}

export function ProctoredRoom({ state, stream }: { state: SessionState; stream: MediaStream }) {
  const cfg = useConfig();
  const [phase, setPhase] = useState<Phase>(state.phase);
  const [live, setLive] = useState<LiveState>({ status: "loading", faces: 0, away: false, objects: [], message: null });
  const [cameraLost, setCameraLost] = useState(false);
  const [recording, setRecording] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const recorder = useRef<ChunkRecorder | null>(null);
  const monitor = useRef<ProctorMonitor | null>(null);
  const active = phase === "coding" || phase === "debug";
  const sessionId = state.id;

  useBrowserSignals(sessionId, active, cfg?.proctor.paste_alert_chars ?? 200);
  const inFullscreen = useFullscreen(sessionId, active);

  const onVision = useCallback(
    async (type: VisionEvent, info: { confidence?: number; details: Record<string, unknown> }) => {
      toast.error("Proctoring notice", EVENT_COPY[type]);
      const video = videoRef.current;
      const snap = video && cfg ? await uploadSnapshot(sessionId, video, cfg.proctor.snapshot_max_kb) : { snapshot_path: null, snapshot_blurhash: null };
      logEvent(sessionId, { type, confidence: info.confidence, details: info.details, ...snap });
    },
    [cfg, sessionId],
  );

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !cfg) return;
    v.srcObject = stream;
    void v.play().catch(() => undefined);
    if (!active) return;

    const m = new ProctorMonitor(v, cfg.proctor, (t, i) => void onVision(t, i), setLive);
    monitor.current = m;
    void m.start();

    const r = new ChunkRecorder(stream, {
      sessionId,
      segment: state.recording_segment,
      chunkSeconds: cfg.recording.chunk_seconds,
      videoBitsPerSecond: cfg.recording.video_bits_per_second,
      onError: (msg) => logEvent(sessionId, { type: "recording_error", details: { message: msg } }),
    });
    recorder.current = r;
    r.start();
    setRecording(true);

    const lost = () => {
      setCameraLost(true);
      logEvent(sessionId, { type: "camera_lost", details: {} });
    };
    const muted = () => logEvent(sessionId, { type: "mic_muted", details: {} });
    const vt = stream.getVideoTracks()[0];
    const at = stream.getAudioTracks()[0];
    vt?.addEventListener("ended", lost);
    at?.addEventListener("ended", muted);

    return () => {
      m.stop();
      vt?.removeEventListener("ended", lost);
      at?.removeEventListener("ended", muted);
      void r.stop().finally(() => setRecording(false));
    };
  }, [active, cfg, stream, sessionId, state.recording_segment, onVision]);

  // After submission: stop the camera and leave full screen.
  useEffect(() => {
    if (active) return;
    const t = window.setTimeout(() => {
      stream.getTracks().forEach((tr) => tr.stop());
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [active, stream]);

  return (
    <>
      {/* Detection reads frames from this element; it stays mounted for the whole session. */}
      <video ref={videoRef} muted playsInline autoPlay className="sr-only" aria-hidden />
      <TestRoom initial={state} onPhaseChange={setPhase} proctorSlot={<ProctorBadge live={live} stream={stream} recording={recording} />} />
      {active && (!inFullscreen || cameraLost) ? (
        <div className="fixed inset-0 z-overlay flex items-center justify-center bg-black/80 pl-safe-4 pr-safe-4" role="alertdialog" aria-modal="true" aria-labelledby="guard-title">
          <div className="floating-layer flex max-w-dialog flex-col gap-4 rounded-card px-6 py-6">
            <h2 id="guard-title" className="flex items-center gap-2 text-lg font-medium text-fg">
              {cameraLost ? <VideoCamera size={20} className="text-fail" /> : <WarningCircle size={20} className="text-warn" />}
              {cameraLost ? "Your camera disconnected" : "You left full screen"}
            </h2>
            <p className="text-base text-fg-muted">
              {cameraLost
                ? "Reconnect the camera to continue. Your work is saved and the timer keeps running."
                : "The test continues, and the time outside full screen is logged. Return to full screen to keep working."}
            </p>
            <div>
              {cameraLost ? (
                <Button variant="primary" size="lg" onClick={() => window.location.reload()}>
                  Reconnect camera
                </Button>
              ) : (
                <Button variant="primary" size="lg" icon={<ArrowsOut size={16} />} autoFocus onClick={() => void document.documentElement.requestFullscreen().catch(() => undefined)}>
                  Return to full screen
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
