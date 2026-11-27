"use client";

import { ArrowSquareOut, Copy, DownloadSimple, Eye, IdentificationCard, MagnifyingGlass } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { useRegisterCommands } from "@/components/shell/commands";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ContextMenu, type MenuItem } from "@/components/ui/menus";
import { Sparkline } from "@/components/ui/sparkline";
import { Spinner } from "@/components/ui/spinner";
import { Status, type Tone } from "@/components/ui/status";
import { SortTh, Table, Td, useSorted } from "@/components/ui/table";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { RATING_TONE } from "@/features/report/report-view";
import { useMe } from "@/hooks/use-me";
import { ApiError, api } from "@/lib/api";
import { fmtClock, fmtInt, fmtPercent, fmtScore } from "@/lib/format";
import { useUrlState } from "@/lib/history-state";
import { useTransitionNavigate } from "@/lib/view-transition";
import type { AnalyticsResponse, ReviewerList, ReviewerRow, ReviewStatus, Role } from "@/types/api";
import { AnalyticsTile } from "./analytics";
import { exportLabel, useExport } from "./use-export";

const SORT_KEYS = [
  "candidate",
  "challenge",
  "status",
  "total",
  "prompt_quality",
  "prompt_improvement",
  "tests",
  "debug",
  "tokens",
  "efficiency",
  "flags",
  "time",
] as const;
type SortKey = (typeof SORT_KEYS)[number];
type Sort = { key: SortKey; dir: "asc" | "desc" };
const DEFAULT_SORT: Sort = { key: "total", dir: "desc" };

function parseSort(raw: string | null): Sort {
  const [key, dir] = (raw ?? "").split(".");
  return (SORT_KEYS as readonly string[]).includes(key) && (dir === "asc" || dir === "desc") ? { key: key as SortKey, dir } : DEFAULT_SORT;
}

const STATUS_ORDER: Record<ReviewStatus, number> = { completed: 0, scoring: 1, in_progress: 2, not_started: 3 };
const FILTERS: { value: ReviewStatus | "all"; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "completed", label: "Completed" },
  { value: "scoring", label: "Scoring" },
  { value: "in_progress", label: "In progress" },
  { value: "not_started", label: "Not started" },
];

export function statusOf(r: Pick<ReviewerRow, "status" | "passed">): { tone: Tone; label: string } {
  if (r.status === "completed") return r.passed ? { tone: "pass", label: "Passed" } : { tone: "fail", label: "Not passed" };
  if (r.status === "scoring") return { tone: "accent", label: "Scoring" };
  if (r.status === "in_progress") return { tone: "warn", label: "In progress" };
  return { tone: "neutral", label: "Not started" };
}

function value(r: ReviewerRow, key: SortKey): string | number | null {
  switch (key) {
    case "candidate":
      return (r.candidate.name || r.candidate.email).toLowerCase();
    case "challenge":
      return r.challenge.title.toLowerCase();
    case "status":
      return STATUS_ORDER[r.status] * 2 + (r.passed ? 0 : 1);
    case "total":
      return r.total;
    case "prompt_quality":
    case "prompt_improvement":
    case "tests":
    case "debug":
      return r.components?.[key] ?? null;
    case "tokens":
      return r.tokens_used;
    case "efficiency":
      return r.efficiency_percent;
    case "flags":
      return r.proctor.flagged * 100 + r.proctor.high;
    case "time":
      return r.time_taken_seconds;
  }
}

const selectClass =
  "h-control rounded-control border border-line bg-surface-1 px-2 text-base text-fg transition-tone hover:border-line-strong focus:border-accent focus:outline-none";

function Score({ v }: { v: number | null | undefined }) {
  return v === null || v === undefined ? <span className="text-fg-faint">None</span> : <>{fmtScore(v)}</>;
}

