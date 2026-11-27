"use client";

import { useCallback, useState } from "react";
import { toast } from "@/components/ui/toast";
import { ApiError, apiRaw } from "@/lib/api";

export type ExportState = { phase: "idle" } | { phase: "preparing" } | { phase: "downloading"; percent: number | null };

function filenameFrom(header: string | null): string {
  const match = header?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  return match ? decodeURIComponent(match[1]) : "assessment-results.xlsx";
}

/** Downloads the Excel export with a progress state, then names the file in a success toast. */
export function useExport() {
  const [state, setState] = useState<ExportState>({ phase: "idle" });

  const run = useCallback(async (challengeId: string | null) => {
    setState({ phase: "preparing" });
    try {
      const qs = challengeId ? `?challenge_id=${encodeURIComponent(challengeId)}` : "";
      const res = await apiRaw(`/reviewer/export.xlsx${qs}`, { retries: 1 });
      const filename = filenameFrom(res.headers.get("content-disposition"));
      const total = Number(res.headers.get("content-length")) || 0;
      setState({ phase: "downloading", percent: total ? 0 : null });

      const chunks: Uint8Array[] = [];
      if (res.body) {
        const reader = res.body.getReader();
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          if (total) setState({ phase: "downloading", percent: Math.min(100, Math.round((received / total) * 100)) });
        }
      } else {
        chunks.push(new Uint8Array(await res.arrayBuffer()));
      }

      const blob = new Blob(chunks as BlobPart[], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("Export downloaded", filename);
    } catch (e) {
      toast.error("Export failed", e instanceof ApiError ? e.message : "Try again in a moment.");
    } finally {
      setState({ phase: "idle" });
    }
  }, []);

  return { state, run };
}

export function exportLabel(state: ExportState): string {
  if (state.phase === "preparing") return "Preparing export";
  if (state.phase === "downloading") return state.percent === null ? "Downloading" : `Downloading ${state.percent}%`;
  return "Export to Excel";
}
