import { ATTEMPT_STATUSES, UNKNOWN_RESPONSE } from "@/lib/assessment";
import { partsInZone, PACIFIC_ZONE } from "@/lib/family-time";
import {
  BANKS,
  MISCONCEPTIONS,
  SAMPLE_BANK,
  PAUSE_WINDOW,
  TOO_FAST_MS,
  everyQuestion,
  helpLikely,
  type FactsTest,
  type Figure,
  type Flag,
  type Grade,
  type HelpAnswer,
  type Level,
  type MisconceptionId,
  type Province,
  type Question,
  type StoredTest,
  type Strand,
} from "@/lib/assessment";
import { GRADES } from "@/lib/assessment/grades";
import { CURRICULA } from "@/lib/signup";
import type { AssessmentStatus } from "@/lib/test-api";
import type { AnswerChange, AnswerEvents } from "@/lib/answer-events";
import type { TestDevice } from "@/lib/test-context";

export const ADMIN_PATH = "/admin";
export const ADMIN_TESTS_PATH = `${ADMIN_PATH}/tests`;
export const adminTestPath = (id: string) => `${ADMIN_PATH}/assessments/${id}`;
export const adminParentPath = (id: string) => `${ADMIN_PATH}/parents/${id}`;
export const adminWorkbookPath = (id: string) => `${ADMIN_PATH}/workbooks/${id}`;
export const ADMIN_WORKBOOKS_PATH = `${ADMIN_PATH}/workbooks`;
export const ADMIN_CURRICULUM_PATH = `${ADMIN_PATH}/curriculum`;
export const adminWorkbookRunPath = (id: string) => `${ADMIN_PATH}/workbooks/runs/${id}`;
export const workbookPdfPath = (id: string) => `/api/admin/workbooks/${id}/pdf`;
export const workbookCoverPath = (id: string) => `/api/admin/workbooks/${id}/cover`;
export const draftPdfPath = (runId: string) => `/api/admin/workbooks/runs/${runId}/pdf`;
export const adminProfilePath = (id: string) => `${adminTestPath(id)}/profile`;
export const adminChildProfilePath = (childId: string) => `${ADMIN_PATH}/children/${childId}/profile`;
export const adminReportPath = (id: string) => `${ADMIN_PATH}/reports/${id}`;
export const adminEmailPath = (id: string, demo = false) => `${ADMIN_PATH}/emails/${encodeURIComponent(id)}${demo ? "?demo=1" : ""}`;

export const STATUSES: readonly AssessmentStatus[] = ATTEMPT_STATUSES;
export const STATUS_TEXT: Record<AssessmentStatus, string> = { in_progress: "In progress", completed: "Completed", expired: "Expired" };

export const levelText = (level: number | null) => (level === null ? "Retake" : level === 0 ? "K" : String(level));
export { GRADES };
export const PROVINCES = Object.keys(CURRICULA) as Province[];

export interface AdminFilters {
  status: AssessmentStatus | null;
  grade: Grade | null;
  province: Province | null;
  help: boolean;
  flagged: boolean;
  lowAi: boolean;
}

export const NO_FILTERS: AdminFilters = { status: null, grade: null, province: null, help: false, flagged: false, lowAi: false };

type Query = Record<string, string | string[] | undefined>;

function pick<T extends string | number>(raw: string | string[] | undefined, choices: readonly T[]): T | null {
  if (typeof raw !== "string") return null;
  return choices.find((c) => String(c) === raw) ?? null;
}

export function parseFilters(query: Query): AdminFilters {
  return {
    status: pick(query.status, STATUSES),
    grade: pick(query.grade, GRADES),
    province: pick(query.province, PROVINCES),
    help: query.flag === "help",
    flagged: query.flag === "any",
    lowAi: query.ai === "low",
  };
}

export interface AdminTestRow {
  id: string;
  status: AssessmentStatus;
  grade: number;
  province: Province;
  flags: readonly Flag[] | null;
}

