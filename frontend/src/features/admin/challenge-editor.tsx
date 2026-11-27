"use client";

import { ArrowLeft, ArrowUp, CheckCircle, Plus, Power, RocketLaunch, Trash, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AppShell, PageBody } from "@/components/shell/app-shell";
import { useRegisterCommands } from "@/components/shell/commands";
import { TransitionLink } from "@/components/shell/transition-link";
import { Button, IconButton } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Status } from "@/components/ui/status";
import { Empty, Tile, TileHeader } from "@/components/ui/tile";
import { toast } from "@/components/ui/toast";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useTransitionNavigate } from "@/lib/view-transition";
import type { AdminChallengeList, ChallengeDetail, ChallengeDraft, Language, ValidationResult } from "@/types/api";
import { launchFailure } from "./challenges";
import {
  COMPONENTS,
  LANGS,
  LANG_LABEL,
  blankForm,
  formFromDetail,
  formToDraft,
  newMutation,
  newOperator,
  newTest,
  rowKey,
  testErrors,
  weightTotal,
  type ChallengeForm,
  type MutationRow,
  type OperatorRow,
  type TestRow,
} from "./challenge-form";

const selectClass =
  "h-control w-full rounded-control border border-line bg-surface-1 px-2 text-base text-fg transition-tone hover:border-line-strong focus:border-accent focus:outline-none";
const mono = "font-mono text-sm";

const COMPARATORS: { id: ChallengeDraft["comparator"]; label: string }[] = [
  { id: "exact", label: "Exact match" },
  { id: "sorted", label: "Same items after sorting" },
  { id: "unordered", label: "Same items in any order" },
  { id: "set", label: "Same set of values" },
];

type Check = { result: ValidationResult; stale: boolean };

