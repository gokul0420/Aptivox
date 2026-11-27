"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api } from "@/lib/api";
import type { SessionState } from "@/types/api";
import { PreTest } from "@/features/proctor/pretest";
import { ProctoredRoom } from "@/features/proctor/proctored-room";

export function TestEntry({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const q = useQuery({
    queryKey: ["session", sessionId],
    queryFn: () => api<SessionState>(`/sessions/${sessionId}/state`),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [room, setRoom] = useState<{ state: SessionState; stream: MediaStream } | null>(null);

  const closed = q.data && (q.data.phase === "scoring" || q.data.phase === "completed");
  useEffect(() => {
    if (closed) router.replace(`/candidate/report/${sessionId}`);
  }, [closed, router, sessionId]);

  if (q.isPending || closed) {
    return (
      <main id="main" className="flex h-dvh items-center justify-center">
        <Spinner size={20} />
      </main>
    );
  }
  if (q.isError) {
    const err = q.error instanceof ApiError ? q.error : null;
    return (
      <main id="main" className="flex h-dvh flex-col items-center justify-center gap-4 px-4">
        <p className="text-md text-fg">{err?.message ?? "This test could not be loaded."}</p>
        <Button onClick={() => router.replace("/candidate")}>Back to dashboard</Button>
      </main>
    );
  }
  if (!room) {
    return <PreTest state={q.data} onReady={(state, stream) => setRoom({ state, stream })} />;
  }
  return <ProctoredRoom state={room.state} stream={room.stream} />;
}
