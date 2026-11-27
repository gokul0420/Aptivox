"use client";

import { ArrowRight } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Empty, Stat, Tile, TileHeader } from "@/components/ui/tile";
import { ApiError, api } from "@/lib/api";
import { fmtInt, fmtPercent, fmtScore } from "@/lib/format";
import type { AdminOverview } from "@/types/api";

function Shortcut({ href, title, body }: { href: string; title: string; body: ReactNode }) {
  return (
    <li>
      <TransitionLink
        href={href}
        className="tap tile flex h-full flex-col gap-2 px-4 py-4 transition-tone hover:bg-surface-3 hover:shadow-inset-hi"
      >
        <span className="flex items-center gap-2 text-md font-medium text-fg">
          {title}
          <ArrowRight size={14} aria-hidden className="ml-auto text-fg-muted" />
        </span>
        <span className="text-base text-fg-muted">{body}</span>
      </TransitionLink>
    </li>
  );
}

export function AdminOverviewView() {
  const q = useQuery({ queryKey: ["admin-overview"], queryFn: () => api<AdminOverview>("/admin/overview") });
  const d = q.data;
  return (
    <AppShell role="admin" title="Overview">
      <PageBody>
        {q.isPending ? (
          <div className="flex justify-center py-12">
            <Spinner size={20} />
          </div>
        ) : q.isError || !d ? (
          <Empty
            title="The overview could not be loaded"
            body={q.error instanceof ApiError ? q.error.message : "Try again in a moment."}
            action={<Button onClick={() => q.refetch()}>Try again</Button>}
          />
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <Tile className="px-4 py-4">
                <div className="grid grid-cols-2 gap-4">
                  <Stat label="Candidates" value={fmtInt(d.candidates)} />
                  <Stat label="Reviewers" value={fmtInt(d.reviewers)} />
                </div>
              </Tile>
              <Tile className="px-4 py-4">
                <div className="grid grid-cols-2 gap-4">
                  <Stat label="Live challenges" value={fmtInt(d.challenges.active)} sub={`${fmtInt(d.challenges.inactive)} drafts or inactive`} />
                  <Stat label="Open assignments" value={fmtInt(d.assignments.assigned + d.assignments.started)} sub={`${fmtInt(d.assignments.completed)} completed`} />
                </div>
              </Tile>
              <Tile className="px-4 py-4">
                <div className="grid grid-cols-2 gap-4">
                  <Stat label="Scored sessions" value={fmtInt(d.scores.scored)} sub={`${fmtInt(d.sessions.scoring)} scoring now`} />
                  <Stat
                    label="Pass rate"
                    value={d.scores.scored ? fmtPercent((d.scores.passed / d.scores.scored) * 100) : "None"}
                    sub={d.scores.average_total === null ? `Pass mark ${fmtScore(d.pass_threshold)}` : `Average ${fmtScore(d.scores.average_total)}`}
                  />
                </div>
              </Tile>
            </div>

            <Tile>
              <TileHeader title="Tests in progress" as="h2" />
              <div className="grid grid-cols-2 gap-4 px-4 py-4 md:grid-cols-5">
                <Stat label="Not started" value={fmtInt(d.sessions.pending)} />
                <Stat label="Coding" value={fmtInt(d.sessions.coding)} />
                <Stat label="Debugging" value={fmtInt(d.sessions.debug)} />
                <Stat label="Scoring" value={fmtInt(d.sessions.scoring)} />
                <Stat label="Completed" value={fmtInt(d.sessions.completed)} />
              </div>
            </Tile>

            <section aria-labelledby="next-title" className="flex flex-col gap-3">
              <h2 id="next-title" className="text-md font-medium text-fg">
                Common tasks
              </h2>
              <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                <Shortcut href="/admin/challenges" title="Configure a challenge" body="Edit tests, limits, rubric weights and the bug definition, then validate and launch." />
                <Shortcut href="/admin/assignments" title="Assign a challenge" body="Pick one or many candidates and a due date. They get an email." />
                <Shortcut href="/admin/reviewers" title="Invite a reviewer" body="Reviewers confirm by email and sign in with a one-time code." />
                <Shortcut href="/reviewer" title="Review candidates" body="Scorecards, overrides, analytics and the Excel export." />
              </ul>
            </section>
          </>
        )}
      </PageBody>
    </AppShell>
  );
}
