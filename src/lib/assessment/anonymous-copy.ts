import { UNKNOWN_RESPONSE } from "./constants";
import { BANKS } from "./bank";
import { isGrade } from "./grades";
import { fromRemovedRound } from "./question-template";
import { INTERESTS, LEARNING_GOALS, LEARNING_STYLES, MATH_FEELINGS, WEEKLY_TIMES } from "@/lib/learning-style";
import type { Placement, Province, Route } from "./types";

export const COPY_VERSION = 2;

export const COPY_FIELDS = {
  test: [
    "copyVersion", "grade", "province", "testMonth", "testFamily", "status", "route", "help", "durationMs", "break",
    "device", "placement", "questions", "facts", "profile", "questionnaire",
  ],
  question: [
    "position", "questionId", "templateId", "standard", "wording", "level", "strand", "format", "prompt",
    "choices", "figure", "values", "answer", "showWork", "shownAtMs", "answeredAtMs", "response", "correct",
    "misconception", "timeMs", "changes", "readAloud", "away", "work",
  ],
  fact: ["position", "factId", "family", "a", "op", "b", "answer", "response", "correct", "atMs", "serverMs", "browserMs"],
} as const;

const PLACEMENT_FIELDS = [
  "grade", "province", "scoredAgainst", "workingLevel", "adaptiveVersion", "mastered", "confidence", "levelCertainty", "atCeiling", "route", "stage3Route", "stage1",
  "levels", "strands", "facts", "flags", "pace",
] as const;

const PROFILE_FIELDS = [
  "schemaVersion", "test", "level", "strands", "standards", "strengths", "struggles", "facts",
  "behaviour", "preferences", "parent", "unknowns",
] as const;
const PROFILE_VERSION = 1;

const DEVICE_FIELDS = ["deviceClass", "input", "screenWidth", "screenHeight", "browser"] as const;

export interface QuestionCopy {
  position: number;
  questionId: string;
  templateId: string;
  standard: string | null;
  wording: string | null;
  level: number | null;
  strand: string | null;
  format: string | null;
  prompt: string | null;
  choices: string[] | null;
  figure: { kind: "bars"; bars: { label: string; value: number }[] } | null;
  values: Record<string, number>;
  answer: string | null;
  showWork: boolean;
  shownAtMs: number | null;
  answeredAtMs: number | null;
  response: string | null;
  correct: boolean | null;
  misconception: string | null;
  timeMs: number | null;
  changes: { value: string | null; atMs: number }[] | null;
  readAloud: { count: number; atMs: number[] } | null;
  away: { count: number; ms: number } | null;
  work: { required: boolean; drawing: boolean; typed: boolean; strokes: boolean };
}

export interface FactCopy {
  position: number;
  factId: string;
  family: string | null;
  a: number | null;
  op: string | null;
  b: number | null;
  answer: number | null;
  response: string | null;
  correct: boolean;
  atMs: number;
  serverMs: number | null;
  browserMs: number | null;
}

export interface AnonymousTestCopy {
  copyVersion: typeof COPY_VERSION;
  grade: number;
  province: Province;
  testMonth: string;
  testFamily: boolean;
  status: "in_progress" | "completed" | "expired";
  route: Route | null;
  help: string | null;
  durationMs: number | null;
  break: { startedAtMs: number | null; endedAtMs: number | null; skipped: boolean | null; ms: number | null } | null;
  device: Partial<Record<(typeof DEVICE_FIELDS)[number], string | number | null>> | null;
  placement: Partial<Placement> | null;
  questions: QuestionCopy[];
  facts: { startedAtMs: number | null; answers: FactCopy[] } | null;
  profile: Record<string, unknown> | null;
  questionnaire: { styles: string[]; interests: string[]; feeling: string | null; goal: string | null; weeklyTime: string | null } | null;
}

export const copyFieldNames = (): string[] => [
  ...COPY_FIELDS.test,
  ...COPY_FIELDS.question.map((k) => `questions.${k}`),
  ...COPY_FIELDS.fact.map((k) => `facts.answers.${k}`),
];

