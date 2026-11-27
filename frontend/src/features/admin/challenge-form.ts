import type { AdminChallengeList, ChallengeDetail, ChallengeDraft, ComponentKey, Language, MutationOperator } from "@/types/api";

export const LANGS: { id: Language; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "javascript", label: "JavaScript" },
];

export const LANG_LABEL: Record<Language, string> = { python: "Python", javascript: "JavaScript" };

export const COMPONENTS: { key: ComponentKey; label: string }[] = [
  { key: "prompt_quality", label: "Prompt quality" },
  { key: "prompt_improvement", label: "Prompt improvement" },
  { key: "tests", label: "Test cases" },
  { key: "debug", label: "Debugging" },
];

let seq = 0;
export const rowKey = () => `row-${++seq}`;

export interface SampleRow {
  key: string;
  input: string;
  output: string;
  explanation: string;
}

export interface SpecificRow {
  key: string;
  label: string;
  terms: string;
}

export interface TestRow {
  key: string;
  name: string;
  category: string;
  visibility: "public" | "hidden";
  args: string;
  expected: string;
  open: boolean;
}

export interface OperatorRow {
  key: string;
  op: string;
  names: string;
  extra: Record<string, unknown>;
}

export interface MutationRow {
  key: string;
  name: string;
  description: string;
  language: Language;
  ops: OperatorRow[];
}

export interface ChallengeForm {
  slug: string;
  title: string;
  difficulty: ChallengeDraft["difficulty"];
  statement: string;
  constraints: string;
  samples: SampleRow[];
  languages: Language[];
  time: string;
  budget: string;
  mode: ChallengeDraft["mode"];
  comparator: ChallengeDraft["comparator"];
  params: string;
  signatures: Record<Language, { entry: string; starter: string }>;
  reference: Record<Language, string>;
  weights: Record<ComponentKey, string>;
  specifics: SpecificRow[];
  tests: TestRow[];
  mutations: MutationRow[];
}

const commaList = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function weightsText(w: Record<ComponentKey, number>): Record<ComponentKey, string> {
  return Object.fromEntries(COMPONENTS.map((c) => [c.key, String(w[c.key] ?? 0)])) as Record<ComponentKey, string>;
}

export function newTest(visibility: "public" | "hidden"): TestRow {
  return { key: rowKey(), name: "", category: "basic", visibility, args: "[]", expected: "null", open: true };
}

export function newOperator(op: string): OperatorRow {
  return { key: rowKey(), op, names: "", extra: {} };
}

export function newMutation(language: Language, op: string): MutationRow {
  return { key: rowKey(), name: "", description: "", language, ops: [newOperator(op)] };
}

export function blankForm(meta: AdminChallengeList): ChallengeForm {
  return {
    slug: "",
    title: "",
    difficulty: "medium",
    statement: "",
    constraints: "",
    samples: [],
    languages: ["python"],
    time: String(meta.defaults.time_limit_minutes),
    budget: String(meta.defaults.token_budget),
    mode: "function",
    comparator: "exact",
    params: "",
    signatures: { python: { entry: "", starter: "" }, javascript: { entry: "", starter: "" } },
    reference: { python: "", javascript: "" },
    weights: weightsText(meta.default_rubric_weights),
    specifics: [],
    tests: [newTest("public"), newTest("hidden")],
    mutations: [],
  };
}

function operatorRow(o: MutationOperator): OperatorRow {
  const { names, ...extra } = (o.params ?? {}) as { names?: unknown } & Record<string, unknown>;
  return { key: rowKey(), op: o.op, names: Array.isArray(names) ? names.join(", ") : "", extra };
}

