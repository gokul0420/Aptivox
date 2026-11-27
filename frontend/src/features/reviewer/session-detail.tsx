"use client";

import { ArrowLeft, PencilSimple } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { useRegisterCommands } from "@/components/shell/commands";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Status } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Stat, Tile, TileHeader } from "@/components/ui/tile";
import { EfficiencyTile, FeedbackList, RunTable, minutes } from "@/features/report/report-view";
import { ScoreBlock } from "@/features/report/score-block";
import { useMe } from "@/hooks/use-me";
import { ApiError, api } from "@/lib/api";
import { fmtClock, fmtDateTime, fmtInt, fmtScore } from "@/lib/format";
import type { Role, ScoreComponent, SessionDetail, TestRun } from "@/types/api";
import { IntegrityLog } from "./integrity-log";
import { OverrideDialog } from "./override-dialog";
import { ProctorTimeline } from "./proctor-timeline";
import { PromptTimeline } from "./prompt-timeline";
import { RevisionViewer } from "./revisions";

const RUN_KIND: Record<string, string> = {
  public: "Public tests",
  debug: "Debug-stage run",
  bug_check: "Check after bug injection",
  final_prebug: "Final, before the bug",
  final_debug: "Final, after debugging",
};

const SECTIONS = [
  { id: "scores", label: "Scores" },
  { id: "prompts", label: "Prompts" },
  { id: "code", label: "Code" },
  { id: "tests", label: "Tests" },
  { id: "proctoring", label: "Proctoring" },
  { id: "integrity", label: "Integrity" },
];