type Raw = Record<string, unknown>;

const unreadable = (): never => { throw new Error("Copy source unreadable"); };
const record = (v: unknown): Raw | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Raw) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const oneOf = <T extends string>(v: unknown, known: readonly T[]): T | null => (known.includes(v as T) ? (v as T) : null);
const ids = (items: readonly { id: string }[]) => items.map((i) => i.id);

const PROVINCES: readonly Province[] = ["BC", "AB", "SK", "MB", "ON", "other"];
const STATUSES = ["in_progress", "completed", "expired"] as const;
const ROUTES: readonly Route[] = ["up", "stay", "down"];
const HELP = ["yes", "a-little", "no"] as const;

const TEMPLATES = new Map(Object.values(BANKS).flat().map((t) => [t.id, t]));

const NUMBER = /^-?(\d+\.?\d*|\.\d+)$/;
const ANSWER_MAX = 12;

function shownResponse(value: unknown, format: string | null, choices: string[] | null, emptyOk: boolean): string | null {
  if (typeof value !== "string") return null;
  if (value === "") return emptyOk ? "" : null;
  if (value === UNKNOWN_RESPONSE) return value;
  if (format === "choice") return choices?.includes(value) ? value : null;
  return value.length <= ANSWER_MAX && NUMBER.test(value) ? value : null;
}

const since = (start: number, at: unknown): number | null => {
  const t = typeof at === "string" ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? Math.round(t - start) : null;
};

function picked(value: unknown, fields: readonly string[]): Raw | null {
  const r = record(value);
  if (!r) return null;
  return Object.fromEntries(fields.filter((k) => k in r).map((k) => [k, r[k]]));
}

function storedQuestions(stored: unknown): Map<string, Raw> {
  const found = new Map<string, Raw>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 4) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    const r = record(v);
    if (!r) return;
    if (typeof r.id === "string" && typeof r.templateId === "string") { if (!found.has(r.id)) found.set(r.id, r); return; }
    Object.values(r).forEach((x) => walk(x, depth + 1));
  };
  walk(stored, 0);
  return found;
}

function figureOf(v: unknown): QuestionCopy["figure"] {
  const f = record(v);
  if (f?.kind !== "bars" || !Array.isArray(f.bars)) return null;
  const bars = f.bars.map((b) => ({ label: str(record(b)?.label), value: num(record(b)?.value) }));
  return bars.every((b) => b.label !== null && b.value !== null) ? { kind: "bars", bars: bars as { label: string; value: number }[] } : null;
}

const valuesOf = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(record(v) ?? {}).filter(([, n]) => num(n) !== null)) as Record<string, number>;

function questionCopy(
  position: number, questionId: string, answer: Raw | null, shownAt: unknown, q: Raw | null, start: number,
): QuestionCopy {
  const templateId = str(answer?.templateId) ?? str(q?.templateId) ?? "";
  const template = TEMPLATES.get(templateId);
  const format = oneOf(q?.format, ["choice", "number"] as const);
  const choices = Array.isArray(q?.choices) && q.choices.every((c) => typeof c === "string") ? (q.choices as string[]) : null;
  const changes = answer && Array.isArray(answer.changes)
    ? answer.changes.flatMap((c) => {
      const atMs = num(record(c)?.atMs);
      return atMs === null ? [] : [{ value: shownResponse(record(c)?.value, format, choices, true), atMs }];
    })
    : null;
  const readCount = num(answer?.readAloudCount);
  const awayCount = num(answer?.awayCount), awayMs = num(answer?.awayMs);
  return {
    position,
    questionId,
    templateId,
    standard: template?.standard ?? null,
    wording: template?.wording ?? null,
    level: num(q?.level),
    strand: str(q?.strand),
    format,
    prompt: str(q?.prompt),
    choices,
    figure: figureOf(q?.figure),
    values: valuesOf(answer?.values ?? q?.values),
    answer: str(q?.answer),
    showWork: q?.showWork === true,
    shownAtMs: since(start, answer?.shownAt ?? shownAt),
    answeredAtMs: answer ? since(start, answer.answeredAt) : null,
    response: answer ? shownResponse(answer.response, format, choices, false) : null,
    correct: answer ? bool(answer.correct) : null,
    misconception: answer ? str(answer.misconception) : null,
    timeMs: answer ? num(answer.timeMs) : null,
    changes,
    readAloud: readCount === null ? null : { count: readCount, atMs: list(answer?.readAloudAtMs).flatMap((t) => num(t) ?? []) },
    away: awayCount === null || awayMs === null ? null : { count: awayCount, ms: awayMs },
    work: { required: answer?.workRequired === true, drawing: answer?.drawing === true, typed: answer?.typed === true, strokes: answer?.strokes === true },
  };
}