export function filterTests<T extends AdminTestRow>(tests: readonly T[], f: AdminFilters, lowAi: ReadonlySet<string>): T[] {
  return tests.filter((t) =>
    (!f.status || t.status === f.status)
    && (f.grade === null || t.grade === f.grade)
    && (!f.province || t.province === f.province)
    && (!f.help || (t.flags !== null && helpLikely(t.flags)))
    && (!f.flagged || (t.flags !== null && t.flags.length > 0))
    && (!f.lowAi || lowAi.has(t.id)));
}

export interface AnswerRecord {
  position: number;
  question_id: string;
  response: string;
  correct: boolean;
  misconception: string | null;
  time_ms: number;
  work_required: boolean;
  work_path: string | null;
  work_text: string | null;
  template_id?: string;
  shown_at?: string | null;
  answered_at?: string | null;
  answer_changes?: AnswerChange[] | null;
  read_aloud_count?: number | null;
  read_aloud_at_ms?: number[] | null;
  away_count?: number | null;
  away_ms?: number | null;
}

export interface ShownRecord {
  position: number;
  question_id: string;
  shown_at: string;
}

export interface ReviewRecord {
  question_id: string;
  error_type: string;
  kind: "slip" | "misunderstanding" | "none";
  comment: string;
  score: number | string;
  confidence: "high" | "low";
  model: string;
}

export interface AnswerLine {
  number: number;
  questionId: string;
  stage: number | null;
  prompt: string | null;
  level: Level | null;
  strand: Strand | null;
  rightAnswer: string | null;
  response: string;
  correct: boolean;
  misconception: string | null;
  timeMs: number;
  tooFast: boolean;
  leftOut: boolean;
  work: { required: boolean; image: string | null; text: string | null };
  review: (Omit<ReviewRecord, "score"> & { score: number }) | null;
  templateId: string | null;
  standard: string | null;
  choices: string[] | null;
  figure: Figure | null;
  timeline: AnswerLineTimeline;
}

export interface AnswerLineTimeline {
  shownAt: string | null;
  answeredAt: string | null;
  serverMs: number | null;
  changes: AnswerChange[] | null;
  readAloud: AnswerEvents["readAloud"] | null;
  away: AnswerEvents["away"] | null;
}

const STANDARDS = new Map([...Object.values(BANKS).flat(), ...SAMPLE_BANK].map((t) => [t.id, t.standard]));

function timelineOf(a: AnswerRecord): AnswerLineTimeline {
  const shownAt = a.shown_at ?? null;
  const answeredAt = a.answered_at ?? null;
  return {
    shownAt,
    answeredAt,
    serverMs: shownAt && answeredAt ? Math.max(0, Date.parse(answeredAt) - Date.parse(shownAt)) : null,
    changes: a.answer_changes ?? null,
    readAloud: a.read_aloud_count == null ? null : { count: a.read_aloud_count, atMs: a.read_aloud_at_ms ?? [] },
    away: a.away_count == null ? null : { count: a.away_count, ms: a.away_ms ?? 0 },
  };
}

function misconceptionText(id: string | null): string | null {
  if (!id) return null;
  const known = MISCONCEPTIONS[id as MisconceptionId];
  return known ? `${id}: ${known.description}` : id;
}

export const questionNumbers = (answers: readonly Pick<AnswerRecord, "position" | "question_id">[]): Map<string, number> =>
  new Map([...answers].sort((a, b) => a.position - b.position).map((a) => [a.question_id, a.position + 1]));

