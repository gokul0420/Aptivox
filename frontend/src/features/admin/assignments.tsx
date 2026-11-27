"use client";

import { ArrowSquareOut, CalendarBlank, DotsThree, MagnifyingGlass, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { ContextMenu, Dropdown, type MenuItem } from "@/components/ui/menus";
import { Spinner } from "@/components/ui/spinner";
import { Status, type Tone } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { ApiError, api, newIdempotencyKey } from "@/lib/api";
import { fmtDateTime, fmtScore } from "@/lib/format";
import { useTransitionNavigate } from "@/lib/view-transition";
import type { AdminCandidate, AdminChallengeList, AssignmentRow } from "@/types/api";

const selectClass =
  "h-control w-full rounded-control border border-line bg-surface-1 px-2 text-base text-fg transition-tone hover:border-line-strong focus:border-accent focus:outline-none";

const STATUS: Record<AssignmentRow["status"], { label: string; tone: Tone }> = {
  assigned: { label: "Not started", tone: "neutral" },
  started: { label: "In progress", tone: "warn" },
  completed: { label: "Completed", tone: "pass" },
};

type Skipped = { candidate_id: string; name?: string; reason: string };
type AssignResult = { created: number; skipped: Skipped[]; emailed: number };

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function dueError(value: string): string | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return "Enter a valid date and time.";
  return t <= Date.now() ? "Pick a time in the future." : null;
}