function Select<T extends string>({
  value,
  onChange,
  options,
  ...p
}: {
  value: T;
  onChange: (v: T) => void;
  options: { id: T; label: string }[];
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  return (
    <select {...p} className={selectClass} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Section({ id, title, meta, actions, children }: { id: string; title: string; meta?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Tile aria-labelledby={`${id}-title`} id={id} className="scroll-mt-16">
      <TileHeader title={<span id={`${id}-title`}>{title}</span>} as="h2" meta={meta} actions={actions} />
      <div className="flex flex-col gap-4 px-4 py-4">{children}</div>
    </Tile>
  );
}

function ProblemList({ problems }: { problems: string[] }) {
  if (!problems.length) return null;
  return (
    <Tile role="alert" className="gap-2 px-4 py-4">
      <p className="flex items-center gap-2 text-base font-medium text-fail">
        <WarningCircle size={16} aria-hidden /> Fix {problems.length === 1 ? "this problem" : `these ${problems.length} problems`} first
      </p>
      <ul className="flex list-disc flex-col gap-1 pl-6 text-base text-fg">
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </Tile>
  );
}

function ValidationPanel({ check }: { check: Check }) {
  const { result, stale } = check;
  if (result.problems.length) return <ProblemList problems={result.problems} />;
  return (
    <Tile aria-live="polite">
      <TileHeader
        title="Validation"
        as="h2"
        meta={
          <Status tone={stale ? "warn" : result.ok ? "pass" : "fail"}>
            {stale ? "Changed since this check. Validate again." : result.ok ? "Ready to launch" : "Not ready to launch"}
          </Status>
        }
      />
      <ul className="flex flex-col">
        {result.languages.map((l) => (
          <li key={l.language} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
            <p className="flex flex-wrap items-center gap-3 text-base">
              <span className="font-medium text-fg">{LANG_LABEL[l.language]}</span>
              <Status tone={!l.error && l.passed === l.total ? "pass" : "fail"}>
                Reference passed {l.passed} of {l.total} tests
              </Status>
            </p>
            {l.error ? <p className="text-sm text-fail">{l.error}</p> : null}
            {l.failures.length ? (
              <ul className="flex flex-col gap-1 text-sm text-fg-muted">
                {l.failures.map((f) => (
                  <li key={f.name}>
                    <span className="text-fg">{f.name}</span>: {f.status}
                    {f.error ? `, ${f.error}` : f.actual ? `, returned ${f.actual}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            {l.mutation ? (
              <p className="text-sm text-fg-muted">
                <span className="text-pass">Bug check passed.</span> {l.mutation.description}
                {l.mutation.failing_tests.length ? ` It fails ${l.mutation.failing_tests.join(", ")}.` : ""}
              </p>
            ) : !l.error && l.passed === l.total ? (
              <p className="text-sm text-fail">No bug mutation made a public test fail. Add operators that match code in the reference solution.</p>
            ) : null}
          </li>
        ))}
      </ul>
    </Tile>
  );
}

function TestEditor({ t, onChange, onRemove }: { t: TestRow; onChange: (p: Partial<TestRow>) => void; onRemove: () => void }) {
  const bad = testErrors(t);
  const broken = !!(bad.args || bad.expected || !t.name.trim());
  return (
    <li className="flex flex-col gap-3 border-b border-line px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 truncate font-medium text-fg">{t.name.trim() || "Untitled test"}</span>
        <Status tone={t.visibility === "public" ? "accent" : "neutral"}>{t.visibility === "public" ? "Public" : "Hidden"}</Status>
        <span className="text-sm text-fg-muted">{t.category}</span>
        {broken ? <Status tone="fail">Needs attention</Status> : null}
        <Button size="sm" variant="ghost" onClick={() => onChange({ open: !t.open })} aria-expanded={t.open}>
          {t.open ? "Done" : "Edit"}
        </Button>
        <IconButton size="sm" label={`Remove ${t.name.trim() || "test"}`} onClick={onRemove}>
          <Trash size={14} />
        </IconButton>
      </div>
      {!t.open ? (
        <p className={cn(mono, "truncate text-fg-muted")}>
          {t.args.length > 120 ? `${t.args.slice(0, 120)} ...` : t.args} returns {t.expected.length > 60 ? `${t.expected.slice(0, 60)} ...` : t.expected}
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Name" error={t.name.trim() ? null : "Enter a name."}>
            {(p) => <Input {...p} value={t.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={200} />}
          </Field>
          <Field label="Category" hint="Groups tests in reports, for example edge or performance.">
            {(p) => <Input {...p} value={t.category} onChange={(e) => onChange({ category: e.target.value })} maxLength={80} />}
          </Field>
          <Field label="Visibility">
            {(p) => (
              <Select
                {...p}
                value={t.visibility}
                onChange={(v) => onChange({ visibility: v })}
                options={[
                  { id: "public", label: "Public, shown to the candidate" },
                  { id: "hidden", label: "Hidden, used for scoring" },
                ]}
              />
            )}
          </Field>
          <Field label="Arguments (JSON array)" error={bad.args} className="md:col-span-2">
            {(p) => <Textarea {...p} rows={3} spellCheck={false} className={mono} value={t.args} onChange={(e) => onChange({ args: e.target.value })} />}
          </Field>
          <Field label="Expected result (JSON)" error={bad.expected}>
            {(p) => <Textarea {...p} rows={3} spellCheck={false} className={mono} value={t.expected} onChange={(e) => onChange({ expected: e.target.value })} />}
          </Field>
        </div>
      )}
    </li>
  );
}

function MutationEditor({
  m,
  offered,
  operators,
  onChange,
  onRemove,
}: {
  m: MutationRow;
  offered: Language[];
  operators: AdminChallengeList["operators"];
  onChange: (p: Partial<MutationRow>) => void;
  onRemove: () => void;
}) {
  const setOp = (key: string, p: Partial<OperatorRow>) => onChange({ ops: m.ops.map((o) => (o.key === key ? { ...o, ...p } : o)) });
  const named = new Set(operators.filter((o) => o.needs_names).map((o) => o.op));
  return (
    <li className="flex flex-col gap-3 border-b border-line px-4 py-4 last:border-b-0">
      {!offered.includes(m.language) ? (
        <p className="text-sm text-warn">{LANG_LABEL[m.language]} is not offered, so this mutation is left out when you save.</p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Name" error={m.name.trim() ? null : "Enter a name."}>
          {(p) => <Input {...p} value={m.name} onChange={(e) => onChange({ name: e.target.value })} maxLength={200} />}
        </Field>
        <Field label="Language">
          {(p) => <Select {...p} value={m.language} onChange={(v) => onChange({ language: v })} options={LANGS} />}
        </Field>
        <div className="flex items-end justify-end">
          <Button variant="danger" size="sm" icon={<Trash size={14} aria-hidden />} onClick={onRemove}>
            Remove mutation
          </Button>
        </div>
        <Field label="What the bug does" hint="Shown to reviewers next to the injected change." className="md:col-span-3">
          {(p) => <Input {...p} value={m.description} onChange={(e) => onChange({ description: e.target.value })} maxLength={1000} />}
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-fg-muted">Operators, tried in order until one makes a public test fail</legend>
        <ol className="flex flex-col gap-2">
          {m.ops.map((o, i) => (
            <li key={o.key} className="flex flex-wrap items-start gap-2">
              <span className="num inline-flex h-control w-6 items-center text-sm text-fg-muted">{i + 1}.</span>
              <label className="min-w-0 flex-1">
                <span className="sr-only">Operator {i + 1}</span>
                <select className={selectClass} value={o.op} onChange={(e) => setOp(o.key, { op: e.target.value })}>
                  {operators.map((x) => (
                    <option key={x.op} value={x.op}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
              {named.has(o.op) ? (
                <label className="min-w-0 flex-1">
                  <span className="sr-only">Function names for operator {i + 1}</span>
                  <Input
                    value={o.names}
                    onChange={(e) => setOp(o.key, { names: e.target.value })}
                    placeholder="Function names, comma separated"
                    aria-invalid={o.names.trim() ? undefined : true}
                    className={mono}
                  />
                </label>
              ) : null}
              <IconButton size="sm" label={`Move operator ${i + 1} up`} disabled={i === 0} onClick={() => onChange({ ops: swap(m.ops, i, i - 1) })}>
                <ArrowUp size={14} />
              </IconButton>
              <IconButton size="sm" label={`Remove operator ${i + 1}`} disabled={m.ops.length === 1} onClick={() => onChange({ ops: m.ops.filter((x) => x.key !== o.key) })}>
                <Trash size={14} />
              </IconButton>
            </li>
          ))}
        </ol>
        <div>
          <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={() => onChange({ ops: [...m.ops, newOperator(operators[0]?.op ?? "statement_deletion")] })}>
            Add operator
          </Button>
        </div>
      </fieldset>
    </li>
  );
}

function swap<T>(xs: T[], a: number, b: number): T[] {
  const out = [...xs];
  [out[a], out[b]] = [out[b], out[a]];
  return out;
}

function errorDetail(e: unknown): { problems: string[]; validation: ValidationResult | null } {
  const err = e as ApiError;
  if (Array.isArray(err.detail)) {
    return { problems: (err.detail as { loc?: unknown[]; msg?: string }[]).map((x) => `${(x.loc ?? []).slice(1).join(" ")}: ${x.msg ?? "invalid"}`), validation: null };
  }
  const d = err.detail as { problems?: string[]; validation?: Omit<ValidationResult, "problems"> } | undefined;
  return { problems: d?.problems ?? [], validation: d?.validation ? { ...d.validation, problems: [] } : null };
}

export function ChallengeEditor({ challengeId }: { challengeId?: string }) {
  const qc = useQueryClient();
  const navigate = useTransitionNavigate();
  const meta = useQuery({ queryKey: ["admin-challenges"], queryFn: () => api<AdminChallengeList>("/admin/challenges") });
  const detail = useQuery({
    queryKey: ["admin-challenge", challengeId],
    queryFn: () => api<ChallengeDetail>(`/admin/challenges/${challengeId}`),
    enabled: !!challengeId,
  });
  const [form, setForm] = useState<ChallengeForm | null>(null);
  const [dirty, setDirty] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [check, setCheck] = useState<Check | null>(null);
  const named = useMemo(() => new Set((meta.data?.operators ?? []).filter((o) => o.needs_names).map((o) => o.op)), [meta.data]);

  useEffect(() => {
    if (form) return;
    if (challengeId && detail.data) setForm(formFromDetail(detail.data));
    else if (!challengeId && meta.data) setForm(blankForm(meta.data));
  }, [form, challengeId, detail.data, meta.data]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const patch = (p: Partial<ChallengeForm> | ((f: ChallengeForm) => Partial<ChallengeForm>)) => {
    setForm((f) => (f ? { ...f, ...(typeof p === "function" ? p(f) : p) } : f));
    setDirty(true);
    setCheck((c) => (c ? { ...c, stale: true } : c));
  };
  const setTest = (key: string, p: Partial<TestRow>) => {
    const update = (f: ChallengeForm) => ({ tests: f.tests.map((t) => (t.key === key ? { ...t, ...p } : t)) });
    if (Object.keys(p).every((k) => k === "open")) setForm((f) => (f ? { ...f, ...update(f) } : f));
    else patch(update);
  };
  const setMutation = (key: string, p: Partial<MutationRow>) => patch((f) => ({ mutations: f.mutations.map((m) => (m.key === key ? { ...m, ...p } : m)) }));

  const build = (): ChallengeDraft | null => {
    if (!form) return null;
    const { draft, errors } = formToDraft(form, named);
    setProblems(errors);
    if (!draft) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      toast.error("Some fields need attention", errors[0]);
    }
    return draft;
  };

  const fail = (title: string) => (e: unknown) => {
    const { problems: p, validation } = errorDetail(e);
    setProblems(p);
    if (validation) setCheck({ result: validation, stale: false });
    toast.error(title, (e as ApiError).message);
  };

  const validate = useMutation({
    mutationFn: (draft: ChallengeDraft) => api<ValidationResult>("/admin/challenges/validate", { method: "POST", body: draft }),
    onSuccess: (r) => {
      setCheck({ result: r, stale: false });
      if (r.ok) toast.success("Validation passed", "The reference solution passes every test and the bug definition works.");
      else toast.error("Validation found problems", "See the details at the top of the page.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    onError: fail("Validation could not run"),
  });

  const save = useMutation({
    mutationFn: (draft: ChallengeDraft) =>
      challengeId
        ? api<ChallengeDetail>(`/admin/challenges/${challengeId}`, { method: "PUT", body: draft })
        : api<ChallengeDetail>("/admin/challenges", { method: "POST", body: draft }),
    onSuccess: (d) => {
      qc.setQueryData(["admin-challenge", d.id], d);
      qc.invalidateQueries({ queryKey: ["admin-challenges"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      setForm(formFromDetail(d));
      setDirty(false);
      setProblems([]);
      toast.success(challengeId ? "Challenge saved" : "Challenge created", d.active ? "The live challenge passed validation." : "Validate and launch it when you are ready.");
      if (!challengeId) navigate(`/admin/challenges/${d.id}`, { replace: true });
    },
    onError: fail("The challenge was not saved"),
  });

  const setActive = useMutation({
    mutationFn: (active: boolean) => api<ChallengeDetail>(`/admin/challenges/${challengeId}`, { method: "PATCH", body: { active } }),
    onSuccess: (d) => {
      qc.setQueryData(["admin-challenge", d.id], d);
      qc.invalidateQueries({ queryKey: ["admin-challenges"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
      setCheck(null);
      toast.success(d.active ? `${d.title} is live` : `${d.title} is deactivated`, d.active ? "You can assign it to candidates now." : "Candidates cannot start new sessions.");
    },
    onError: (e, active) => {
      const { validation } = errorDetail(e);
      if (validation) setCheck({ result: validation, stale: false });
      toast.error(active ? "The challenge was not launched" : "The change was not saved", launchFailure(e));
    },
  });

  const d = detail.data;
  const locked = !!d && d.open_sessions > 0;
  const busy = validate.isPending || save.isPending || setActive.isPending;
  const runValidate = () => {
    const draft = build();
    if (draft) validate.mutate(draft);
  };
  const runSave = () => {
    const draft = build();
    if (draft) save.mutate(draft);
  };

  useRegisterCommands("challenge-editor", [
    { id: "validate", label: "Validate challenge", group: "Challenge", run: runValidate },
    { id: "save", label: "Save challenge", group: "Challenge", shortcut: "Ctrl+S", run: runSave },
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        document.getElementById("challenge-save")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const loadError = meta.error ?? detail.error;
  const total = form ? weightTotal(form) : 0;
  const publicCount = form?.tests.filter((t) => t.visibility === "public").length ?? 0;

  return (
    <AppShell
      role="admin"
      title={challengeId ? (d ? d.title : "Challenge") : "New challenge"}
      actions={
        <>
          <TransitionLink
            href="/admin/challenges"
            className="tap inline-flex h-control items-center gap-2 rounded-control px-2 text-sm text-fg-muted transition-tone hover:bg-surface-3 hover:text-fg hover:shadow-inset-hi"
          >
            <ArrowLeft size={14} aria-hidden />
            Challenges
          </TransitionLink>
          {d ? <Status tone={d.active ? "pass" : "neutral"}>{d.active ? "Live" : "Draft"}</Status> : null}
          {dirty ? <span className="text-sm text-warn">Unsaved changes</span> : null}
          <Button size="sm" icon={<CheckCircle size={14} aria-hidden />} loading={validate.isPending} disabled={!form || busy} onClick={runValidate}>
            Validate
          </Button>
          <Button id="challenge-save" size="sm" variant={d?.active ? "secondary" : "primary"} loading={save.isPending} disabled={!form || busy || locked} onClick={runSave}>
            {challengeId ? "Save" : "Create"}
          </Button>
          {d ? (
            d.active ? (
              <Button size="sm" variant="danger" icon={<Power size={14} aria-hidden />} loading={setActive.isPending} disabled={busy} onClick={() => setActive.mutate(false)}>
                Deactivate
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                icon={<RocketLaunch size={14} aria-hidden />}
                loading={setActive.isPending}
                disabled={busy || dirty}
                title={dirty ? "Save your changes first" : undefined}
                onClick={() => setActive.mutate(true)}
              >
                Launch
              </Button>
            )
          ) : null}
        </>
      }
    >
      <PageBody className="max-w-page">
        {loadError ? (
          <Empty title="This challenge could not be loaded" body={(loadError as ApiError).message} action={<Button onClick={() => (meta.error ? meta.refetch() : detail.refetch())}>Try again</Button>} />
        ) : !form || !meta.data ? (
          <div className="flex justify-center py-12">
            <Spinner size={20} />
          </div>
        ) : (
          <>
            {locked ? (
              <Tile role="status" className="px-4 py-3 text-base text-warn">
                {d!.open_sessions} session{d!.open_sessions === 1 ? " is" : "s are"} in progress or being scored. You can edit again after they finish.
              </Tile>
            ) : null}
            {d?.active && !locked ? (
              <p className="text-sm text-fg-muted">This challenge is live. Saving runs validation again, and changes that fail are not saved.</p>
            ) : null}
            <ProblemList problems={problems} />
            {check ? <ValidationPanel check={check} /> : null}

            <Section id="basics" title="Basics">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Title" error={form.title.trim().length >= 3 || !form.title ? null : "Use at least 3 characters."}>
                  {(p) => <Input {...p} value={form.title} onChange={(e) => patch({ title: e.target.value })} maxLength={200} />}
                </Field>
                {challengeId ? (
                  <Field label="Slug" hint="The slug cannot change after creation.">
                    {(p) => <Input {...p} value={form.slug} disabled className={mono} />}
                  </Field>
                ) : (
                  <Field label="Slug" hint="Optional. Lowercase letters, digits and hyphens. Leave empty to use the title.">
                    {(p) => <Input {...p} value={form.slug} onChange={(e) => patch({ slug: e.target.value })} className={mono} maxLength={120} />}
                  </Field>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <Field label="Difficulty">
                  {(p) => (
                    <Select
                      {...p}
                      value={form.difficulty}
                      onChange={(v) => patch({ difficulty: v })}
                      options={[
                        { id: "easy", label: "Easy" },
                        { id: "medium", label: "Medium" },
                        { id: "hard", label: "Hard" },
                      ]}
                    />
                  )}
                </Field>
                <Field label="Time limit in minutes">
                  {(p) => <Input {...p} type="number" inputMode="numeric" min={1} step={1} className="num" value={form.time} onChange={(e) => patch({ time: e.target.value })} />}
                </Field>
                <Field label="Token budget" hint="Prompt and answer tokens the candidate can spend.">
                  {(p) => <Input {...p} type="number" inputMode="numeric" min={1} step={100} className="num" value={form.budget} onChange={(e) => patch({ budget: e.target.value })} />}
                </Field>
              </div>
              <Field label="Problem statement" hint="Markdown. Shown to the candidate.">
                {(p) => <Textarea {...p} rows={10} value={form.statement} onChange={(e) => patch({ statement: e.target.value })} />}
              </Field>
              <Field label="Constraints" hint="One per line.">
                {(p) => <Textarea {...p} rows={4} className={mono} value={form.constraints} onChange={(e) => patch({ constraints: e.target.value })} />}
              </Field>
            </Section>

            <Section
              id="samples"
              title="Examples"
              meta={`${form.samples.length} shown with the statement`}
              actions={
                <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={() => patch((f) => ({ samples: [...f.samples, { key: rowKey(), input: "", output: "", explanation: "" }] }))}>
                  Add example
                </Button>
              }
            >
              {form.samples.length ? (
                <ol className="flex flex-col gap-4">
                  {form.samples.map((s, i) => {
                    const set = (p: Partial<typeof s>) => patch((f) => ({ samples: f.samples.map((x) => (x.key === s.key ? { ...x, ...p } : x)) }));
                    return (
                      <li key={s.key} className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto]">
                        <Field label={`Example ${i + 1} input`}>{(p) => <Input {...p} className={mono} value={s.input} onChange={(e) => set({ input: e.target.value })} />}</Field>
                        <Field label="Output">{(p) => <Input {...p} className={mono} value={s.output} onChange={(e) => set({ output: e.target.value })} />}</Field>
                        <Field label="Explanation">{(p) => <Input {...p} value={s.explanation} onChange={(e) => set({ explanation: e.target.value })} />}</Field>
                        <div className="flex items-end">
                          <IconButton label={`Remove example ${i + 1}`} onClick={() => patch((f) => ({ samples: f.samples.filter((x) => x.key !== s.key) }))}>
                            <Trash size={16} />
                          </IconButton>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="text-base text-fg-muted">No examples yet.</p>
              )}
            </Section>

            <Section id="code" title="Languages and code">
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium text-fg-muted">Offered languages</legend>
                <div className="flex flex-wrap gap-4">
                  {LANGS.map((l) => (
                    <label key={l.id} className="tap inline-flex h-control items-center gap-2 text-base text-fg">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-accent"
                        checked={form.languages.includes(l.id)}
                        onChange={(e) => patch((f) => ({ languages: e.target.checked ? [...f.languages, l.id] : f.languages.filter((x) => x !== l.id) }))}
                      />
                      {l.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-4 md:grid-cols-3">
                <Field label="Call style">
                  {(p) => (
                    <Select
                      {...p}
                      value={form.mode}
                      onChange={(v) => patch({ mode: v })}
                      options={[
                        { id: "function", label: "Function call" },
                        { id: "class", label: "Class with operations" },
                      ]}
                    />
                  )}
                </Field>
                <Field label="Result comparison">{(p) => <Select {...p} value={form.comparator} onChange={(v) => patch({ comparator: v })} options={COMPARATORS} />}</Field>
                <Field label="Parameter names" hint={form.mode === "class" ? "Not used for class challenges." : "Comma separated. Each test needs one argument per name."}>
                  {(p) => <Input {...p} className={mono} value={form.params} onChange={(e) => patch({ params: e.target.value })} disabled={form.mode === "class"} />}
                </Field>
              </div>
              {form.languages.map((lang) => (
                <div key={lang} className="flex flex-col gap-3 border-t border-line pt-4">
                  <h3 className="text-base font-medium text-fg">{LANG_LABEL[lang]}</h3>
                  <Field label={form.mode === "class" ? "Class name" : "Function name"} error={form.signatures[lang].entry.trim() ? null : "Required."}>
                    {(p) => (
                      <Input
                        {...p}
                        className={cn(mono, "md:max-w-form")}
                        value={form.signatures[lang].entry}
                        onChange={(e) => patch((f) => ({ signatures: { ...f.signatures, [lang]: { ...f.signatures[lang], entry: e.target.value } } }))}
                      />
                    )}
                  </Field>
                  <div className="grid gap-3 lg:grid-cols-2">
                    <Field label="Starter code" hint="What the candidate sees in the editor.">
                      {(p) => (
                        <Textarea
                          {...p}
                          rows={10}
                          spellCheck={false}
                          className={mono}
                          value={form.signatures[lang].starter}
                          onChange={(e) => patch((f) => ({ signatures: { ...f.signatures, [lang]: { ...f.signatures[lang], starter: e.target.value } } }))}
                        />
                      )}
                    </Field>
                    <Field label="Reference solution" hint="Never shown to candidates. Validation runs it against every test.">
                      {(p) => (
                        <Textarea
                          {...p}
                          rows={10}
                          spellCheck={false}
                          className={mono}
                          value={form.reference[lang]}
                          onChange={(e) => patch((f) => ({ reference: { ...f.reference, [lang]: e.target.value } }))}
                        />
                      )}
                    </Field>
                  </div>
                </div>
              ))}
            </Section>

            <Section
              id="tests"
              title="Tests"
              meta={`${publicCount} public, ${form.tests.length - publicCount} hidden`}
              actions={
                <>
                  <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={() => patch((f) => ({ tests: [...f.tests, newTest("public")] }))}>
                    Public test
                  </Button>
                  <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden />} onClick={() => patch((f) => ({ tests: [...f.tests, newTest("hidden")] }))}>
                    Hidden test
                  </Button>
                </>
              }
            >
              <p className="text-sm text-fg-muted">
                {form.mode === "class"
                  ? "Class tests use [operations, arguments]: two lists of equal length, starting with the constructor."
                  : "Arguments are a JSON array in parameter order. Public tests run first when saved."}
              </p>
              {form.tests.length ? (
                <ul className="-mx-4 flex flex-col border-t border-line">
                  {form.tests.map((t) => (
                    <TestEditor key={t.key} t={t} onChange={(p) => setTest(t.key, p)} onRemove={() => patch((f) => ({ tests: f.tests.filter((x) => x.key !== t.key) }))} />
                  ))}
                </ul>
              ) : (
                <p className="text-base text-fg-muted">No tests yet. Add at least one public and one hidden test.</p>
              )}
            </Section>

            <Section
              id="bug"
              title="Bug definition"
              meta="Injected after the first full public pass"
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Plus size={14} aria-hidden />}
                  onClick={() => patch((f) => ({ mutations: [...f.mutations, newMutation(f.languages[0] ?? "python", meta.data!.operators[0]?.op ?? "statement_deletion")] }))}
                >
                  Add mutation
                </Button>
              }
            >
              <p className="text-sm text-fg-muted">
                Each mutation lists operators that change the candidate&apos;s passing code. The first change that makes a public test fail is kept. If none of a language&apos;s
                mutations applies, a statement is removed instead.
              </p>
              {form.mutations.length ? (
                <ul className="-mx-4 flex flex-col border-t border-line">
                  {form.mutations.map((m) => (
                    <MutationEditor
                      key={m.key}
                      m={m}
                      offered={form.languages}
                      operators={meta.data!.operators}
                      onChange={(p) => setMutation(m.key, p)}
                      onRemove={() => patch((f) => ({ mutations: f.mutations.filter((x) => x.key !== m.key) }))}
                    />
                  ))}
                </ul>
              ) : (
                <p className="text-base text-fg-muted">No mutations yet.</p>
              )}
            </Section>

            <Section id="rubric" title="Scoring" meta={<span className={Math.abs(total - 100) > 0.01 ? "text-fail" : undefined}>Weights add up to {Math.round(total * 10) / 10} of 100</span>}>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {COMPONENTS.map((c) => (
                  <Field key={c.key} label={`${c.label} points`}>
                    {(p) => (
                      <Input
                        {...p}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step={1}
                        className="num"
                        value={form.weights[c.key]}
                        onChange={(e) => patch((f) => ({ weights: { ...f.weights, [c.key]: e.target.value } }))}
                      />
                    )}
                  </Field>
                ))}
              </div>
              <fieldset className="flex flex-col gap-3 border-t border-line pt-4">
                <legend className="sr-only">Required details</legend>
                <div className="flex items-center gap-3">
                  <h3 className="text-base font-medium text-fg">Details a good first prompt mentions</h3>
                  <Button size="sm" variant="ghost" icon={<Plus size={14} aria-hidden />} className="ml-auto" onClick={() => patch((f) => ({ specifics: [...f.specifics, { key: rowKey(), label: "", terms: "" }] }))}>
                    Add detail
                  </Button>
                </div>
                <p className="text-sm text-fg-muted">Prompt quality scoring checks for any of the listed terms.</p>
                {form.specifics.map((s, i) => {
                  const set = (p: Partial<typeof s>) => patch((f) => ({ specifics: f.specifics.map((x) => (x.key === s.key ? { ...x, ...p } : x)) }));
                  return (
                    <div key={s.key} className="grid gap-3 md:grid-cols-[1fr_2fr_auto]">
                      <Field label={`Detail ${i + 1}`}>{(p) => <Input {...p} value={s.label} onChange={(e) => set({ label: e.target.value })} maxLength={120} />}</Field>
                      <Field label="Matching terms, comma separated">{(p) => <Input {...p} value={s.terms} onChange={(e) => set({ terms: e.target.value })} />}</Field>
                      <div className="flex items-end">
                        <IconButton label={`Remove detail ${i + 1}`} onClick={() => patch((f) => ({ specifics: f.specifics.filter((x) => x.key !== s.key) }))}>
                          <Trash size={16} />
                        </IconButton>
                      </div>
                    </div>
                  );
                })}
              </fieldset>
            </Section>
          </>
        )}
      </PageBody>
    </AppShell>
  );
}
