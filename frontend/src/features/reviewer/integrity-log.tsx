"use client";

import { SealCheck, SealWarning } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Table, Td, Th } from "@/components/ui/table";
import { Tile, TileHeader } from "@/components/ui/tile";
import { fmtClock, fmtDateTime } from "@/lib/format";
import type { SessionDetail } from "@/types/api";

const selectClass =
  "h-control rounded-control border border-line bg-surface-1 px-2 text-base text-fg transition-tone hover:border-line-strong focus:border-accent focus:outline-none";

function humanize(event: string): string {
  const s = event.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function summary(payload: Record<string, unknown>): string {
  const parts = Object.entries(payload)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
  return parts.join(", ");
}

/** Append-only, hash-chained session log. Each entry's hash covers the previous hash. */
export function IntegrityLog({ data, startedAt, candidateId }: { data: SessionDetail["integrity"]; startedAt: string | null; candidateId: string }) {
  const [type, setType] = useState("all");
  const types = useMemo(() => [...new Set(data.items.map((i) => i.event_type))].sort(), [data.items]);
  const items = type === "all" ? data.items : data.items.filter((i) => i.event_type === type);
  const when = (iso: string) => (startedAt ? fmtClock(Math.max(0, (new Date(iso).getTime() - new Date(startedAt).getTime()) / 1000)) : fmtDateTime(iso));

  return (
    <Tile aria-labelledby="integrity-title">
      <TileHeader
        title={<span id="integrity-title">Integrity log</span>}
        as="h2"
        meta={
          data.valid ? (
            <span className="inline-flex items-center gap-1 text-pass">
              <SealCheck size={14} aria-hidden /> Hash chain verified across {data.entries} entries
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-fail">
              <SealWarning size={14} aria-hidden /> Chain broken at entry {data.broken_at}
            </span>
          )
        }
        actions={
          <label>
            <span className="sr-only">Event type</span>
            <select className={selectClass} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="all">All events</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {humanize(t)}
                </option>
              ))}
            </select>
          </label>
        }
      />
      <Table label="Integrity log entries" className="max-h-sheet">
        <thead>
          <tr>
            <Th className="text-right">Entry</Th>
            <Th>Time</Th>
            <Th>Event</Th>
            <Th>Actor</Th>
            <Th>Details</Th>
            <Th>Hash</Th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const text = summary(i.payload);
            return (
              <tr key={i.id} className={data.broken_at === i.id ? "bg-fail-soft" : undefined}>
                <Td numeric className="text-fg-muted">
                  {i.id}
                </Td>
                <Td className="num whitespace-nowrap text-fg-muted">{when(i.created_at)}</Td>
                <Td className="whitespace-nowrap">{humanize(i.event_type)}</Td>
                <Td className="text-fg-muted">{i.actor_id === null ? "System" : i.actor_id === candidateId ? "Candidate" : "Staff"}</Td>
                <Td className="max-w-prose py-2 text-sm text-fg-muted">
                  {text.length > 140 ? (
                    <details>
                      <summary className="cursor-pointer">{text.slice(0, 140)}</summary>
                      <span className="break-all">{text.slice(140)}</span>
                    </details>
                  ) : (
                    text
                  )}
                </Td>
                <Td className="font-mono text-sm text-fg-muted">
                  <span title={i.hash}>{i.hash.slice(0, 12)}</span>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </Tile>
  );
}
