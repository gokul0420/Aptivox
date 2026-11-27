"use client";

import { DotsThree, PencilSimple, Plus, Power, RocketLaunch, UsersThree } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { useRegisterCommands } from "@/components/shell/commands";
import { Button, IconButton } from "@/components/ui/button";
import { ContextMenu, Dropdown, type MenuItem } from "@/components/ui/menus";
import { Spinner } from "@/components/ui/spinner";
import { Status } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { fmtInt } from "@/lib/format";
import { useTransitionNavigate } from "@/lib/view-transition";
import type { AdminChallengeList, ChallengeDetail } from "@/types/api";

type Row = AdminChallengeList["challenges"][number];

const LANG: Record<string, string> = { python: "Python", javascript: "JavaScript" };

export function launchFailure(e: unknown): string {
  const err = e as ApiError;
  const v = (err.detail as { validation?: { languages?: { language: string; passed: number; total: number; mutation: unknown; error: string | null }[] } } | undefined)?.validation;
  const bad = v?.languages?.find((l) => l.error || l.passed < l.total || !l.mutation);
  if (!bad) return err.message;
  if (bad.error) return `${LANG[bad.language]}: ${bad.error}`;
  if (bad.passed < bad.total) return `${LANG[bad.language]} reference passed ${bad.passed} of ${bad.total} tests.`;
  return `${LANG[bad.language]}: no bug mutation could be injected that fails a public test.`;
}

export function ChallengesView() {
  const qc = useQueryClient();
  const navigate = useTransitionNavigate();
  const q = useQuery({ queryKey: ["admin-challenges"], queryFn: () => api<AdminChallengeList>("/admin/challenges") });

  const toggle = useMutation({
    mutationFn: (v: { c: Row; active: boolean }) => api<ChallengeDetail>(`/admin/challenges/${v.c.id}`, { method: "PATCH", body: { active: v.active } }),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["admin-challenges"] });
      qc.invalidateQueries({ queryKey: ["admin-challenge", c.id] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      toast.success(c.active ? `${c.title} is live` : `${c.title} is deactivated`, c.active ? "You can assign it to candidates now." : "Candidates cannot start new sessions.");
    },
    onError: (e, v) => toast.error(v.active ? "The challenge was not launched" : "The change was not saved", launchFailure(e)),
  });

  useRegisterCommands("admin-challenges", [{ id: "new-challenge", label: "Create a challenge", group: "Challenges", run: () => navigate("/admin/challenges/new") }]);

  const itemsFor = (c: Row): MenuItem[] => [
    { label: "Edit", icon: <PencilSimple size={14} />, onSelect: () => navigate(`/admin/challenges/${c.id}`) },
    c.active
      ? { label: "Assign to candidates", icon: <UsersThree size={14} />, onSelect: () => navigate(`/admin/assignments?challenge=${c.id}`) }
      : { label: "Validate and launch", icon: <RocketLaunch size={14} />, onSelect: () => toggle.mutate({ c, active: true }) },
    ...(c.active ? [{ label: "Deactivate", icon: <Power size={14} />, danger: true, onSelect: () => toggle.mutate({ c, active: false }) }] : []),
  ];

  return (
    <AppShell
      role="admin"
      title="Challenges"
      actions={
        <Button variant="primary" size="sm" icon={<Plus size={14} aria-hidden />} onClick={() => navigate("/admin/challenges/new")}>
          New challenge
        </Button>
      }
    >
      <PageBody>
        <Tile>
          <TileHeader title="All challenges" as="h2" meta="Right-click a row for actions. Launching runs the reference solution and the bug definition first." />
          {q.isPending ? (
            <div className="flex justify-center py-12">
              <Spinner size={20} />
            </div>
          ) : q.isError ? (
            <Empty title="Challenges could not be loaded" body={(q.error as ApiError).message} action={<Button onClick={() => q.refetch()}>Try again</Button>} />
          ) : q.data.challenges.length ? (
            <Table label="Challenges">
              <thead>
                <tr>
                  <Th>Title</Th>
                  <Th>Status</Th>
                  <Th>Languages</Th>
                  <Th className="text-right">Time</Th>
                  <Th className="text-right">Token budget</Th>
                  <Th className="text-right">Tests</Th>
                  <Th className="text-right">Assigned</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {q.data.challenges.map((c) => (
                  <ContextMenu key={c.id} items={itemsFor(c)} label={`Actions for ${c.title}`}>
                    <tr className="transition-tone hover:bg-surface-3">
                      <Td>
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/challenges/${c.id}`)}
                          className="tap rounded-control text-left font-medium text-fg underline-offset-4 hover:underline"
                        >
                          {c.title}
                        </button>
                        <span className="ml-2 text-sm capitalize text-fg-muted">{c.difficulty}</span>
                      </Td>
                      <Td>
                        <Status tone={c.active ? "pass" : "neutral"}>{c.active ? "Live" : "Draft"}</Status>
                      </Td>
                      <Td className="text-fg-muted">{c.languages.map((l) => LANG[l] ?? l).join(", ")}</Td>
                      <Td numeric>{c.time_limit_minutes} min</Td>
                      <Td numeric>{fmtInt(c.token_budget)}</Td>
                      <Td numeric className="text-fg-muted">
                        {c.public_test_count} public, {c.hidden_test_count} hidden
                      </Td>
                      <Td numeric>{fmtInt(c.assignments)}</Td>
                      <Td className="text-right">
                        <span className="inline-flex items-center gap-1">
                          {c.active ? null : (
                            <Button size="sm" variant="ghost" loading={toggle.isPending && toggle.variables?.c.id === c.id} onClick={() => toggle.mutate({ c, active: true })}>
                              Launch
                            </Button>
                          )}
                          <Dropdown
                            trigger={
                              <IconButton label={`Actions for ${c.title}`} size="sm">
                                <DotsThree size={16} />
                              </IconButton>
                            }
                            groups={[{ items: itemsFor(c) }]}
                          />
                        </span>
                      </Td>
                    </tr>
                  </ContextMenu>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty
              title="No challenges yet"
              body="Create a challenge with tests, limits and a bug definition."
              action={
                <Button variant="primary" onClick={() => navigate("/admin/challenges/new")}>
                  New challenge
                </Button>
              }
            />
          )}
        </Tile>
      </PageBody>
    </AppShell>
  );
}