function questionsOf(s: Raw, start: number): QuestionCopy[] {
  if (!Array.isArray(s.answers) || !Array.isArray(s.shows)) unreadable();
  const stored = storedQuestions(s.stored);
  const places = new Map<number, { questionId: string; answer: Raw | null; shownAt: unknown }>();
  for (const raw of s.shows as unknown[]) {
    const show = record(raw), position = num(show?.position), questionId = str(show?.questionId);
    if (position === null || questionId === null) unreadable();
    places.set(position!, { questionId: questionId!, answer: null, shownAt: show!.shownAt });
  }
  for (const raw of s.answers as unknown[]) {
    const answer = record(raw), position = num(answer?.position), questionId = str(answer?.questionId);
    if (position === null || questionId === null) unreadable();
    places.set(position!, { questionId: questionId!, answer, shownAt: places.get(position!)?.shownAt ?? null });
  }
  return [...places.entries()].sort(([a], [b]) => a - b)
    .map(([position, p]) => questionCopy(position, p.questionId, p.answer, p.shownAt, stored.get(p.questionId) ?? null, start));
}

function factsOf(v: unknown, start: number): AnonymousTestCopy["facts"] {
  const f = record(v);
  if (!f) return null;
  const drawn = new Map(list(record(f.stored)?.facts).flatMap((x) => {
    const fact = record(x);
    return typeof fact?.id === "string" ? [[fact.id, fact] as const] : [];
  }));
  const answers = list(f.answers).map((raw): FactCopy => {
    const a = record(raw), position = num(a?.position), factId = str(a?.factId), atMs = num(a?.atMs);
    if (position === null || factId === null || atMs === null) unreadable();
    const fact = drawn.get(factId!);
    const response = typeof a!.response === "string" && /^\d{0,4}$/.test(a!.response) ? a!.response : null;
    return {
      position: position!, factId: factId!, family: str(fact?.family), a: num(fact?.a), op: str(fact?.op), b: num(fact?.b),
      answer: num(fact?.answer), response, correct: a!.correct === true, atMs: atMs!, serverMs: num(a!.serverMs), browserMs: num(a!.browserMs),
    };
  });
  return { startedAtMs: since(start, f.startedAt), answers: answers.sort((x, y) => x.position - y.position) };
}

function questionnaireOf(v: unknown): AnonymousTestCopy["questionnaire"] {
  const l = record(v);
  if (!l) return null;
  const known = (items: unknown, allowed: readonly string[]) => list(items).filter((x): x is string => typeof x === "string" && allowed.includes(x));
  const answers = {
    styles: known(l.styles, ids(LEARNING_STYLES)),
    interests: known(l.interests, ids(INTERESTS)),
    feeling: oneOf(l.feeling, ids(MATH_FEELINGS)),
    goal: oneOf(l.goal, ids(LEARNING_GOALS)),
    weeklyTime: oneOf(l.weeklyTime, ids(WEEKLY_TIMES)),
  };
  const answered = answers.styles.length || answers.interests.length || answers.feeling || answers.goal || answers.weeklyTime;
  return answered ? answers : null;
}