export function answerLines(test: StoredTest, answers: readonly AnswerRecord[], reviews: readonly ReviewRecord[], leftOut: readonly string[] = []): AnswerLine[] {
  const stage = new Map<string, { q: Question; stage: number }>();
  for (const [i, block] of (test.adaptive?.blocks ?? []).entries()) for (const q of block.questions) stage.set(q.id, { q, stage: i + 1 });
  for (const q of test.stage1) stage.set(q.id, { q, stage: 1 });
  for (const q of [...test.stage2.up, ...test.stage2.stay, ...test.stage2.down]) stage.set(q.id, { q, stage: 2 });
  for (const q of [...(test.stage3?.up ?? []), ...(test.stage3?.down ?? [])]) stage.set(q.id, { q, stage: 3 });
  const reviewed = new Map(reviews.map((r) => [r.question_id, { ...r, score: Number(r.score) }]));
  const ordered = [...answers].sort((a, b) => a.position - b.position);
  const out = new Set(leftOut);
  return ordered.map((a) => {
    const found = stage.get(a.question_id);
    return {
      number: a.position + 1,
      questionId: a.question_id,
      stage: found?.stage ?? null,
      prompt: found?.q.prompt ?? null,
      level: found?.q.level ?? null,
      strand: found?.q.strand ?? null,
      rightAnswer: found?.q.answer ?? null,
      response: a.response,
      correct: a.correct,
      misconception: misconceptionText(a.misconception),
      timeMs: a.time_ms,
      tooFast: a.response !== UNKNOWN_RESPONSE && a.time_ms < TOO_FAST_MS,
      leftOut: out.has(a.question_id),
      work: { required: a.work_required, image: a.work_path, text: a.work_text },
      review: reviewed.get(a.question_id) ?? null,
      templateId: found?.q.templateId ?? a.template_id ?? null,
      standard: STANDARDS.get(found?.q.templateId ?? a.template_id ?? "") ?? null,
      choices: found?.q.format === "choice" ? (found.q.choices ?? []) : null,
      figure: found?.q.figure ?? null,
      timeline: timelineOf(a),
    };
  });
}

export interface ShownLine {
  number: number;
  questionId: string;
  prompt: string | null;
  shownAt: string;
}

export function shownWithoutAnswer(test: StoredTest, shows: readonly ShownRecord[], answers: readonly AnswerRecord[]): ShownLine[] {
  const answered = new Set(answers.map((a) => a.position));
  const prompts = new Map(everyQuestion(test).map((q) => [q.id, q.prompt]));
  return [...shows].sort((a, b) => a.position - b.position).filter((s) => !answered.has(s.position))
    .map((s) => ({ number: s.position + 1, questionId: s.question_id, prompt: prompts.get(s.question_id) ?? null, shownAt: s.shown_at }));
}

export interface FactAnswerRecord {
  position: number;
  fact_id: string;
  response: string;
  correct: boolean;
  at_ms: number;
  server_ms?: number | null;
  browser_ms?: number | null;
}

export interface FactLine {
  number: number;
  fact: string;
  rightAnswer: string | null;
  response: string;
  skipped: boolean;
  correct: boolean;
  atMs: number;
  serverMs: number;
  browserMs: number | null;
}

export function factLines(test: FactsTest, answers: readonly FactAnswerRecord[]): FactLine[] {
  const facts = new Map(test.facts.map((f) => [f.id, f]));
  let before = 0;
  return [...answers].sort((a, b) => a.position - b.position).map((a) => {
    const f = facts.get(a.fact_id);
    const line = {
      number: a.position + 1,
      fact: f ? `${f.a} ${f.op} ${f.b}` : a.fact_id,
      rightAnswer: f ? String(f.answer) : null,
      response: a.response,
      skipped: a.response === "",
      correct: a.correct,
      atMs: a.at_ms,
      serverMs: a.server_ms ?? a.at_ms - before,
      browserMs: a.browser_ms ?? null,
    };
    before = a.at_ms;
    return line;
  });
}

export interface TestContextRecord {
  device: TestDevice | null;
  break_started_at: string | null;
  break_ended_at: string | null;
  break_skipped: boolean | null;
  break_ms: number | null;
}

