"use client";

import { Play } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BlurImage } from "@/components/ui/blur-image";
import { Button } from "@/components/ui/button";
import { Status, type Tone } from "@/components/ui/status";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { fmtClock, fmtPercent } from "@/lib/format";
import type { ProctorEventRecord, RecordingSegment } from "@/types/api";

export const EVENT_LABEL: Record<string, string> = {
  face_missing: "Face not visible",
  multiple_faces: "More than one face",
  gaze_away: "Looking away",
  phone_detected: "Phone detected",
  book_detected: "Book detected",
  device_detected: "Other device detected",
  extra_person: "Another person in view",
  tab_hidden: "Switched tab or app",
  window_blur: "Window lost focus",
  fullscreen_exit: "Left full screen",
  paste_large: "Large paste",
  copy: "Copied text",
  idle: "Idle",
  idle_return: "Returned from idle",
  camera_lost: "Camera stopped",
  mic_muted: "Microphone muted",
  recording_error: "Recording error",
};

const SEVERITY_TONE: Record<ProctorEventRecord["severity"], Tone> = { low: "neutral", medium: "warn", high: "fail" };
const MARKER: Record<ProctorEventRecord["severity"], string> = { low: "bg-fg-muted", medium: "bg-warn", high: "bg-fail" };

function detailText(e: ProctorEventRecord): string {
  const d = e.details ?? {};
  const parts: string[] = [];
  if (typeof d.seconds === "number") parts.push(`${d.seconds} s`);
  if (typeof d.chars === "number") parts.push(`${d.chars} characters`);
  if (typeof d.faces === "number") parts.push(`${d.faces} faces`);
  if (typeof d.object === "string") parts.push(d.object);
  if (e.confidence !== null) parts.push(`confidence ${fmtPercent(e.confidence * 100)}`);
  if (e.occurrence > 1) parts.push(`occurrence ${e.occurrence}`);
  return parts.join(", ");
}

function segmentFor(e: ProctorEventRecord, segments: RecordingSegment[]): { seg: RecordingSegment; seconds: number } | null {
  const at = new Date(e.created_at).getTime();
  let best: { seg: RecordingSegment; seconds: number } | null = null;
  for (const seg of segments) {
    if (!seg.started_at) continue;
    const start = new Date(seg.started_at).getTime();
    const seconds = (at - start) / 1000;
    if (seconds >= 0 && seconds <= seg.duration_ms / 1000 + 5 && (!best || seconds < best.seconds)) best = { seg, seconds };
  }
  return best;
}

/** Recording chunks are one continuous WebM stream per segment, so they are joined before playback. */
function SegmentPlayer({ seg, seek }: { seg: RecordingSegment; seek: { seconds: number; nonce: number } | null }) {
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const pendingSeek = useRef<number | null>(null);

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  async function load() {
    if (seg.chunks.some((c) => !c.url)) {
      setState("error");
      setMessage("Some chunks of this recording could not be signed for playback.");
      return;
    }
    setState("loading");
    try {
      const parts: ArrayBuffer[] = [];
      for (const c of [...seg.chunks].sort((a, b) => a.index - b.index)) {
        const res = await fetch(c.url!);
        if (!res.ok) throw new Error(`Chunk ${c.index} returned ${res.status}`);
        parts.push(await res.arrayBuffer());
      }
      setUrl(URL.createObjectURL(new Blob(parts, { type: seg.mime_type })));
      setState("ready");
    } catch (err) {
      setState("error");
      setMessage((err as Error).message);
    }
  }

  useEffect(() => {
    if (!seek) return;
    if (state === "ready" && video.current) {
      video.current.currentTime = Math.max(0, seek.seconds - 2);
      void video.current.play().catch(() => undefined);
    } else {
      pendingSeek.current = seek.seconds;
      if (state === "idle") void load();
    }
  }, [seek?.nonce, state]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <span className="text-base text-fg">Segment {seg.segment + 1}</span>
        <span className="num text-sm text-fg-muted">
          {fmtClock(seg.duration_ms / 1000)}, {seg.chunks.length} chunks
        </span>
        {state === "idle" ? (
          <Button size="sm" className="ml-auto" icon={<Play size={14} aria-hidden />} onClick={load}>
            Load recording
          </Button>
        ) : null}
      </div>
      {state === "loading" ? <p className="text-sm text-fg-muted">Loading the recording.</p> : null}
      {state === "error" ? <p className="text-sm text-fail">{message ?? "The recording could not be loaded."}</p> : null}
      {url ? (
        <video
          ref={video}
          src={url}
          controls
          className="w-full rounded-control border border-line bg-black"
          onLoadedMetadata={(e) => {
            if (pendingSeek.current !== null) {
              e.currentTarget.currentTime = Math.max(0, pendingSeek.current - 2);
              pendingSeek.current = null;
            }
          }}
        >
          <track kind="captions" />
        </video>
      ) : null}
    </div>
  );
}