function profileOf(v: unknown, questions: readonly QuestionCopy[]): Raw | null {
  if (record(v)?.schemaVersion !== PROFILE_VERSION) return null;
  const profile = picked(v, PROFILE_FIELDS)!;
  const responses = new Map(questions.map((q) => [q.questionId, q.response]));
  profile.struggles = list(profile.struggles).map((raw) => {
    const struggle = record(raw);
    if (!struggle) return struggle;
    const all = list(struggle.wrong);
    const kept = all.filter((w) => !fromRemovedRound(str(record(w)?.questionId) ?? ""));
    const misconceptions = kept.length === all.length ? struggle.misconceptions
      : [...new Set(kept.flatMap((w) => str(record(w)?.misconception) ?? []))];
    return { ...struggle, misconceptions, wrong: kept.map((w) => {
      const wrong = record(w);
      return wrong && { ...wrong, response: responses.get(str(wrong.questionId) ?? "") ?? null };
    }) };
  });
  return profile;
}

function deviceOf(v: unknown): AnonymousTestCopy["device"] {
  const d = picked(v, DEVICE_FIELDS);
  if (!d) return null;
  return Object.fromEntries(Object.entries(d).map(([k, x]) => [k, num(x) ?? (typeof x === "string" && /^[a-z]{1,12}$/.test(x) ? x : null)]));
}

export function anonymousTestCopy(source: unknown): AnonymousTestCopy {
  const s = record(source) ?? unreadable();
  const grade = num(s.grade), province = oneOf(s.province, PROVINCES), status = oneOf(s.status, STATUSES);
  const start = typeof s.startedAt === "string" ? Date.parse(s.startedAt) : NaN;
  if (typeof s.id !== "string" || !isGrade(grade) || !province || !status
    || !Number.isFinite(start)) unreadable();
  const breakStarted = since(start, s.breakStartedAt), breakEnded = since(start, s.breakEndedAt);
  const questions = questionsOf(s, start);
  const placement = picked(s.placement, PLACEMENT_FIELDS);
  return {
    copyVersion: COPY_VERSION,
    grade: grade!,
    province: province!,
    testMonth: new Date(start).toISOString().slice(0, 7),
    testFamily: s.testFamily === true,
    status: status!,
    route: oneOf(s.route, ROUTES),
    help: oneOf(s.help, HELP),
    durationMs: since(start, s.completedAt),
    break: breakStarted === null ? null : { startedAtMs: breakStarted, endedAtMs: breakEnded, skipped: bool(s.breakSkipped), ms: num(s.breakMs) },
    device: deviceOf(s.device),
    placement: placement as Partial<Placement> | null,
    questions,
    facts: factsOf(s.facts, start),
    profile: profileOf(s.profile, questions),
    questionnaire: questionnaireOf(s.learning),
  };
}

export function copyPreview(sources: readonly unknown[]) {
  const preview = { tests: 0, copied: 0, questions: 0, facts: 0, profiles: 0, questionnaires: 0 };
  for (const source of sources) {
    const copy = anonymousTestCopy(source);
    if (record(source)?.copied === true) { preview.copied++; continue; }
    preview.tests++;
    preview.questions += copy.questions.length;
    preview.facts += copy.facts?.answers.length ?? 0;
    if (copy.profile) preview.profiles++;
    if (copy.questionnaire) preview.questionnaires++;
  }
  return preview;
}

export interface FamilyCopyStore {
  copySources(): Promise<unknown[]>;
  saveCopy(test: string, copy: AnonymousTestCopy): Promise<boolean>;
  confirmCopies(): Promise<boolean>;
}

export async function copyFamilyTests(store: FamilyCopyStore): Promise<number> {
  const sources = await store.copySources();
  if (!Array.isArray(sources)) unreadable();
  let written = 0;
  for (const source of sources) {
    const copy = anonymousTestCopy(source);
    if (record(source)?.copied === true) continue;
    if (await store.saveCopy((source as Raw).id as string, copy)) written++;
  }
  if (!await store.confirmCopies()) throw new Error("Copy incomplete");
  return written;
}
