export type Role = "admin" | "reviewer" | "candidate";
export type Phase = "pending" | "coding" | "debug" | "scoring" | "completed";
export type Language = "python" | "javascript";

export interface Profile {
  id: string;
  role: Role;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  skills: string[];
  skills_other: string | null;
  onboarded: boolean;
  active: boolean;
  avatar_url?: string | null;
  avatar_blurhash?: string | null;
}

export interface Sample {
  input: string;
  output: string;
  explanation?: string | null;
}

export interface ChallengeSummary {
  id: string;
  slug: string;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  languages: Language[];
  time_limit_minutes: number;
  token_budget: number;
  active: boolean;
  public_test_count: number;
  hidden_test_count: number;
}

export interface ChallengeForCandidate {
  id: string;
  title: string;
  difficulty: string;
  statement: string;
  constraints: string[];
  samples: Sample[];
  languages: Language[];
  signatures: Record<string, { entry: string; starter: string }>;
  public_tests: PublicTest[];
  hidden_test_count: number;
  time_limit_minutes: number;
  token_budget: number;
}

export type TestStatus = "pass" | "fail" | "error" | "timeout";

export interface TestResult {
  id: string;
  name: string;
  category: string;
  visibility: "public" | "hidden";
  status: TestStatus;
  input: string;
  expected: string;
  actual: string | null;
  error?: string | null;
  stdout?: string | null;
  duration_ms: number;
}

export interface PublicTest {
  id: string;
  name: string;
  category: string;
  input: string;
  expected: string;
}

export interface TestRun {
  id: string;
  kind: string;
  passed: number;
  total: number;
  results: TestResult[];
  created_at: string;
  revision_id: string | null;
}

export interface Revision {
  id: string;
  seq: number;
  source: "starter" | "ai" | "manual" | "bug" | "submit";
  language: Language;
  code: string;
  created_at: string;
}

export interface PromptWarning {
  kind: string;
  message: string;
  tokens?: number;
}

export interface PromptRecord {
  id: string;
  seq: number;
  phase: "coding" | "debug";
  user_text: string;
  assistant_text: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  charged_tokens: number;
  cached_tokens: number;
  est_cost: number;
  context_tokens_before: number;
  context_tokens_after: number;
  summarized: boolean;
  similarity_to_prev: number | null;
  pass_rate_after: number | null;
  warnings: PromptWarning[];
  hints: string[];
  revision_id: string | null;
  created_at: string;
}

export interface TokenState {
  used: number;
  budget: number;
  remaining: number;
  last_prompt_tokens: number;
  running_average: number;
  avg_completion: number;
  next_context_tokens: number;
  system_tokens: number;
  locked: boolean;
}

export interface MutationInfo {
  injected_at: string;
  message: string;
  failing_tests: string[];
  revision_id: string | null;
}

export interface SessionState {
  id: string;
  phase: Phase;
  language: Language;
  server_now: string;
  started_at: string | null;
  deadline_at: string | null;
  consent_at: string | null;
  challenge: ChallengeForCandidate;
  assignment_id: string;
  tokens: TokenState;
  prompts: PromptRecord[];
  revisions: Revision[];
  last_run: TestRun | null;
  bug: MutationInfo | null;
  draft: DraftState | null;
  precheck: Record<string, unknown> | null;
  recording_segment: number;
  proctor_flags: number;
  time_limit_minutes: number;
  submitted_at: string | null;
}

export interface DraftState {
  code?: string;
  chat_draft?: string;
  active_revision_id?: string | null;
  saved_at?: string;
}

export interface AssignmentItem {
  assignment_id: string;
  status: string;
  due_at: string | null;
  challenge: ChallengeSummary;
  session: {
    id: string;
    phase: Phase;
    language: Language;
    started_at: string | null;
    submitted_at: string | null;
    total: number | null;
    passed: boolean | null;
  } | null;
}

export interface ScoreLine {
  kind: "award" | "deduction" | "note";
  text: string;
  points?: number | null;
}

export type ComponentKey = "prompt_quality" | "prompt_improvement" | "tests" | "debug";

export interface Criterion {
  key: string;
  label: string;
  score: number;
  max: number;
  evidence: string;
}

export interface ScoreOverrideInfo {
  score: number;
  original_score: number;
  reason: string;
  reviewer: string;
  created_at: string;
}

export interface ScoreComponent {
  key: ComponentKey;
  label: string;
  score: number;
  max: number;
  band: string;
  summary: string;
  lines: ScoreLine[];
  criteria?: Criterion[];
  method?: "judge" | "rules" | "none";
  debug_tokens?: number;
  override?: ScoreOverrideInfo | null;
}

export type EfficiencyRating = "Excellent" | "Good" | "Average" | "Poor";