export function ProctorTimeline({
  events,
  recordings,
  startedAt,
  durationSeconds,
  synthetic,
}: {
  events: ProctorEventRecord[];
  recordings: RecordingSegment[];
  startedAt: string | null;
  durationSeconds: number;
  synthetic: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [seek, setSeek] = useState<{ segment: number; seconds: number; nonce: number } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const flagged = events.filter((e) => e.severity !== "low").length;
  const high = events.filter((e) => e.severity === "high").length;
  const byType = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) m.set(e.type, (m.get(e.type) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [events]);

  const offsetSeconds = (e: ProctorEventRecord) =>
    e.offset_ms !== null ? e.offset_ms / 1000 : startedAt ? (new Date(e.created_at).getTime() - new Date(startedAt).getTime()) / 1000 : 0;

  const select = (e: ProctorEventRecord) => {
    setSelected(e.id);
    listRef.current?.querySelector(`[data-event="${e.id}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const play = (e: ProctorEventRecord) => {
    const hit = segmentFor(e, recordings);
    if (hit) setSeek({ segment: hit.seg.segment, seconds: hit.seconds, nonce: Date.now() });
  };

  return (
    <Tile aria-labelledby="proctor-title">
      <TileHeader
        title={<span id="proctor-title">Proctoring</span>}
        as="h2"
        meta={`${events.length} events, ${flagged} flagged, ${high} high severity. Events are evidence for review; they never ended the test.`}
      />
      {events.length ? (
        <div className="flex flex-col gap-4 px-4 py-4">
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {byType.map(([type, n]) => (
              <span key={type} className="text-sm text-fg-muted">
                {EVENT_LABEL[type] ?? type} <span className="num text-fg">{n}</span>
              </span>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <div className="relative h-8 rounded-control border border-line bg-surface-1" role="group" aria-label="Event timeline">
              {events.map((e) => {
                const left = Math.min(100, Math.max(0, (offsetSeconds(e) / Math.max(1, durationSeconds)) * 100));
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => select(e)}
                    aria-label={`${EVENT_LABEL[e.type] ?? e.type} at ${fmtClock(offsetSeconds(e))}, ${e.severity} severity`}
                    title={`${EVENT_LABEL[e.type] ?? e.type} at ${fmtClock(offsetSeconds(e))}`}
                    className={cn(
                      "absolute top-1 h-6 w-1 -translate-x-1/2 rounded-full transition-tone hover:shadow-inset-hi",
                      MARKER[e.severity],
                      selected === e.id && "outline outline-2 outline-offset-2 outline-fg",
                    )}
                    style={{ left: `${left}%` }}
                  />
                );
              })}
            </div>
            <div className="num flex justify-between text-xs text-fg-muted">
              <span>0:00</span>
              <span>{fmtClock(durationSeconds)}</span>
            </div>
          </div>
          <ol ref={listRef} className="flex max-h-menu flex-col overflow-auto rounded-control border border-line" aria-label="Proctoring events">
            {events.map((e) => {
              const hit = segmentFor(e, recordings);
              return (
                <li
                  key={e.id}
                  data-event={e.id}
                  className={cn("flex flex-wrap items-center gap-3 border-b border-line px-3 py-2 last:border-b-0", selected === e.id && "bg-surface-4")}
                >
                  <span className="num w-12 text-sm text-fg-muted">{fmtClock(offsetSeconds(e))}</span>
                  <span className="min-w-0 flex-1 text-base text-fg">
                    {EVENT_LABEL[e.type] ?? e.type}
                    {detailText(e) ? <span className="ml-2 text-sm text-fg-muted">{detailText(e)}</span> : null}
                  </span>
                  <Status tone={SEVERITY_TONE[e.severity]} className="capitalize">
                    {e.severity}
                  </Status>
                  {e.snapshot_url ? (
                    <a
                      href={e.snapshot_url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open the snapshot from ${fmtClock(offsetSeconds(e))} in a new tab`}
                      className="tap block rounded-control transition-tone hover:shadow-inset-hi"
                    >
                      <BlurImage src={e.snapshot_url} hash={e.snapshot_blurhash} alt="" className="h-12 w-16 rounded-control" />
                    </a>
                  ) : e.snapshot_blurhash ? (
                    <span title="The snapshot upload did not finish. Only the preview was saved.">
                      <BlurImage src={null} hash={e.snapshot_blurhash} alt="" className="h-12 w-16 rounded-control" />
                    </span>
                  ) : null}
                  {hit ? (
                    <Button size="sm" variant="ghost" icon={<Play size={12} aria-hidden />} onClick={() => play(e)}>
                      Play from here
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ) : (
        <Empty title="No proctoring events" body="Nothing was flagged during this session." />
      )}
      <div className="flex flex-col gap-4 border-t border-line px-4 py-4">
        <h3 className="text-base font-medium text-fg">Recording</h3>
        {recordings.length ? (
          recordings.map((seg) => <SegmentPlayer key={seg.segment} seg={seg} seek={seek && seek.segment === seg.segment ? seek : null} />)
        ) : (
          <p className="text-base text-fg-muted">
            {synthetic ? "Synthetic demo sessions have no video." : "No recording was uploaded for this session."}
          </p>
        )}
      </div>
    </Tile>
  );
}
