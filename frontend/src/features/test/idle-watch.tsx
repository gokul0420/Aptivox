"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useConfig } from "@/lib/config";
import { fmtClock } from "@/lib/format";

/** Asks whether the candidate is still there after IDLE_PROMPT_SECONDS without input. */
export function IdleWatch({ active, onIdle, onReturn }: { active: boolean; onIdle: (seconds: number) => void; onReturn: (seconds: number) => void }) {
  const cfg = useConfig();
  const limit = (cfg?.idle_prompt_seconds ?? 120) * 1000;
  const last = useRef(Date.now());
  const idleSince = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [, force] = useState(0);
  const cb = useRef({ onIdle, onReturn });
  cb.current = { onIdle, onReturn };

  useEffect(() => {
    if (!active) return;
    const bump = () => {
      if (!idleSince.current) last.current = Date.now();
    };
    const events = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true, capture: true }));
    const id = window.setInterval(() => {
      if (!idleSince.current && Date.now() - last.current >= limit) {
        idleSince.current = last.current;
        setOpen(true);
        cb.current.onIdle(Math.round((Date.now() - last.current) / 1000));
      }
      if (idleSince.current) force((n) => n + 1);
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump, { capture: true }));
      window.clearInterval(id);
    };
  }, [active, limit]);

  const close = () => {
    const away = idleSince.current ? Math.round((Date.now() - idleSince.current) / 1000) : 0;
    idleSince.current = null;
    last.current = Date.now();
    setOpen(false);
    cb.current.onReturn(away);
  };

  const away = idleSince.current ? (Date.now() - idleSince.current) / 1000 : 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Are you still working?"
      description={`No activity for ${fmtClock(away)}. The timer keeps running.`}
      footer={
        <Button variant="primary" onClick={close} autoFocus>
          Continue the test
        </Button>
      }
    >
      <p className="text-base text-fg-muted">Idle time is recorded in the integrity log. Select continue to return to the test.</p>
    </Dialog>
  );
}