export function formFromDetail(d: ChallengeDetail): ChallengeForm {
  return {
    slug: d.slug,
    title: d.title,
    difficulty: d.difficulty,
    statement: d.statement,
    constraints: d.constraints.join("\n"),
    samples: d.samples.map((s) => ({ key: rowKey(), input: s.input, output: s.output, explanation: s.explanation ?? "" })),
    languages: [...d.languages],
    time: String(d.time_limit_minutes),
    budget: String(d.token_budget),
    mode: d.mode,
    comparator: d.comparator,
    params: d.param_names.join(", "),
    signatures: {
      python: { entry: d.signatures.python?.entry ?? "", starter: d.signatures.python?.starter ?? "" },
      javascript: { entry: d.signatures.javascript?.entry ?? "", starter: d.signatures.javascript?.starter ?? "" },
    },
    reference: { python: d.reference.python ?? "", javascript: d.reference.javascript ?? "" },
    weights: weightsText(d.rubric_weights),
    specifics: d.required_specifics.map((s) => ({ key: rowKey(), label: s.label, terms: s.any.join(", ") })),
    tests: d.tests.map((t) => ({
      key: rowKey(),
      name: t.name,
      category: t.category,
      visibility: t.visibility,
      args: JSON.stringify(t.args),
      expected: JSON.stringify(t.expected ?? null),
      open: false,
    })),
    mutations: d.mutations.map((m) => ({ key: rowKey(), name: m.name, description: m.description, language: m.language, ops: m.operators.map(operatorRow) })),
  };
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Problems with one test row, shown inline next to the JSON fields. */
export function testErrors(t: TestRow): { args: string | null; expected: string | null } {
  const a = parseJson(t.args);
  const e = parseJson(t.expected.trim() === "" ? "null" : t.expected);
  return {
    args: !a.ok ? `Not valid JSON: ${a.error}` : Array.isArray(a.value) ? null : "Use a JSON array with one item per parameter.",
    expected: e.ok ? null : `Not valid JSON: ${e.error}`,
  };
}

export function weightTotal(f: ChallengeForm): number {
  return COMPONENTS.reduce((sum, c) => sum + (Number(f.weights[c.key]) || 0), 0);
}

/** Builds the API payload. Mutations for languages that are not offered are left out. */
export function formToDraft(f: ChallengeForm, namedOps: Set<string>): { draft: ChallengeDraft | null; errors: string[] } {
  const errors: string[] = [];
  if (f.title.trim().length < 3) errors.push("Enter a title of at least 3 characters.");
  if (f.statement.trim().length < 10) errors.push("Write a problem statement of at least 10 characters.");
  if (!f.languages.length) errors.push("Offer at least one language.");
  const time = Number(f.time);
  const budget = Number(f.budget);
  if (!Number.isInteger(time) || time < 1) errors.push("The time limit must be a whole number of minutes, at least 1.");
  if (!Number.isInteger(budget) || budget < 1) errors.push("The token budget must be a whole number, at least 1.");
  for (const l of f.languages) {
    if (!f.signatures[l].entry.trim()) errors.push(`Enter the ${LANG_LABEL[l]} entry point name.`);
  }

  const weights = {} as Record<ComponentKey, number>;
  for (const c of COMPONENTS) {
    const v = Number(f.weights[c.key]);
    if (f.weights[c.key].trim() === "" || Number.isNaN(v) || v < 0) errors.push(`Enter a weight of 0 or more for ${c.label}.`);
    weights[c.key] = v;
  }
  const total = weightTotal(f);
  if (Math.abs(total - 100) > 0.01) errors.push(`Rubric weights must add up to 100. They add up to ${Math.round(total * 10) / 10}.`);

  const tests = f.tests.map((t, i) => {
    const label = t.name.trim() || `Test ${i + 1}`;
    if (!t.name.trim()) errors.push(`Test ${i + 1} needs a name.`);
    const bad = testErrors(t);
    if (bad.args) errors.push(`Test "${label}" arguments: ${bad.args}`);
    if (bad.expected) errors.push(`Test "${label}" expected value: ${bad.expected}`);
    const args = bad.args ? [] : (JSON.parse(t.args) as unknown[]);
    const expected = bad.expected ? null : JSON.parse(t.expected.trim() === "" ? "null" : t.expected);
    return { name: t.name.trim(), category: t.category.trim() || "basic", visibility: t.visibility, args, expected };
  });

  const mutations = f.mutations
    .filter((m) => f.languages.includes(m.language))
    .map((m, i) => {
      const label = m.name.trim() || `Mutation ${i + 1}`;
      if (!m.name.trim()) errors.push(`Mutation ${i + 1} needs a name.`);
      if (!m.ops.length) errors.push(`Mutation "${label}" needs at least one operator.`);
      return {
        name: m.name.trim(),
        description: m.description.trim(),
        language: m.language,
        operators: m.ops.map((o) => {
          if (!namedOps.has(o.op)) return { op: o.op, params: o.extra };
          const names = commaList(o.names);
          if (!names.length) errors.push(`Mutation "${label}": add the function names this operator targets.`);
          return { op: o.op, params: { ...o.extra, names } };
        }),
      };
    });

  const specifics = f.specifics.map((s, i) => {
    const any = commaList(s.terms);
    if (!s.label.trim() || !any.length) errors.push(`Required detail ${i + 1} needs a label and at least one term.`);
    return { label: s.label.trim(), any };
  });

  if (errors.length) return { draft: null, errors };
  return {
    draft: {
      slug: f.slug.trim() || null,
      title: f.title.trim(),
      difficulty: f.difficulty,
      statement: f.statement.trim(),
      constraints: f.constraints
        .split("\n")
        .map((c) => c.trim())
        .filter(Boolean),
      samples: f.samples
        .filter((s) => s.input.trim() || s.output.trim())
        .map((s) => ({ input: s.input, output: s.output, explanation: s.explanation.trim() || null })),
      languages: LANGS.map((l) => l.id).filter((l) => f.languages.includes(l)),
      time_limit_minutes: time,
      token_budget: budget,
      mode: f.mode,
      comparator: f.comparator,
      param_names: commaList(f.params),
      signatures: Object.fromEntries(f.languages.map((l) => [l, { entry: f.signatures[l].entry.trim(), starter: f.signatures[l].starter }])),
      reference: Object.fromEntries(f.languages.map((l) => [l, f.reference[l]])),
      rubric_weights: weights,
      required_specifics: specifics,
      tests,
      mutations,
    },
    errors: [],
  };
}