const DEVICE_WORDS: Record<TestDevice["deviceClass"] | NonNullable<TestDevice["input"]> | TestDevice["browser"], string> = {
  phone: "Phone", tablet: "Tablet", desktop: "Computer", touch: "Touch", pen: "Pen", mouse: "Mouse or trackpad",
  safari: "Safari", chrome: "Chrome", firefox: "Firefox", edge: "Edge", samsung: "Samsung Internet", other: "Other",
};

function breakWords(c: TestContextRecord): string {
  if (!c.break_started_at) return "Not recorded";
  if (!c.break_ended_at) return "Shown, no end recorded";
  return c.break_skipped ? 'Skipped ("Keep going")' : 'Took a break ("I am back from my break")';
}

function breakLength(c: TestContextRecord): number | null {
  if (!c.break_started_at || !c.break_ended_at) return null;
  return c.break_ms ?? Math.max(0, Date.parse(c.break_ended_at) - Date.parse(c.break_started_at));
}

export function contextFacts(c: TestContextRecord): [string, string][] {
  const length = breakLength(c);
  const d = c.device;
  return [
    ["Halfway break", breakWords(c)],
    ["Break length", length === null ? "-" : duration(length)],
    ["Break shown (Pacific)", when(c.break_started_at)],
    ["Break ended (Pacific)", when(c.break_ended_at)],
    ["Device", d ? DEVICE_WORDS[d.deviceClass] : "Not recorded"],
    ["Input", d ? (d.input ? DEVICE_WORDS[d.input] : "Not known") : "-"],
    ["Screen (CSS pixels)", d ? `${d.screenWidth} × ${d.screenHeight}` : "-"],
    ["Browser", d ? DEVICE_WORDS[d.browser] : "-"],
  ];
}

const PACIFIC: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};

export function when(iso: string | null): string {
  if (!iso) return "-";
  const part = partsInZone(iso, PACIFIC_ZONE, PACIFIC);
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

const PACIFIC_SECONDS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
};

export function whenExact(iso: string | null): string {
  if (!iso) return "-";
  const part = partsInZone(iso, PACIFIC_ZONE, PACIFIC_SECONDS);
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}:${part.second}`;
}

export function duration(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

const HELP_TEXT: Record<HelpAnswer, string> = { yes: "Yes", "a-little": "A little", no: "No" };

export const helpAnswerText = (help: HelpAnswer | null) => (help ? HELP_TEXT[help] : "Not asked");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function flagText(flag: Flag, numbers: ReadonlyMap<string, number>): string {
  const q = (id: string) => String(numbers.get(id) ?? id);
  switch (flag.kind) {
    case "helped":
      return `Answered "${HELP_TEXT[flag.answer]}" to "Did anyone help?"`;
    case "too-fast":
      return `${plural(flag.questionIds.length, "answer")} under ${TOO_FAST_MS / 1000} s, ${flag.right} right: ${flag.questionIds.length === 1 ? "question" : "questions"} ${flag.questionIds.map(q).join(", ")}`;
    case "pause-then-perfect":
      return `${duration(flag.pauseMs)} on question ${q(flag.questionId)}, then ${PAUSE_WINDOW} right in a row (${flag.rightBefore} of ${PAUSE_WINDOW} right before)`;
  }
}

export function filterQuery(f: AdminFilters): string {
  const q = new URLSearchParams();
  if (f.status) q.set("status", f.status);
  if (f.grade !== null) q.set("grade", String(f.grade));
  if (f.province) q.set("province", f.province);
  if (f.help) q.set("flag", "help");
  else if (f.flagged) q.set("flag", "any");
  if (f.lowAi) q.set("ai", "low");
  const s = q.toString();
  return s ? `?${s}` : "";
}

export function listOffset(query: Query, size: number): number {
  const raw = typeof query.page === "string" ? query.page : "1";
  const n = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(n) && n > 0 && n <= 100_000 ? (n - 1) * size : 0;
}