function Row({ r, onOpen, onExport }: { r: ReviewerRow; onOpen: (id: string) => void; onExport: (challengeId: string) => void }) {
  const st = statusOf(r);
  const flagTone: Tone = r.proctor.high ? "fail" : r.proctor.flagged ? "warn" : "neutral";
  const href = `/reviewer/sessions/${r.session_id}`;
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copied`),
      () => toast.error(`Could not copy the ${what.toLowerCase()}`),
    );
  const items: MenuItem[] = [
    { label: "Open scorecard", icon: <Eye size={14} />, onSelect: () => onOpen(r.session_id) },
    { label: "Open in new tab", icon: <ArrowSquareOut size={14} />, onSelect: () => window.open(href, "_blank", "noopener") },
    { label: "Copy email", icon: <Copy size={14} />, onSelect: () => copy(r.candidate.email, "Email") },
    { label: "Copy session ID", icon: <IdentificationCard size={14} />, onSelect: () => copy(r.session_id, "Session ID") },
    { label: `Export ${r.challenge.title}`, icon: <DownloadSimple size={14} />, onSelect: () => onExport(r.challenge.id), disabled: r.status !== "completed" },
  ];
  return (
    <ContextMenu items={items} label={`Actions for ${r.candidate.name || r.candidate.email}`}>
      <tr className="cursor-default transition-tone hover:bg-surface-3" onDoubleClick={() => onOpen(r.session_id)}>
        <Td className="py-2">
          <div className="flex flex-col">
            <TransitionLink href={href} className="rounded-control text-fg underline-offset-2 hover:underline">
              {r.candidate.name || r.candidate.email}
            </TransitionLink>
            <span className="text-sm text-fg-muted">
              {r.candidate.email}
              {r.candidate.synthetic ? <span className="ml-2 text-fg-faint">Synthetic</span> : null}
            </span>
          </div>
        </Td>
        <Td className="text-fg-muted">{r.challenge.title}</Td>
        <Td>
          <Status tone={st.tone}>{st.label}</Status>
        </Td>
        <Td numeric>
          <Score v={r.total} />
          {r.overridden ? (
            <span className="ml-1 text-sm text-warn" title={`Adjusted by a reviewer from ${fmtScore(r.original_total)}`}>
              adj.
            </span>
          ) : null}
        </Td>
        <Td numeric>
          <Score v={r.components?.prompt_quality} />
        </Td>
        <Td numeric>
          <Score v={r.components?.prompt_improvement} />
        </Td>
        <Td numeric>
          <Score v={r.components?.tests} />
        </Td>
        <Td numeric>
          <Score v={r.components?.debug} />
        </Td>
        <Td className="py-1">
          <div className="flex items-center justify-end gap-2">
            {r.token_series.length > 1 ? (
              <Sparkline points={r.token_series.map((v) => ({ value: v }))} label={`Tokens per prompt for ${r.candidate.name}`} width={96} height={28} />
            ) : null}
            <span className="num text-right">
              {fmtInt(r.tokens_used)}
              <span className="text-sm text-fg-muted"> / {fmtInt(r.budget)}</span>
            </span>
          </div>
        </Td>
        <Td numeric>
          <span className="inline-flex flex-col items-end">
            {fmtPercent(r.efficiency_percent)}
            {r.efficiency_rating ? <Status tone={RATING_TONE[r.efficiency_rating]}>{r.efficiency_rating}</Status> : null}
          </span>
        </Td>
        <Td numeric>
          <Status tone={flagTone} className="justify-end">
            {r.proctor.flagged}
            {r.proctor.high ? ` (${r.proctor.high} high)` : ""}
          </Status>
        </Td>
        <Td numeric className="text-fg-muted">
          {r.time_taken_seconds === null ? "None" : fmtClock(r.time_taken_seconds)}
        </Td>
      </tr>
    </ContextMenu>
  );
}

/**
 * `streaming` renders the shell while the server component fetches the rows; `initialList` is that
 * server-fetched list, used as the first cache entry so the client does not fetch it again on mount.
 */
export function ReviewerDashboard({ initialList, streaming = false }: { initialList?: ReviewerList; streaming?: boolean }) {
  const qc = useQueryClient();
  const me = useMe();
  const role: Role = me.data?.role === "admin" ? "admin" : "reviewer";
  const navigate = useTransitionNavigate();
  const [challengeId, setChallengeId] = useUrlState("challenge");
  const [statusParam, setStatusParam] = useUrlState("status");
  const status = (FILTERS.find((f) => f.value === statusParam)?.value ?? "all") as ReviewStatus | "all";
  const [search, setSearch] = useState("");
  const [sortParam, setSortParam] = useUrlState("sort");
  const sort = parseSort(sortParam);
  const exporter = useExport();

  const qs = challengeId ? `?challenge_id=${encodeURIComponent(challengeId)}` : "";
  const list = useQuery({
    queryKey: ["reviewer-sessions", challengeId],
    queryFn: () => api<ReviewerList>(`/reviewer/sessions${qs}`),
    enabled: !streaming,
    initialData: challengeId === null ? initialList : undefined,
    refetchOnMount: !initialList,
    refetchInterval: (q) => (q.state.data?.rows.some((r) => r.status === "scoring" || r.status === "in_progress") ? 10_000 : false),
  });
  useEffect(() => {
    if (initialList) qc.setQueryData(["reviewer-sessions", null], initialList);
  }, [initialList, qc]);
  const analytics = useQuery({
    queryKey: ["reviewer-analytics", challengeId],
    queryFn: () => api<AnalyticsResponse>(`/reviewer/analytics${qs}`),
    enabled: !streaming,
  });

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (list.data?.rows ?? []).filter(
      (r) =>
        (status === "all" || r.status === status) &&
        (!needle || r.candidate.name.toLowerCase().includes(needle) || r.candidate.email.toLowerCase().includes(needle)),
    );
  }, [list.data, search, status]);
  const rows = useSorted(filtered, sort, value);
  const onSort = (key: SortKey) => {
    const next: Sort = sort.key === key ? { key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "candidate" || key === "challenge" ? "asc" : "desc" };
    setSortParam(next.key === DEFAULT_SORT.key && next.dir === DEFAULT_SORT.dir ? null : `${next.key}.${next.dir}`);
  };
  const open = (id: string) => navigate(`/reviewer/sessions/${id}`);
  const busy = exporter.state.phase !== "idle";
  const completed = (list.data?.rows ?? []).filter((r) => r.status === "completed").length;

  useRegisterCommands("reviewer", [
    { id: "export", label: "Export results to Excel", group: "Reviewer", run: () => !busy && exporter.run(challengeId) },
    ...rows.slice(0, 20).map((r) => ({
      id: `open:${r.session_id}`,
      label: `Open ${r.candidate.name || r.candidate.email}`,
      group: "Candidates",
      keywords: [r.candidate.email, r.challenge.title],
      run: () => open(r.session_id),
    })),
  ]);

  const exportButton = (
    <Button
      variant="primary"
      size="sm"
      loading={busy}
      disabled={!completed}
      icon={<DownloadSimple size={14} aria-hidden />}
      onClick={() => exporter.run(challengeId)}
      aria-live="polite"
    >
      {exportLabel(exporter.state)}
    </Button>
  );

  return (
    <AppShell role={role} title="Candidate review" actions={exportButton}>
      <PageBody>
        <Tile>
          <TileHeader
            title="Candidates"
            as="h2"
            meta={list.data ? `${rows.length} of ${list.data.rows.length} sessions. Right-click a row for actions.` : undefined}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative">
                  <span className="sr-only">Search candidates</span>
                  <MagnifyingGlass size={14} aria-hidden className="pointer-events-none absolute left-2 top-2 text-fg-muted" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or email" className="w-sidebar pl-6" />
                </label>
                <label>
                  <span className="sr-only">Challenge</span>
                  <select className={selectClass} value={challengeId ?? ""} onChange={(e) => setChallengeId(e.target.value || null)}>
                    <option value="">All challenges</option>
                    {list.data?.challenges.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Status</span>
                  <select className={selectClass} value={status} onChange={(e) => setStatusParam(e.target.value === "all" ? null : e.target.value)}>
                    {FILTERS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            }
          />
          {list.isPending ? (
            <div className="flex justify-center py-12">
              <Spinner size={20} />
            </div>
          ) : list.isError ? (
            <Empty
              title="Sessions could not be loaded"
              body={list.error instanceof ApiError ? list.error.message : "Try again in a moment."}
              action={<Button onClick={() => list.refetch()}>Try again</Button>}
            />
          ) : rows.length ? (
            <Table label="Candidate sessions">
              <thead>
                <tr>
                  <SortTh label="Candidate" sortKey="candidate" sort={sort} onSort={onSort} />
                  <SortTh label="Challenge" sortKey="challenge" sort={sort} onSort={onSort} />
                  <SortTh label="Status" sortKey="status" sort={sort} onSort={onSort} />
                  <SortTh label="Total" sortKey="total" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Prompt quality" sortKey="prompt_quality" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Improvement" sortKey="prompt_improvement" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Tests" sortKey="tests" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Debug" sortKey="debug" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Tokens" sortKey="tokens" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Efficiency" sortKey="efficiency" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Flags" sortKey="flags" sort={sort} onSort={onSort} align="right" />
                  <SortTh label="Time" sortKey="time" sort={sort} onSort={onSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Row key={r.session_id} r={r} onOpen={open} onExport={(id) => exporter.run(id)} />
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty
              title={list.data?.rows.length ? "No sessions match these filters" : "No sessions yet"}
              body={list.data?.rows.length ? "Clear the search or pick another status." : "Sessions appear here once candidates start their assigned tests."}
            />
          )}
        </Tile>
        <AnalyticsTile data={analytics.data} />
      </PageBody>
    </AppShell>
  );
}
