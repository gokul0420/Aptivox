"use client";

import { ArrowRight, ArrowUpRight, Clock, Coins, Play, TrendDown, TrendUp } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SkillPicker } from "@/components/auth/skill-picker";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { useRegisterCommands } from "@/components/shell/commands";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Status, type Tone } from "@/components/ui/status";
import { Table, Td, Th } from "@/components/ui/table";
import { Empty, Stat, Tile, TileHeader } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { RATING_TONE } from "@/features/report/report-view";
import { ApiError, api, newIdempotencyKey } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { fmtDate, fmtDateTime, fmtInt, fmtPercent, fmtScore } from "@/lib/format";
import { useTransitionNavigate } from "@/lib/view-transition";
import type { AssignmentItem, CandidateDashboard, Language, Profile } from "@/types/api";

const LANG_LABEL: Record<Language, string> = { python: "Python", javascript: "JavaScript" };
const linkButton =
  "tap inline-flex h-control items-center gap-2 rounded-control border border-line bg-surface-3 px-3 text-base font-medium text-fg transition-tone hover:border-line-strong hover:bg-surface-4 hover:shadow-inset-hi";

type Action =
  | { kind: "start" }
  | { kind: "resume"; sessionId: string }
  | { kind: "report"; sessionId: string }
  | { kind: "blocked"; reason: string };

function actionFor(a: AssignmentItem): Action {
  const s = a.session;
  if (s && (s.phase === "scoring" || s.phase === "completed")) return { kind: "report", sessionId: s.id };
  if (s && s.phase !== "pending") return { kind: "resume", sessionId: s.id };
  if (a.due_at && new Date(a.due_at).getTime() < Date.now()) return { kind: "blocked", reason: "Past due" };
  if (!a.challenge.active && !s) return { kind: "blocked", reason: "Not available" };
  if (s) return { kind: "resume", sessionId: s.id };
  return { kind: "start" };
}

function statusFor(a: AssignmentItem): { tone: Tone; label: string } {
  const s = a.session;
  if (!s || s.phase === "pending") return { tone: "neutral", label: "Not started" };
  if (s.phase === "coding" || s.phase === "debug") return { tone: "warn", label: "In progress" };
  if (s.phase === "scoring") return { tone: "accent", label: "Scoring" };
  return s.passed ? { tone: "pass", label: `Passed, ${fmtScore(s.total)}` } : { tone: "fail", label: `Not passed, ${fmtScore(s.total)}` };
}

function StartDialog({ item, onClose }: { item: AssignmentItem | null; onClose: () => void }) {
  const navigate = useTransitionNavigate();
  const [language, setLanguage] = useState<Language>("python");
  const [key, setKey] = useState(newIdempotencyKey);
  useEffect(() => {
    if (item) {
      setLanguage(item.challenge.languages[0] ?? "python");
      setKey(newIdempotencyKey());
    }
  }, [item]);
  const start = useMutation({
    mutationFn: () =>
      api<{ session_id: string }>(`/assignments/${item!.assignment_id}/session`, { method: "POST", body: { language }, idempotencyKey: key }),
    onSuccess: (res) => navigate(`/candidate/test/${res.session_id}`),
    onError: (e) => toast.error("The test could not be started", (e as ApiError).message),
  });
  if (!item) return null;
  return (
    <Dialog
      open={!!item}
      onOpenChange={(o) => !o && onClose()}
      title={`Start ${item.challenge.title}`}
      description="Before the timer starts you will give consent and run the camera, microphone and room checks."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={start.isPending} onClick={() => start.mutate()} iconRight={<ArrowRight size={14} aria-hidden />}>
            Continue to checks
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Duration" value={`${item.challenge.time_limit_minutes} min`} />
          <Stat label="Token budget" value={fmtInt(item.challenge.token_budget)} />
          <Stat label="Due" value={fmtDate(item.due_at)} />
        </div>
        {item.challenge.languages.length > 1 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-fg-muted">Language</legend>
            <div className="flex gap-2" role="radiogroup" aria-label="Language">
              {item.challenge.languages.map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={language === l}
                  onClick={() => setLanguage(l)}
                  className={
                    language === l
                      ? "tap h-control rounded-control border border-line-strong bg-surface-5 px-3 text-base text-fg shadow-inset-hi"
                      : "tap h-control rounded-control border border-line bg-surface-2 px-3 text-base text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
                  }
                >
                  {LANG_LABEL[l]}
                </button>
              ))}
            </div>
            <p className="text-sm text-fg-muted">The language cannot be changed after the timer starts.</p>
          </fieldset>
        ) : (
          <p className="text-base text-fg-muted">This test is in {LANG_LABEL[item.challenge.languages[0] ?? "python"]}.</p>
        )}
      </div>
    </Dialog>
  );
}

