"use client";

import { ArrowsOut, Camera, CheckCircle, Circle, Microphone, ShieldCheck, UserFocus, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Brand } from "@/components/shell/brand";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { cn } from "@/lib/cn";
import { fmtInt } from "@/lib/format";
import type { SessionState } from "@/types/api";
import { backgroundStats, loadFaceLandmarker, loadObjectDetector, sampleFaces } from "./vision";

type StepId = "consent" | "devices" | "mic" | "background" | "fullscreen";

const STEPS: { id: StepId; label: string; icon: typeof Camera }[] = [
  { id: "consent", label: "Consent", icon: ShieldCheck },
  { id: "devices", label: "Camera and microphone", icon: Camera },
  { id: "mic", label: "Microphone check", icon: Microphone },
  { id: "background", label: "Face and background", icon: UserFocus },
  { id: "fullscreen", label: "Full screen", icon: ArrowsOut },
];

interface Checks {
  camera_ok: boolean;
  mic_ok: boolean;
  mic_peak: number;
  background_ok: boolean;
  background_density: number;
  faces_detected: number;
  camera_label: string | null;
  mic_label: string | null;
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-base text-fail" role="alert">
      <WarningCircle size={16} className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function mediaError(err: unknown): string {
  const name = (err as DOMException)?.name;
  if (name === "NotAllowedError") return "Camera or microphone access was blocked. Allow both in the browser address bar, then try again.";
  if (name === "NotFoundError") return "No camera or microphone was found. Connect one and try again.";
  if (name === "NotReadableError") return "Another app is using the camera or microphone. Close it and try again.";
  return "The camera or microphone could not start. Try again.";
}

export function PreTest({ state, onReady }: { state: SessionState; onReady: (s: SessionState, stream: MediaStream) => void }) {
  const cfg = useConfig();
  const resume = state.phase === "coding" || state.phase === "debug";
  const steps = STEPS.filter((s) => (resume ? s.id === "devices" || s.id === "background" || s.id === "fullscreen" : true));
  const [step, setStep] = useState<StepId>(resume || state.consent_at ? "devices" : "consent");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState({ camera: false, microphone: false, recording: false });
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [level, setLevel] = useState(0);
  const [peak, setPeak] = useState(0);
  const [bg, setBg] = useState<{ faces: number; density: number; brightness: number } | null>(null);
  const [bgAttempts, setBgAttempts] = useState(0);
  const checks = useRef<Checks>({
    camera_ok: false,
    mic_ok: false,
    mic_peak: 0,
    background_ok: false,
    background_density: 0,
    faces_detected: 0,
    camera_label: null,
    mic_label: null,
  });
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (video.current && stream && video.current.srcObject !== stream) {
      video.current.srcObject = stream;
      void video.current.play().catch(() => undefined);
    }
  }, [stream, step]);

  // Warm the models while the candidate reads the consent text.
  useEffect(() => {
    if (!cfg) return;
    void loadFaceLandmarker(cfg.proctor).catch(() => undefined);
    void loadObjectDetector(cfg.proctor).catch(() => undefined);
  }, [cfg]);

  const index = steps.findIndex((s) => s.id === step);
  const go = (id: StepId) => {
    setError(null);
    setStep(id);
  };

  const submitConsent = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/sessions/${state.id}/consent`, { method: "POST", body: consent });
      go("devices");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Consent could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const startDevices = async () => {
    setBusy(true);
    setError(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: { echoCancellation: true, noiseSuppression: false },
      });
      stream?.getTracks().forEach((t) => t.stop());
      setStream(s);
      const v = s.getVideoTracks()[0];
      const a = s.getAudioTracks()[0];
      checks.current.camera_ok = Boolean(v && v.readyState === "live");
      checks.current.camera_label = v?.label ?? null;
      checks.current.mic_label = a?.label ?? null;
      if (!a) {
        setError("No microphone track was found.");
        return;
      }
      checks.current.mic_ok = resume;
      go(resume ? "background" : "mic");
    } catch (err) {
      setError(mediaError(err));
    } finally {
      setBusy(false);
    }
  };

  const micCheck = useCallback(async () => {
    if (!stream || !cfg) return;
    setBusy(true);
    setError(null);
    setPeak(0);
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    src.connect(an);
    const buf = new Float32Array(an.fftSize);
    let max = 0;
    const end = performance.now() + cfg.proctor.mic_check_seconds * 1000;
    await new Promise<void>((resolve) => {
      const tick = () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const x of buf) sum += x * x;
        const rms = Math.sqrt(sum / buf.length);
        max = Math.max(max, rms);
        setLevel(rms);
        if (performance.now() < end) requestAnimationFrame(tick);
        else resolve();
      };
      tick();
    });
    src.disconnect();
    void ctx.close();
    setLevel(0);
    setPeak(max);
    setBusy(false);
    checks.current.mic_peak = Math.min(1, max);
    if (max >= cfg.proctor.mic_min_level) {
      checks.current.mic_ok = true;
      go("background");
    } else {
      setError("We could not hear you. Speak a little louder or pick another microphone, then try again.");
    }
  }, [stream, cfg]);

  const backgroundCheck = async () => {
    if (!video.current || !cfg) return;
    setBusy(true);
    setError(null);
    try {
      const faces = await sampleFaces(video.current, cfg.proctor);
      const stats = backgroundStats(video.current) ?? { density: 0, brightness: 128 };
      setBg({ faces: faces.faces, ...stats });
      setBgAttempts((n) => n + 1);
      checks.current.faces_detected = faces.faces;
      checks.current.background_density = Math.min(1, stats.density);
      const busyBg = stats.density > cfg.proctor.background_max_edge_density;
      checks.current.background_ok = !busyBg && stats.brightness >= 40;
      if (faces.faces !== 1) setError(faces.faces === 0 ? "No face found. Sit facing the camera with your face fully visible." : "More than one face is visible. Only you should be in view.");
      else if (stats.brightness < 40) setError("The image is too dark. Add light in front of you.");
      else if (busyBg) setError("The background is busy. Face a plain wall if you can.");
      else go("fullscreen");
    } catch {
      setError("Face detection could not load. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const begin = async () => {
    if (!stream) return;
    setBusy(true);
    setError(null);
    const fsSupported = Boolean(document.documentElement.requestFullscreen);
    try {
      if (fsSupported && !document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch {
      setBusy(false);
      setError("Full screen was blocked. Select the button again and allow full screen.");
      return;
    }
    try {
      if (!resume) {
        await api(`/sessions/${state.id}/precheck`, {
          method: "POST",
          body: {
            ...checks.current,
            fullscreen_supported: fsSupported,
            user_agent: navigator.userAgent.slice(0, 400),
            screen: `${window.screen.width}x${window.screen.height}`,
          },
        });
      }
      const next = await api<SessionState>(`/sessions/${state.id}/begin`, { method: "POST" });
      onReady(next, stream);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The test could not start. Try again.");
      setBusy(false);
    }
  };

  const bgOverride = bg && bg.faces === 1 && bg.brightness >= 40 && bgAttempts >= 2;
  const minutes = state.time_limit_minutes;

  return (
    <main id="main" className="min-h-dvh bg-bg pb-safe-4 pl-safe-4 pr-safe-4 pt-safe">
      <div className="mx-auto flex max-w-page flex-col gap-8 py-8">
        <header className="flex items-center gap-3">
          <Brand />
          <span className="text-sm text-fg-muted">{resume ? "Resume your test" : "Before you start"}</span>
        </header>
        <div className="grid gap-8 md:grid-cols-[232px_1fr]">
          <ol className="flex flex-col gap-1" aria-label="Pre-test steps">
            {steps.map((s, i) => {
              const done = i < index;
              const current = s.id === step;
              return (
                <li key={s.id} aria-current={current ? "step" : undefined} className={cn("flex h-tap items-center gap-3 rounded-control px-3 text-base", current ? "bg-surface-3 text-fg" : done ? "text-fg" : "text-fg-muted")}>
                  {done ? <CheckCircle size={18} weight="fill" className="text-pass" /> : current ? <s.icon size={18} /> : <Circle size={18} />}
                  {s.label}
                </li>
              );
            })}
          </ol>

          <section className="tile flex flex-col gap-6 px-6 py-6" aria-live="polite">
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-medium text-fg">{state.challenge.title}</h1>
              <p className="text-base text-fg-muted">
                {minutes} minutes, {fmtInt(state.tokens.budget)} AI tokens, {state.challenge.public_tests.length} public and {state.challenge.hidden_test_count} hidden tests.
              </p>
            </div>

            {step === "consent" ? (
              <div className="flex max-w-prose flex-col gap-4 text-base text-fg">
                <p>This test is proctored. Read what is collected before you continue.</p>
                <dl className="flex flex-col gap-3">
                  <div>
                    <dt className="font-medium">Recorded</dt>
                    <dd className="text-fg-muted">Your camera video and microphone audio from start to submission, stored in a private bucket.</dd>
                  </div>
                  <div>
                    <dt className="font-medium">Detected in your browser</dt>
                    <dd className="text-fg-muted">
                      Face missing, more than one face, looking away, phones, books, other screens, other people, switching tabs, leaving full screen and large pastes. Each flagged moment saves a small snapshot.
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium">How it is used</dt>
                    <dd className="text-fg-muted">
                      Only reviewers see the recording and flags, next to your score. Flags never end your test automatically and do not change your score on their own.
                    </dd>
                  </div>
                </dl>
                <fieldset className="flex flex-col gap-2">
                  <legend className="sr-only">Consent</legend>
                  {(
                    [
                      ["camera", "I allow camera access for the whole test."],
                      ["microphone", "I allow microphone access for the whole test."],
                      ["recording", "I agree to the recording and the flagged-moment snapshots described above."],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex min-h-tap cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={consent[key]}
                        onChange={(e) => setConsent((c) => ({ ...c, [key]: e.target.checked }))}
                        className="h-4 w-4 accent-accent"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </fieldset>
                <div>
                  <Button variant="primary" size="lg" onClick={submitConsent} loading={busy} disabled={!consent.camera || !consent.microphone || !consent.recording}>
                    I agree, continue
                  </Button>
                </div>
              </div>
            ) : null}

            {step !== "consent" ? (
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="relative aspect-video overflow-hidden rounded-card bg-surface-1">
                  <video ref={video} muted playsInline autoPlay className="h-full w-full -scale-x-100 object-cover" aria-label="Your camera preview" />
                  {!stream ? (
                    <div className="absolute inset-0 flex items-center justify-center text-base text-fg-muted">
                      <Camera size={20} className="mr-2" /> Camera is off
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-col gap-4">
                  {step === "devices" ? (
                    <>
                      <p className="text-base text-fg">Your browser will ask for camera and microphone access. Choose Allow for both.</p>
                      <div>
                        <Button variant="primary" size="lg" onClick={startDevices} loading={busy}>
                          Turn on camera and microphone
                        </Button>
                      </div>
                    </>
                  ) : null}

                  {step === "mic" ? (
                    <>
                      <p className="text-base text-fg">
                        Select the button and say &ldquo;testing, one, two, three&rdquo;. The check listens for {cfg?.proctor.mic_check_seconds ?? 3} seconds.
                      </p>
                      <div className="flex h-3 w-full gap-px" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={Math.round(level * 100) / 100}>
                        {Array.from({ length: 24 }, (_, i) => (
                          <span key={i} className={cn("h-full flex-1", i / 24 < Math.min(1, level * 6) ? "bg-accent" : "bg-surface-4")} />
                        ))}
                      </div>
                      {peak ? <p className="num text-sm text-fg-muted">Peak level {(peak * 100).toFixed(1)}</p> : null}
                      <div>
                        <Button variant="primary" size="lg" onClick={micCheck} loading={busy}>
                          {busy ? "Listening" : peak ? "Try again" : "Start microphone check"}
                        </Button>
                      </div>
                    </>
                  ) : null}

                  {step === "background" ? (
                    <>
                      <p className="text-base text-fg">Sit centered with your face fully visible, good light in front of you, and nobody else in view.</p>
                      {bg ? (
                        <dl className="grid grid-cols-3 gap-3 text-sm">
                          <div>
                            <dt className="text-fg-muted">Faces</dt>
                            <dd className={cn("num text-md", bg.faces === 1 ? "text-pass" : "text-fail")}>{bg.faces}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-muted">Light</dt>
                            <dd className={cn("text-md", bg.brightness >= 40 ? "text-pass" : "text-fail")}>{bg.brightness >= 40 ? "Good" : "Too dark"}</dd>
                          </div>
                          <div>
                            <dt className="text-fg-muted">Background</dt>
                            <dd className={cn("text-md", bg.density <= (cfg?.proctor.background_max_edge_density ?? 1) ? "text-pass" : "text-warn")}>
                              {bg.density <= (cfg?.proctor.background_max_edge_density ?? 1) ? "Plain" : "Busy"}
                            </dd>
                          </div>
                        </dl>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <Button variant="primary" size="lg" onClick={backgroundCheck} loading={busy}>
                          {bg ? "Check again" : "Check face and background"}
                        </Button>
                        {bgOverride ? (
                          <Button variant="secondary" size="lg" onClick={() => go("fullscreen")}>
                            Continue with this background
                          </Button>
                        ) : null}
                      </div>
                    </>
                  ) : null}

                  {step === "fullscreen" ? (
                    <>
                      <p className="text-base text-fg">
                        The test runs in full screen. Leaving full screen or switching tabs is logged. The timer starts when you select the button.
                      </p>
                      <div>
                        <Button variant="primary" size="lg" icon={<ArrowsOut size={16} />} onClick={begin} loading={busy}>
                          {resume ? "Enter full screen and resume" : "Enter full screen and start"}
                        </Button>
                      </div>
                    </>
                  ) : null}

                  {busy && step === "background" ? (
                    <p className="flex items-center gap-2 text-sm text-fg-muted">
                      <Spinner size={14} /> Checking the camera image
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}

            {error ? <Problem>{error}</Problem> : null}
          </section>
        </div>
      </div>
    </main>
  );
}