function DueDialog({ row, onClose }: { row: AssignmentRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  useEffect(() => setValue(toLocalInput(row?.due_at ?? null)), [row]);
  const error = dueError(value);
  const save = useMutation({
    mutationFn: () => api<AssignmentRow>(`/admin/assignments/${row!.id}`, { method: "PATCH", body: { due_at: value ? new Date(value).toISOString() : null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-assignments"] });
      toast.success("Due date updated", value ? fmtDateTime(new Date(value).toISOString()) : "No due date");
      onClose();
    },
    onError: (e) => toast.error("The due date was not changed", (e as ApiError).message),
  });
  return (
    <Dialog
      open={!!row}
      onOpenChange={(o) => !o && onClose()}
      title="Change due date"
      description={row ? `${row.candidate.name || row.candidate.email}, ${row.challenge.title}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => setValue("")}>
            Remove due date
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!!error} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Due" hint="Your local time. Leave empty for no due date." error={error}>
        {(p) => <Input {...p} type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />}
      </Field>
    </Dialog>
  );
}

function AssignTile({ challenges, candidates, existing, initialChallenge }: { challenges: AdminChallengeList["challenges"]; candidates: AdminCandidate[]; existing: Set<string>; initialChallenge?: string }) {
  const qc = useQueryClient();
  const live = useMemo(() => challenges.filter((c) => c.active), [challenges]);
  const [challengeId, setChallengeId] = useState(() => live.find((c) => c.id === initialChallenge)?.id ?? live[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [due, setDue] = useState("");
  const [notify, setNotify] = useState(true);
  const [key, setKey] = useState(newIdempotencyKey);
  const [result, setResult] = useState<AssignResult | null>(null);

  useEffect(() => {
    if (!live.some((c) => c.id === challengeId) && live[0]) setChallengeId(live[0].id);
  }, [live, challengeId]);

  const eligible = candidates.filter((c) => !c.synthetic);
  const shown = eligible.filter((c) => {
    const q = query.trim().toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || c.skills.some((s) => s.toLowerCase().includes(q));
  });
  const blocked = (c: AdminCandidate) => (!c.active ? "Deactivated" : existing.has(`${challengeId}:${c.id}`) ? "Already assigned" : null);
  const selectable = shown.filter((c) => !blocked(c));
  const chosen = [...picked].filter((id) => eligible.some((c) => c.id === id && !blocked(c)));
  const error = dueError(due);

  const assign = useMutation({
    mutationFn: () =>
      api<AssignResult>("/admin/assignments", {
        method: "POST",
        body: { challenge_id: challengeId, candidate_ids: chosen, due_at: due ? new Date(due).toISOString() : null, notify },
        idempotencyKey: key,
      }),
    onSuccess: (r) => {
      setResult(r);
      setPicked(new Set());
      setKey(newIdempotencyKey());
      qc.invalidateQueries({ queryKey: ["admin-assignments"] });
      qc.invalidateQueries({ queryKey: ["admin-candidates"] });
      qc.invalidateQueries({ queryKey: ["admin-challenges"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      const parts = [notify ? `${r.emailed} emailed` : "No emails sent", r.skipped.length ? `${r.skipped.length} skipped` : null].filter(Boolean);
      toast.success(`Assigned to ${r.created} candidate${r.created === 1 ? "" : "s"}`, parts.join(". "));
    },
    onError: (e) => toast.error("Nothing was assigned", (e as ApiError).message),
  });

  if (!live.length) {
    return (
      <Tile>
        <TileHeader title="Assign a challenge" as="h2" />
        <Empty
          title="No live challenges"
          body="Validate and launch a challenge before assigning it."
          action={
            <TransitionLink href="/admin/challenges" className="tap inline-flex h-control items-center rounded-control px-3 text-base font-medium text-accent hover:underline">
              Go to challenges
            </TransitionLink>
          }
        />
      </Tile>
    );
  }

  return (
    <Tile>
      <TileHeader title="Assign a challenge" as="h2" meta="Candidates get an email with the link, the time limit and the token budget" />
      <form
        className="flex flex-col gap-4 px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (chosen.length && !error) assign.mutate();
        }}
      >
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Challenge">
            {(p) => (
              <select {...p} className={selectClass} value={challengeId} onChange={(e) => setChallengeId(e.target.value)}>
                {live.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}, {c.time_limit_minutes} min
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Due" hint="Optional. Your local time." error={error}>
            {(p) => <Input {...p} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />}
          </Field>
          <label className="tap inline-flex h-control items-center gap-2 self-end text-base text-fg">
            <input type="checkbox" className="h-4 w-4 accent-accent" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Email each candidate
          </label>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-fg-muted">Candidates</legend>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search candidates</span>
              <MagnifyingGlass size={14} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, email or skill" className="pl-8" />
            </label>
            <Button size="sm" variant="ghost" disabled={!selectable.length} onClick={() => setPicked(new Set([...picked, ...selectable.map((c) => c.id)]))}>
              Select all shown
            </Button>
            <Button size="sm" variant="ghost" disabled={!picked.size} onClick={() => setPicked(new Set())}>
              Clear
            </Button>
          </div>
          {shown.length ? (
            <ul className="scroll-area flex max-h-menu flex-col rounded-control border border-line">
              {shown.map((c) => {
                const why = blocked(c);
                return (
                  <li key={c.id} className="border-b border-line last:border-b-0">
                    <label className={`tap flex min-h-row items-center gap-3 px-3 py-2 ${why ? "text-fg-muted" : "cursor-pointer text-fg transition-tone hover:bg-surface-3 hover:shadow-inset-hi"}`}>
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-accent"
                        disabled={!!why}
                        checked={!why && picked.has(c.id)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(c.id);
                          else next.delete(c.id);
                          setPicked(next);
                        }}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate">{c.name || c.email}</span>
                        <span className="truncate text-sm text-fg-muted">
                          {c.email}
                          {c.skills.length ? `. ${c.skills.slice(0, 4).join(", ")}` : ""}
                        </span>
                      </span>
                      {why ? <span className="text-sm text-fg-muted">{why}</span> : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-base text-fg-muted">{eligible.length ? "No candidates match your search." : "No candidates have signed up yet."}</p>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" loading={assign.isPending} disabled={!chosen.length || !!error}>
            {chosen.length ? `Assign to ${chosen.length} candidate${chosen.length === 1 ? "" : "s"}` : "Select candidates to assign"}
          </Button>
          <span className="text-sm text-fg-muted">Synthetic demo candidates are not listed because they cannot sign in.</span>
        </div>

        {result && result.skipped.length ? (
          <div role="status" className="flex flex-col gap-1 border-t border-line pt-3 text-sm">
            <p className="font-medium text-fg">Skipped {result.skipped.length}</p>
            <ul className="flex flex-col gap-1 text-fg-muted">
              {result.skipped.map((s) => (
                <li key={s.candidate_id}>
                  {s.name || s.candidate_id}: {s.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </form>
    </Tile>
  );
}

export function AssignmentsView({ initialChallenge }: { initialChallenge?: string }) {
  const qc = useQueryClient();
  const navigate = useTransitionNavigate();
  const [filter, setFilter] = useState(initialChallenge ?? "all");
  const [editing, setEditing] = useState<AssignmentRow | null>(null);
  const challenges = useQuery({ queryKey: ["admin-challenges"], queryFn: () => api<AdminChallengeList>("/admin/challenges") });
  const candidates = useQuery({ queryKey: ["admin-candidates"], queryFn: () => api<AdminCandidate[]>("/admin/candidates") });
  const assignments = useQuery({ queryKey: ["admin-assignments"], queryFn: () => api<AssignmentRow[]>("/admin/assignments") });

  const existing = useMemo(() => new Set((assignments.data ?? []).map((a) => `${a.challenge.id}:${a.candidate.id}`)), [assignments.data]);
  const rows = (assignments.data ?? []).filter((a) => filter === "all" || a.challenge.id === filter);

  const remove = useMutation({
    mutationFn: (a: AssignmentRow) => api(`/admin/assignments/${a.id}`, { method: "DELETE" }),
    onSuccess: (_, a) => {
      qc.invalidateQueries({ queryKey: ["admin-assignments"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      toast.success("Assignment removed", `${a.candidate.name || a.candidate.email} no longer sees ${a.challenge.title}.`);
    },
    onError: (e) => toast.error("The assignment was not removed", (e as ApiError).message),
  });

  const itemsFor = (a: AssignmentRow): MenuItem[] => [
    ...(a.session ? [{ label: "Open scorecard", icon: <ArrowSquareOut size={14} />, onSelect: () => navigate(`/reviewer/sessions/${a.session!.id}`) }] : []),
    { label: "Change due date", icon: <CalendarBlank size={14} />, disabled: a.status === "completed", onSelect: () => setEditing(a) },
    { label: "Remove", icon: <Trash size={14} />, danger: true, disabled: a.status !== "assigned" || !!a.session, onSelect: () => remove.mutate(a) },
  ];

  const pending = challenges.isPending || candidates.isPending || assignments.isPending;
  const error = challenges.error ?? candidates.error ?? assignments.error;

  return (
    <AppShell role="admin" title="Assignments">
      <PageBody>
        {pending ? (
          <div className="flex justify-center py-12">
            <Spinner size={20} />
          </div>
        ) : error ? (
          <Empty
            title="Assignments could not be loaded"
            body={(error as ApiError).message}
            action={
              <Button
                onClick={() => {
                  challenges.refetch();
                  candidates.refetch();
                  assignments.refetch();
                }}
              >
                Try again
              </Button>
            }
          />
        ) : (
          <>
            <AssignTile challenges={challenges.data!.challenges} candidates={candidates.data!} existing={existing} initialChallenge={initialChallenge} />
            <Tile>
              <TileHeader
                title="All assignments"
                as="h2"
                meta={`${rows.length} shown`}
                actions={
                  <label>
                    <span className="sr-only">Filter by challenge</span>
                    <select className={selectClass} value={filter} onChange={(e) => setFilter(e.target.value)}>
                      <option value="all">All challenges</option>
                      {challenges.data!.challenges.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                }
              />
              {rows.length ? (
                <Table label="Assignments" className="max-h-sheet">
                  <thead>
                    <tr>
                      <Th>Candidate</Th>
                      <Th>Challenge</Th>
                      <Th>Status</Th>
                      <Th>Due</Th>
                      <Th className="text-right">Score</Th>
                      <Th>
                        <span className="sr-only">Actions</span>
                      </Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => {
                      const overdue = a.status !== "completed" && a.due_at && new Date(a.due_at).getTime() < Date.now();
                      return (
                        <ContextMenu key={a.id} items={itemsFor(a)} label={`Actions for ${a.candidate.name || a.candidate.email}`}>
                          <tr className="transition-tone hover:bg-surface-3">
                            <Td className="py-2">
                              <span className="flex flex-col">
                                <span>{a.candidate.name || a.candidate.email}</span>
                                <span className="text-sm text-fg-muted">
                                  {a.candidate.email}
                                  {a.candidate.synthetic ? ". Synthetic" : ""}
                                </span>
                              </span>
                            </Td>
                            <Td>{a.challenge.title}</Td>
                            <Td>
                              <Status tone={overdue ? "fail" : STATUS[a.status].tone}>{overdue ? "Past due" : STATUS[a.status].label}</Status>
                            </Td>
                            <Td className="text-fg-muted">{a.due_at ? fmtDateTime(a.due_at) : "No due date"}</Td>
                            <Td numeric>
                              {a.total === null ? <span className="text-fg-muted">None</span> : <Status tone={a.passed ? "pass" : "fail"} className="justify-end">{fmtScore(a.total)}</Status>}
                            </Td>
                            <Td className="text-right">
                              <Dropdown
                                trigger={
                                  <IconButton size="sm" label={`Actions for ${a.candidate.name || a.candidate.email}`}>
                                    <DotsThree size={16} />
                                  </IconButton>
                                }
                                groups={[{ items: itemsFor(a) }]}
                              />
                            </Td>
                          </tr>
                        </ContextMenu>
                      );
                    })}
                  </tbody>
                </Table>
              ) : (
                <Empty title="No assignments yet" body="Assigned challenges appear here with their status and score." />
              )}
            </Tile>
          </>
        )}
      </PageBody>
      <DueDialog row={editing} onClose={() => setEditing(null)} />
    </AppShell>
  );
}