function AssignmentCard({ a, onStart }: { a: AssignmentItem; onStart: (a: AssignmentItem) => void }) {
  const action = actionFor(a);
  const status = statusFor(a);
  return (
    <li className="tile flex flex-col gap-4 px-4 py-4 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-md font-medium text-fg">{a.challenge.title}</h3>
          <Status tone={status.tone}>{status.label}</Status>
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-fg-muted">
          <div className="inline-flex items-center gap-1">
            <dt className="sr-only">Duration</dt>
            <Clock size={14} aria-hidden />
            <dd>{a.challenge.time_limit_minutes} minutes</dd>
          </div>
          <div className="inline-flex items-center gap-1">
            <dt className="sr-only">Token budget</dt>
            <Coins size={14} aria-hidden />
            <dd>{fmtInt(a.challenge.token_budget)} tokens</dd>
          </div>
          <div className="inline-flex items-center gap-1">
            <dt>Due</dt>
            <dd>{a.due_at ? fmtDateTime(a.due_at) : "No due date"}</dd>
          </div>
          <div className="inline-flex items-center gap-1 capitalize">
            <dt className="sr-only">Difficulty</dt>
            <dd>{a.challenge.difficulty}</dd>
          </div>
        </dl>
      </div>
      {action.kind === "start" ? (
        <Button variant="primary" icon={<Play size={14} weight="fill" aria-hidden />} onClick={() => onStart(a)}>
          Start test
        </Button>
      ) : action.kind === "resume" ? (
        <TransitionLink href={`/candidate/test/${action.sessionId}`} className={linkButton}>
          Resume test
          <ArrowRight size={14} aria-hidden />
        </TransitionLink>
      ) : action.kind === "report" ? (
        <TransitionLink href={`/candidate/report/${action.sessionId}`} className={linkButton}>
          View report
          <ArrowUpRight size={14} aria-hidden />
        </TransitionLink>
      ) : (
        <span className="text-sm text-fg-muted">{action.reason}</span>
      )}
    </li>
  );
}

