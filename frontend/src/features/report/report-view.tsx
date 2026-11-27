"use client";

import { ArrowLeft, EnvelopeSimple, Info } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Status, type Tone } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Stat, Tile, TileHeader } from "@/components/ui/tile";
import { ApiError, api } from "@/lib/api";
import { fmtDateTime, fmtInt, fmtPercent, fmtScore } from "@/lib/format";
import type { Efficiency, EfficiencyRating, ReportResponse, TestRun, TestStatus } from "@/types/api";
import { ScoreBlock } from "./score-block";

export const TEST_STATUS: Record<TestStatus, { tone: Tone; label: string }> = {
  pass: { tone: "pass", label: "Passed" },
  fail: { tone: "fail", label: "Failed" },
  error: { tone: "fail", label: "Error" },
  timeout: { tone: "warn", label: "Timed out" },
};

export const RATING_TONE: Record<EfficiencyRating, Tone> = { Excellent: "pass", Good: "accent", Average: "warn", Poor: "fail" };

export function minutes(seconds: number | null): string {
  if (seconds === null) return "Not recorded";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m ? `${m} min ${s} s` : `${s} s`;
}

export function FeedbackList({ title, items, id }: { title: string; items: string[]; id: string }) {
  return (
    <Tile aria-labelledby={id}>
      <TileHeader title={<span id={id}>{title}</span>} as="h3" />
      <ul className="flex flex-col gap-3 px-4 py-4">
        {items.map((item, i) => (
          <li key={i} className="flex gap-3 text-base text-fg">
            <span aria-hidden className="mt-2 h-1 w-1 shrink-0 rounded-full bg-fg-muted" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

export function EfficiencyTile({ e }: { e: Efficiency }) {
  return (
    <Tile aria-labelledby="eff-title">
      <TileHeader
        title={<span id="eff-title">Token efficiency</span>}
        as="h3"
        meta="Informational, not part of the score"
        actions={<Status tone={RATING_TONE[e.rating]}>{e.rating}</Status>}
      />
      <div className="flex flex-col gap-4 px-4 py-4">
        <p className="max-w-prose text-base text-fg">{e.reason}</p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Tokens used" value={fmtInt(e.total_tokens)} sub={`of ${fmtInt(e.budget)}, ${fmtPercent(e.used_percent)}`} />
          <Stat label="AI requests" value={fmtInt(e.requests)} sub={`${fmtInt(e.avg_tokens_per_prompt)} per prompt`} />
          <Stat label="Repeated prompts" value={fmtInt(e.repeated_prompts)} />
          <Stat label="Wasted tokens" value={fmtInt(e.wasted_tokens)} sub={fmtPercent(e.waste_percent)} />
          <Stat label="Context saved" value={fmtInt(e.context_saved_tokens)} sub={fmtPercent(e.context_saved_percent)} />
          <Stat label="Debug tokens" value={fmtInt(e.debug_tokens)} />
        </div>
        <div className="flex flex-col gap-2">
          <h4 className="text-base font-medium text-fg">Recommendations</h4>
          <ul className="flex flex-col gap-2">
            {e.recommendations.map((r, i) => (
              <li key={i} className="text-base text-fg">
                {r}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Tile>
  );
}

export function RunTable({ title, run, detailed = false }: { title: string; run: TestRun | null; detailed?: boolean }) {
  if (!run) return null;
  return (
    <Tile>
      <TileHeader title={title} as="h3" meta={`${run.passed} of ${run.total} passed`} />
      <Table label={title}>
        <thead>
          <tr>
            <Th>Test</Th>
            <Th>Visibility</Th>
            <Th>Category</Th>
            <Th>Result</Th>
            {detailed ? <Th>Expected and actual</Th> : null}
          </tr>
        </thead>
        <tbody>
          {run.results.map((r) => (
            <tr key={r.id}>
              <Td>{r.name}</Td>
              <Td className="capitalize text-fg-muted">{r.visibility}</Td>
              <Td className="text-fg-muted">{r.category}</Td>
              <Td>
                <Status tone={TEST_STATUS[r.status].tone}>{TEST_STATUS[r.status].label}</Status>
              </Td>
              {detailed ? (
                <Td className="max-w-prose py-2 font-mono text-sm text-fg-muted">
                  {r.status === "pass" ? (
                    "Matches"
                  ) : (
                    <span className="break-all">
                      Expected {r.expected}. {r.error ? r.error : `Got ${r.actual ?? "nothing"}.`}
                    </span>
                  )}
                </Td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </Tile>
  );
}

function Scoring() {
  return (
    <Tile className="gap-3 px-6 py-8" aria-live="polite">
      <div className="flex items-center gap-3">
        <Spinner size={18} />
        <h2 className="text-lg font-medium text-fg">Scoring your test</h2>
      </div>
      <p className="max-w-prose text-base text-fg-muted">
        Hidden tests are running on your solution, then each score is written with its reasons. This usually takes under a minute. You can leave this page;
        the report is also emailed to you.
      </p>
    </Tile>
  );
}

function Ready({ r }: { r: ReportResponse }) {
  const card = r.scorecard!;
  const tone: Tone = card.passed ? "pass" : "fail";
  return (
    <>
      <Tile className="gap-4 px-6 py-6 md:flex-row md:items-end">
        <div className="flex flex-1 flex-col gap-2">
          <Status tone={tone}>{card.passed ? "Passed" : "Not passed"}</Status>
          <h2 className="flex items-baseline gap-2">
            <span className="num text-num text-fg">{fmtScore(card.total)}</span>
            <span className="text-lg text-fg-muted">/ 100</span>
          </h2>
          <p className="text-base text-fg-muted">
            Pass mark {fmtScore(card.pass_threshold)}. {r.challenge_title} in {r.language === "python" ? "Python" : "JavaScript"}.
            {r.auto_submitted ? " Submitted automatically when time ran out." : ""}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Stat label="Time taken" value={minutes(r.time_taken_seconds)} />
          <Stat label="Submitted" value={fmtDateTime(r.submitted_at)} />
          <Stat label="Token rating" value={card.efficiency.rating} />
        </div>
      </Tile>

      <p className="inline-flex items-center gap-2 text-sm text-fg-muted">
        <EnvelopeSimple size={14} aria-hidden />
        {card.emailed_at ? `A copy of this report was emailed to you on ${fmtDateTime(card.emailed_at)}.` : "The emailed copy is on its way or could not be sent; this page is the full report."}
      </p>

      <section aria-label="Score breakdown" className="grid gap-3 md:grid-cols-2">
        {card.components.map((c) => (
          <ScoreBlock key={c.key} c={c} defaultOpen />
        ))}
      </section>

      <section aria-label="Feedback" className="grid gap-3 lg:grid-cols-3">
        <FeedbackList id="fb-strengths" title="What you did well" items={card.strengths} />
        <FeedbackList id="fb-improve" title="Areas to improve" items={card.improvements} />
        <FeedbackList id="fb-tips" title="Tips for using AI efficiently" items={card.tips} />
      </section>
      <p className="inline-flex items-center gap-2 text-sm text-fg-muted">
        <Info size={14} aria-hidden />
        {card.feedback_source === "judge"
          ? "Feedback was written by the judge model from your own prompts, token log and scores."
          : "Feedback was generated from your own prompts, token log and scores."}
      </p>

      <EfficiencyTile e={card.efficiency} />

      {r.bug?.description ? (
        <Tile className="gap-2 px-4 py-4">
          <h3 className="text-md font-medium text-fg">Injected bug</h3>
          <p className="font-mono text-base text-fg">{r.bug.description}</p>
        </Tile>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-2">
        <RunTable title={r.bug ? "Tests on your solution before the bug" : "Tests on your submitted solution"} run={r.prebug_run} />
        <RunTable title="Tests on your debugged solution" run={r.final_run} />
      </div>
    </>
  );
}

export function ReportView({ sessionId }: { sessionId: string }) {
  const q = useQuery({
    queryKey: ["report", sessionId],
    queryFn: () => api<ReportResponse>(`/sessions/${sessionId}/report`),
    refetchInterval: (query) => (query.state.data?.status === "scoring" ? 2000 : false),
  });

  return (
    <AppShell
      role="candidate"
      title="Test report"
      actions={
        <TransitionLink
          href="/candidate"
          className="tap inline-flex h-control items-center gap-2 rounded-control px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
        >
          <ArrowLeft size={14} aria-hidden />
          Dashboard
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
            title="This report could not be loaded"
            body={q.error instanceof ApiError ? q.error.message : "Try again in a moment."}
            action={<Button onClick={() => q.refetch()}>Try again</Button>}
          />
        ) : q.data.status === "in_progress" ? (
          <Empty
            title="This test is still in progress"
            body="The report appears after you submit."
            action={
              <TransitionLink href={`/candidate/test/${sessionId}`} className="tap inline-flex h-control items-center rounded-control bg-accent px-3 text-base font-medium text-accent-fg transition-tone hover:bg-accent-hover hover:shadow-inset-hi-strong">
                Return to the test
              </TransitionLink>
            }
          />
        ) : q.data.status === "scoring" || !q.data.scorecard ? (
          <Scoring />
        ) : (
          <Ready r={q.data} />
        )}
      </PageBody>
    </AppShell>
  );
}