export interface Efficiency {
  rating: EfficiencyRating;
  reason: string;
  total_tokens: number;
  budget: number;
  used_percent: number;
  efficiency_percent: number;
  requests: number;
  repeated_prompts: number;
  wasted_tokens: number;
  waste_percent: number;
  avg_tokens_per_prompt: number;
  context_tokens_before: number;
  context_tokens_after: number;
  context_saved_tokens: number;
  context_saved_percent: number;
  debug_tokens: number;
  recommendations: string[];
}

export interface ProctorSummary {
  total: number;
  flagged: number;
  high: number;
  by_type: Record<string, number>;
  by_severity: Record<string, number>;
}

export interface Scorecard {
  session_id: string;
  total: number;
  original_total: number;
  passed: boolean;
  pass_threshold: number;
  components: ScoreComponent[];
  strengths: string[];
  improvements: string[];
  tips: string[];
  efficiency: Efficiency;
  feedback_source: "judge" | "rules";
  created_at: string;
  emailed_at: string | null;
  proctor_summary?: ProctorSummary;
  email_error?: string | null;
  judge_model?: string | null;
}

export interface ReportResponse {
  status: "in_progress" | "scoring" | "ready";
  session_id: string;
  phase: Phase;
  language: Language;
  scorecard: Scorecard | null;
  challenge_title: string;
  candidate_name: string;
  submitted_at: string | null;
  time_taken_seconds: number | null;
  auto_submitted: boolean;
  bug: { description: string | null; line: number | null } | null;
  final_run: TestRun | null;
  prebug_run: TestRun | null;
}

// Candidate dashboard ----------------------------------------------------------------------------

export interface HistoryItem {
  session_id: string;
  challenge_title: string;
  language: Language;
  submitted_at: string | null;
  total: number;
  passed: boolean;
  components: { key: ComponentKey; label: string; score: number; max: number; band?: string }[];
  efficiency_rating: EfficiencyRating | null;
  efficiency_percent: number | null;
  tokens_used: number;
  budget: number;
}

export interface ImprovementArea {
  key: ComponentKey;
  label: string;
  average_percent: number;
  latest_percent: number;
  trend: "up" | "down" | "flat" | null;
  latest_summary: string | null;
  weak: boolean;
}

export interface CandidateDashboard {
  profile: Profile;
  assignments: AssignmentItem[];
  history: HistoryItem[];
  improvement_areas: ImprovementArea[];
  latest_improvements: string[];
  latest_tips: string[];
  stats: { completed: number; passed: number; average_total: number | null; best_total: number | null; pass_threshold: number };
}

// Reviewer ---------------------------------------------------------------------------------------

export type ReviewStatus = "not_started" | "in_progress" | "scoring" | "completed";

export interface ReviewerRow {
  session_id: string;
  candidate: { id: string; name: string; email: string; synthetic: boolean };
  challenge: { id: string; title: string; slug: string };
  language: Language;
  phase: Phase;
  status: ReviewStatus;
  total: number | null;
  original_total: number | null;
  passed: boolean | null;
  overridden: boolean;
  components: Record<ComponentKey, number | null> | null;
  tokens_used: number;
  budget: number;
  used_percent: number;
  efficiency_percent: number;
  efficiency_rating: EfficiencyRating | null;
  proctor: { total: number; flagged: number; high: number };
  token_series: number[];
  started_at: string | null;
  submitted_at: string | null;
  time_taken_seconds: number | null;
  auto_submitted: boolean;
}

export interface ReviewerList {
  rows: ReviewerRow[];
  challenges: { id: string; title: string }[];
  pass_threshold: number;
}

export interface OverrideRecord {
  id: string;
  component: ComponentKey;
  original_score: number;
  override_score: number;
  reason: string;
  reviewer: string;
  created_at: string;
}

export interface RevisionWithDiff extends Revision {
  diff: string | null;
}

export interface IntegrityItem {
  id: number;
  event_type: string;
  payload: Record<string, unknown>;
  actor_id: string | null;
  created_at: string;
  hash: string;
  prev_hash: string | null;
}

export interface ProctorEventRecord {
  id: string;
  type: string;
  severity: "low" | "medium" | "high";
  occurrence: number;
  confidence: number | null;
  details: Record<string, unknown>;
  offset_ms: number | null;
  created_at: string;
  snapshot_url: string | null;
  snapshot_blurhash: string | null;
}

export interface RecordingSegment {
  segment: number;
  started_at: string | null;
  mime_type: string;
  duration_ms: number;
  chunks: { index: number; url: string | null; started_ms: number; duration_ms: number; bytes: number }[];
}

export interface MutationSite {
  operator?: string;
  line?: number;
  before?: string;
  after?: string;
  description?: string;
  revision_id?: string;
  revision_seq?: number;
  pre_bug_revision_seq?: number;
  failing_tests?: string[];
  skipped?: boolean;
  reason?: string;
}