function Improvement({ d }: { d: CandidateDashboard }) {
  if (!d.history.length) {
    return (
      <Tile>
        <TileHeader title="Areas to improve" as="h2" />
        <Empty title="No results yet" body="After your first test, this shows the scoring areas where you lost the most points across all your tests." />
      </Tile>
    );
  }
  return (
    <Tile aria-labelledby="areas-title">
      <TileHeader title={<span id="areas-title">Areas to improve</span>} as="h2" meta={`Across ${d.history.length} ${d.history.length === 1 ? "test" : "tests"}`} />
      <ul className="flex flex-col">
        {d.improvement_areas.map((a) => (
          <li key={a.key} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
            <div className="flex items-center gap-3">
              <span className="flex-1 text-base text-fg">{a.label}</span>
              {a.trend === "up" ? (
                <span className="inline-flex items-center gap-1 text-sm text-pass">
                  <TrendUp size={14} aria-hidden /> Improving
                </span>
              ) : a.trend === "down" ? (
                <span className="inline-flex items-center gap-1 text-sm text-fail">
                  <TrendDown size={14} aria-hidden /> Declining
                </span>
              ) : null}
              <span className="num text-base text-fg">{fmtPercent(a.average_percent)}</span>
            </div>
            <div className="h-bar w-full bg-surface-4" aria-hidden>
              <div className={a.weak ? "h-full bg-warn" : "h-full bg-accent"} style={{ width: `${Math.min(100, a.average_percent)}%` }} />
            </div>
            {a.weak && a.latest_summary ? <p className="text-sm text-fg-muted">Latest: {a.latest_summary}</p> : null}
          </li>
        ))}
      </ul>
      {d.latest_improvements.length || d.latest_tips.length ? (
        <div className="grid gap-4 border-t border-line px-4 py-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-medium text-fg">From your latest report</h3>
            <ul className="flex flex-col gap-2">
              {d.latest_improvements.map((t, i) => (
                <li key={i} className="text-base text-fg">
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-medium text-fg">Tips for using AI efficiently</h3>
            <ul className="flex flex-col gap-2">
              {d.latest_tips.map((t, i) => (
                <li key={i} className="text-base text-fg">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </Tile>
  );
}

function History({ d }: { d: CandidateDashboard }) {
  return (
    <Tile aria-labelledby="history-title">
      <TileHeader title={<span id="history-title">Previous results</span>} as="h2" />
      {d.history.length ? (
        <Table label="Previous results">
          <thead>
            <tr>
              <Th>Test</Th>
              <Th>Submitted</Th>
              <Th className="text-right">Score</Th>
              <Th>Result</Th>
              <Th>Token rating</Th>
              <Th>
                <span className="sr-only">Report</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {d.history.map((h) => (
              <tr key={h.session_id}>
                <Td>
                  {h.challenge_title}
                  <span className="ml-2 text-sm text-fg-muted">{LANG_LABEL[h.language]}</span>
                </Td>
                <Td className="text-fg-muted">{fmtDateTime(h.submitted_at)}</Td>
                <Td numeric>{fmtScore(h.total)}</Td>
                <Td>
                  <Status tone={h.passed ? "pass" : "fail"}>{h.passed ? "Passed" : "Not passed"}</Status>
                </Td>
                <Td>{h.efficiency_rating ? <Status tone={RATING_TONE[h.efficiency_rating]}>{h.efficiency_rating}</Status> : null}</Td>
                <Td className="text-right">
                  <TransitionLink
                    href={`/candidate/report/${h.session_id}`}
                    className="tap inline-flex h-control items-center gap-1 rounded-control px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
                  >
                    Report <ArrowUpRight size={12} aria-hidden />
                  </TransitionLink>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty title="No completed tests" body="Completed tests and their scores appear here." />
      )}
    </Tile>
  );
}

function Skills({ profile }: { profile: Profile }) {
  const cfg = useConfig();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string[]>(profile.skills);
  const [other, setOther] = useState(profile.skills_other ?? "");
  useEffect(() => {
    setSelected(profile.skills);
    setOther(profile.skills_other ?? "");
  }, [profile.skills, profile.skills_other]);
  const dirty = selected.join("|") !== profile.skills.join("|") || other.trim() !== (profile.skills_other ?? "");
  const save = useMutation({
    mutationFn: () => api<Profile>("/me/skills", { method: "PUT", body: { skills: selected, skills_other: other.trim() || null } }),
    onSuccess: (p) => {
      qc.setQueryData(["me"], p);
      qc.invalidateQueries({ queryKey: ["candidate-dashboard"] });
      toast.success("Skills saved");
    },
    onError: (e) => toast.error("Skills were not saved", (e as ApiError).message),
  });
  const toggle = (s: string) => setSelected((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  return (
    <Tile aria-labelledby="skills-title">
      <TileHeader
        title={<span id="skills-title">Your skills</span>}
        as="h2"
        actions={
          <Button size="sm" variant={dirty ? "primary" : "secondary"} disabled={!dirty || (!selected.length && !other.trim())} loading={save.isPending} onClick={() => save.mutate()}>
            Save skills
          </Button>
        }
      />
      <div className="px-4 py-4">
        <SkillPicker options={cfg?.skills ?? []} selected={selected} onToggle={toggle} other={other} onOther={setOther} />
      </div>
    </Tile>
  );
}

export function CandidateDashboardView() {
  const [starting, setStarting] = useState<AssignmentItem | null>(null);
  const q = useQuery({ queryKey: ["candidate-dashboard"], queryFn: () => api<CandidateDashboard>("/candidate/dashboard") });
  const d = q.data;
  const startable = d?.assignments.filter((a) => actionFor(a).kind === "start") ?? [];
  useRegisterCommands(
    "candidate-dashboard",
    startable.map((a) => ({ id: `start:${a.assignment_id}`, label: `Start ${a.challenge.title}`, group: "Tests", run: () => setStarting(a) })),
  );

  const pending = d?.assignments.filter((a) => actionFor(a).kind !== "report") ?? [];
  return (
    <AppShell role="candidate" title="Dashboard">
      <PageBody>
        {q.isPending ? (
          <div className="flex justify-center py-12">
            <Spinner size={20} />
          </div>
        ) : q.isError || !d ? (
          <Empty
            title="The dashboard could not be loaded"
            body={q.error instanceof ApiError ? q.error.message : "Try again in a moment."}
            action={<Button onClick={() => q.refetch()}>Try again</Button>}
          />
        ) : (
          <>
            <Tile className="px-4 py-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <Stat label="Completed tests" value={fmtInt(d.stats.completed)} />
                <Stat label="Passed" value={fmtInt(d.stats.passed)} sub={`Pass mark ${fmtScore(d.stats.pass_threshold)}`} />
                <Stat label="Average score" value={d.stats.average_total === null ? "None yet" : fmtScore(d.stats.average_total)} />
                <Stat label="Best score" value={d.stats.best_total === null ? "None yet" : fmtScore(d.stats.best_total)} />
              </div>
            </Tile>

            <section aria-labelledby="assigned-title" className="flex flex-col gap-3">
              <h2 id="assigned-title" className="text-md font-medium text-fg">
                Assigned tests
              </h2>
              {pending.length ? (
                <ul className="flex flex-col gap-3">
                  {pending.map((a) => (
                    <AssignmentCard key={a.assignment_id} a={a} onStart={setStarting} />
                  ))}
                </ul>
              ) : (
                <Tile>
                  <Empty title="No tests assigned" body="When an administrator assigns you a test, it appears here and you get an email." />
                </Tile>
              )}
            </section>

            <div className="grid gap-3 lg:grid-cols-2">
              <Improvement d={d} />
              <Skills profile={d.profile} />
            </div>
            <History d={d} />
          </>
        )}
      </PageBody>
      <StartDialog item={starting} onClose={() => setStarting(null)} />
    </AppShell>
  );
}
