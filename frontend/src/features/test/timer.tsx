"use client";

import { Timer as TimerIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { fmtClock } from "@/lib/format";
import { useRoom } from "./store";

/** Countdown corrected by the server clock offset. Calls onExpire once when it reaches zero. */
export function Timer({ onExpire }: { onExpire: () => void }) {
  const deadline = useRoom((s) => s.deadlineMs);
  const offset = useRoom((s) => s.clockOffsetMs);
  const phase = useRoom((s) => s.phase);
  const [left, setLeft] = useState<number | null>(null);
  const fired = useRef(false);
  const [announce, setAnnounce] = useState("");
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  useEffect(() => {
    if (!deadline) return;
    const tick = () => {
      const secs = (deadline - (Date.now() + offset)) / 1000;
      setLeft(secs);
      const whole = Math.ceil(secs);
      if (whole === 300) setAnnounce("5 minutes left");
      if (whole === 60) setAnnounce("1 minute left");
      if (secs <= 0 && !fired.current && (phase === "coding" || phase === "debug")) {
        fired.current = true;
        expireRef.current();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [deadline, offset, phase]);

  if (left === null) return null;
  const tone = left <= 60 ? "text-fail" : left <= 300 ? "text-warn" : "text-fg";
  return (
    <div className={cn("inline-flex items-center gap-2", tone)}>
      <TimerIcon size={16} />
      <span className="num text-md" aria-label={`Time left ${fmtClock(left)}`}>
        {fmtClock(left)}
      </span>
      <span className="sr-only" aria-live="assertive">
        {announce}
      </span>
    </div>
  );
}