export interface SessionDetail {
  report: ReportResponse;
  candidate: { id: string; name: string; email: string; skills: string[]; synthetic: boolean };
  session: {
    id: string;
    phase: Phase;
    language: Language;
    started_at: string | null;
    deadline_at: string | null;
    submitted_at: string | null;
    completed_at: string | null;
    auto_submitted: boolean;
    tokens_used: number;
    budget: number;
    time_limit_minutes: number;
    mutation_site: MutationSite | null;
    precheck: Record<string, unknown> | null;
    pre_bug_revision_id: string | null;
    final_revision_id: string | null;
  };
  challenge: { id: string; title: string; slug: string };
  prompts: PromptRecord[];
  revisions: RevisionWithDiff[];
  runs: TestRun[];
  integrity: { valid: boolean; entries: number; broken_at: number | null; items: IntegrityItem[] };
  proctor: { events: ProctorEventRecord[]; recordings: RecordingSegment[] };
  overrides: OverrideRecord[];
}

export interface AnalyticsPoint {
  session_id: string;
  candidate: string;
  challenge: string;
  tokens_used: number;
  budget: number;
  used_percent: number;
  correctness: number;
  total: number;
  passed: boolean;
  efficiency_rating: EfficiencyRating | null;
}

export interface AnalyticsResponse {
  points: AnalyticsPoint[];
  summary: {
    count: number;
    average_total: number | null;
    pass_rate: number | null;
    average_tokens: number | null;
    average_correctness: number | null;
    tokens_vs_correctness: number | null;
  };
}

// Admin ------------------------------------------------------------------------------------------

export interface AdminOverview {
  candidates: number;
  reviewers: number;
  challenges: { active: number; inactive: number };
  assignments: { assigned: number; started: number; completed: number };
  sessions: Record<Phase, number>;
  scores: { scored: number; passed: number; average_total: number | null };
  pass_threshold: number;
}

export interface StaffMember {
  id: string;
  role: Role;
  email: string;
  first_name: string;
  last_name: string;
  active: boolean;
  last_email_sent_at: string | null;
  created_at: string;
}

export interface AdminCandidate {
  id: string;
  name: string;
  email: string;
  skills: string[];
  onboarded: boolean;
  active: boolean;
  synthetic: boolean;
  created_at: string;
  assignments: number;
  completed: number;
}

export interface MutationOperator {
  op: string;
  params?: Record<string, unknown>;
}

export interface ChallengeTestDraft {
  id?: string;
  name: string;
  category: string;
  visibility: "public" | "hidden";
  args: unknown[];
  expected: unknown;
}

export interface ChallengeMutationDraft {
  id?: string;
  name: string;
  description: string;
  language: Language;
  operators: MutationOperator[];
}

export interface ChallengeDraft {
  slug?: string | null;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  statement: string;
  constraints: string[];
  samples: Sample[];
  languages: Language[];
  time_limit_minutes: number;
  token_budget: number;
  mode: "function" | "class";
  comparator: "exact" | "sorted" | "unordered" | "set";
  param_names: string[];
  signatures: Partial<Record<Language, { entry: string; starter: string }>>;
  reference: Partial<Record<Language, string>>;
  rubric_weights: Record<ComponentKey, number> | null;
  required_specifics: { label: string; any: string[] }[];
  tests: ChallengeTestDraft[];
  mutations: ChallengeMutationDraft[];
}

export interface ChallengeDetail
  extends ChallengeSummary,
    Omit<ChallengeDraft, "rubric_weights" | "languages" | "difficulty" | "title" | "time_limit_minutes" | "token_budget" | "slug"> {
  rubric_weights: Record<ComponentKey, number>;
  sessions: number;
  open_sessions: number;
  created_at: string;
  updated_at: string;
}

export interface AdminChallengeList {
  challenges: (ChallengeSummary & { assignments: number; created_at: string })[];
  operators: { op: string; label: string; needs_names: boolean }[];
  default_rubric_weights: Record<ComponentKey, number>;
  defaults: { time_limit_minutes: number; token_budget: number };
}

export interface ValidationLanguage {
  language: Language;
  passed: number;
  total: number;
  failures: { name: string; status: TestStatus; error?: string | null; actual?: string | null }[];
  mutation: { operator: string; line: number; description: string; from_definition: string | null; failing_tests: string[] } | null;
  error: string | null;
}

export interface ValidationResult {
  ok: boolean;
  problems: string[];
  languages: ValidationLanguage[];
}

export interface AssignmentRow {
  id: string;
  status: "assigned" | "started" | "completed";
  due_at: string | null;
  created_at: string;
  challenge: { id: string; title: string };
  candidate: { id: string; name: string; email: string; synthetic: boolean };
  session: { id: string; phase: Phase; submitted_at: string | null } | null;
  total: number | null;
  passed: boolean | null;
}

export interface SafeSetting {
  key: string;
  value: string;
  secret: boolean;
}