function RunsList({ runs, startedAt, revisionSeq }: { runs: TestRun[]; startedAt: string | null; revisionSeq: Map<string, number> }) {
  return (
    <Tile>
      <TileHeader title="All test runs" as="h3" meta={`${runs.length} runs`} />
      <Table label="All test runs">
        <thead>
          <tr>
            <Th>Time</Th>
            <Th>Run</Th>
            <Th className="text-right">Revision</Th>
            <Th className="text-right">Passed</Th>
            <Th>Failing</Th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const failing = r.results.filter((x) => x.status !== "pass").map((x) => x.name);
            return (
              <tr key={r.id}>
                <Td className="num text-fg-muted">{startedAt ? fmtClock((new Date(r.created_at).getTime() - new Date(startedAt).getTime()) / 1000) : fmtDateTime(r.created_at)}</Td>
                <Td>{RUN_KIND[r.kind] ?? r.kind}</Td>
                <Td numeric className="text-fg-muted">
                  {r.revision_id ? revisionSeq.get(r.revision_id) ?? "" : ""}
                </Td>
                <Td numeric>
                  <Status tone={r.passed === r.total ? "pass" : "fail"} className="justify-end">
                    {r.passed}/{r.total}
                  </Status>
                </Td>
                <Td className="py-2 text-sm text-fg-muted">{failing.length ? failing.join(", ") : "None"}</Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </Tile>
  );
}

function Overrides({ d }: { d: SessionDetail }) {
  if (!d.overrides.length) return null;
  const labels = Object.fromEntries((d.report.scorecard?.components ?? []).map((c) => [c.key, c.label]));
  return (
    <Tile>
      <TileHeader title="Score overrides" as="h3" meta="Every change is kept with the engine score and the reason" />
      <Table label="Score overrides">
        <thead>
          <tr>
            <Th>When</Th>
            <Th>Component</Th>
            <Th className="text-right">Engine</Th>
            <Th className="text-right">Override</Th>
            <Th>Reviewer</Th>
            <Th>Reason</Th>
          </tr>
        </thead>
        <tbody>
          {d.overrides.map((o) => (
            <tr key={o.id}>
              <Td className="whitespace-nowrap text-fg-muted">{fmtDateTime(o.created_at)}</Td>
              <Td>{labels[o.component] ?? o.component}</Td>
              <Td numeric className="text-fg-muted">
                {fmtScore(o.original_score)}
              </Td>
              <Td numeric>{fmtScore(o.override_score)}</Td>
              <Td className="text-fg-muted">{o.reviewer}</Td>
              <Td className="max-w-prose py-2">{o.reason}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Tile>
  );
}

function Detail({ d, onAdjust }: { d: SessionDetail; onAdjust: (c: ScoreComponent) => void }) {
  const r = d.report;
  const card = r.scorecard;
  const s = d.session;
  const duration = s.started_at && s.submitted_at ? (new Date(s.submitted_at).getTime() - new Date(s.started_at).getTime()) / 1000 : s.time_limit_minutes * 60;
  const revisionSeq = new Map(d.revisions.map((x) => [x.id, x.seq]));
  return (
    <>
      <Tile className="gap-4 px-6 py-6 lg:flex-row lg:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-medium text-fg">{d.candidate.name || d.candidate.email}</h2>
            {d.candidate.synthetic ? <Status>Synthetic demo candidate</Status> : null}
          </div>
          <p className="text-base text-fg-muted">
            {d.candidate.email}
            {d.candidate.skills.length ? `. Skills: ${d.candidate.skills.join(", ")}` : ""}
          </p>
          {card ? (
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="num text-num text-fg">{fmtScore(card.total)}</span>
              <span className="text-lg text-fg-muted">/ 100</span>
              <Status tone={card.passed ? "pass" : "fail"}>{card.passed ? "Passed" : "Not passed"}</Status>
              {card.total !== card.original_total ? <span className="text-sm text-warn">Engine total {fmtScore(card.original_total)}</span> : null}
            </div>
          ) : (
            <Status tone="warn">{r.status === "scoring" ? "Scoring in progress" : "Test in progress"}</Status>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Stat label="Challenge" value={<span className="text-md">{d.challenge.title}</span>} sub={s.language === "python" ? "Python" : "JavaScript"} />
          <Stat label="Time taken" value={<span className="text-md">{minutes(r.time_taken_seconds)}</span>} sub={s.auto_submitted ? "Auto-submitted at time limit" : undefined} />
          <Stat label="Tokens" value={<span className="text-md">{fmtInt(s.tokens_used)}</span>} sub={`of ${fmtInt(s.budget)}`} />
        </div>
      </Tile>

      <nav aria-label="Sections" className="flex flex-wrap gap-1">
        {SECTIONS.map((x) => (
          <a
            key={x.id}
            href={`#${x.id}`}
            className="tap inline-flex h-control items-center rounded-control px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
          >
            {x.label}
          </a>
        ))}
      </nav>

      <section id="scores" aria-label="Scores" className="flex scroll-mt-16 flex-col gap-3">
        {card ? (
          <>
            <div className="grid gap-3 md:grid-cols-2">
              {card.components.map((c) => (
                <ScoreBlock
                  key={c.key}
                  c={c}
                  actions={
                    <Button size="sm" variant="ghost" icon={<PencilSimple size={14} aria-hidden />} onClick={() => onAdjust(c)} aria-label={`Adjust ${c.label}`}>
                      Adjust
                    </Button>
                  }
                />
              ))}
            </div>
            <Overrides d={d} />
            <div className="grid gap-3 lg:grid-cols-3">
              <FeedbackList id="rv-strengths" title="Strengths" items={card.strengths} />
              <FeedbackList id="rv-improve" title="Areas to improve" items={card.improvements} />
              <FeedbackList id="rv-tips" title="Tips sent to the candidate" items={card.tips} />
            </div>
            <p className="text-sm text-fg-muted">
              Prompt quality was graded by {card.components[0]?.method === "judge" ? `the judge model${card.judge_model ? ` (${card.judge_model})` : ""}` : "rules"}. Feedback was written by{" "}
              {card.feedback_source === "judge" ? "the judge model" : "rules"}.
              {card.emailed_at ? ` Report emailed ${fmtDateTime(card.emailed_at)}.` : card.email_error ? ` Report email failed: ${card.email_error}` : " The report was not emailed."}
            </p>
            <EfficiencyTile e={card.efficiency} />
          </>
        ) : (
          <Tile>
            <Empty title="Not scored yet" body="Scores appear here when the candidate submits and the hidden tests finish." />
          </Tile>
        )}
      </section>

      <section id="prompts" aria-label="Prompts" className="scroll-mt-16">
        <PromptTimeline prompts={d.prompts} startedAt={s.started_at} budget={s.budget} />
      </section>

      <section id="code" aria-label="Code" className="scroll-mt-16">
        <RevisionViewer revisions={d.revisions} startedAt={s.started_at} site={s.mutation_site} preBugId={s.pre_bug_revision_id} finalId={s.final_revision_id} />
      </section>

      <section id="tests" aria-label="Tests" className="flex scroll-mt-16 flex-col gap-3">
        <div className="grid gap-3 lg:grid-cols-2">
          <RunTable title={r.bug ? "Final tests, before the bug" : "Final tests"} run={r.prebug_run} detailed />
          <RunTable title="Final tests, after debugging" run={r.final_run} detailed />
        </div>
        {d.runs.length ? <RunsList runs={d.runs} startedAt={s.started_at} revisionSeq={revisionSeq} /> : null}
      </section>

      <section id="proctoring" aria-label="Proctoring" className="scroll-mt-16">
        <ProctorTimeline events={d.proctor.events} recordings={d.proctor.recordings} startedAt={s.started_at} durationSeconds={duration} synthetic={d.candidate.synthetic} />
      </section>

      <section id="integrity" aria-label="Integrity" className="scroll-mt-16">
        <IntegrityLog data={d.integrity} startedAt={s.started_at} candidateId={d.candidate.id} />
      </section>
    </>
  );
}

export function SessionDetailView({ sessionId }: { sessionId: string }) {
  const me = useMe();
  const role: Role = me.data?.role === "admin" ? "admin" : "reviewer";
  const [adjusting, setAdjusting] = useState<ScoreComponent | null>(null);
  const q = useQuery({
    queryKey: ["reviewer-session", sessionId],
    queryFn: () => api<SessionDetail>(`/reviewer/sessions/${sessionId}`),
    refetchInterval: (query) => (query.state.data && query.state.data.report.status !== "ready" ? 5000 : false),
  });
  useRegisterCommands(
    "reviewer-session",
    (q.data?.report.scorecard?.components ?? []).map((c) => ({ id: `adjust:${c.key}`, label: `Adjust ${c.label}`, group: "Scorecard", run: () => setAdjusting(c) })),
  );

  return (
    <AppShell
      role={role}
      title={q.data ? `${q.data.candidate.name || q.data.candidate.email}, ${q.data.challenge.title}` : "Scorecard"}
      actions={
        <TransitionLink
          href="/reviewer"
          className="tap inline-flex h-control items-center gap-2 rounded-control px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
        >
          <ArrowLeft size={14} aria-hidden />
          All candidates
        </TransitionLink>
      }
    >
      <PageBody>
        {q.isPending ? (
          <div className="flex justify-center py-12">
            <Spinner size={20} />
          </div>
        ) : q.isError ? (
          <Empty
            title="This scorecard could not be loaded"
            body={q.error instanceof ApiError ? q.error.message : "Try again in a moment."}
            action={<Button onClick={() => q.refetch()}>Try again</Button>}
          />
        ) : (
          <Detail d={q.data} onAdjust={setAdjusting} />
        )}
      </PageBody>
      <OverrideDialog sessionId={sessionId} component={adjusting} onClose={() => setAdjusting(null)} />
    </AppShell>
  );
}
