import { BC_SKILL_MAP } from "@/lib/assessment/bc-skill-map";
import type { QuestionRef } from "@/lib/question-package";

export type EventSource = "call" | "marking" | "assessment";
export type EventResult = "right" | "wrong" | "blank" | "right_with_help";
export type EvidenceKind = "call" | "scan" | "answer";

export interface NewLearningEvent {
  key: string;
  parentId: string;
  childId: string;
  source: EventSource;
  question: QuestionRef;
  skill: { standard: string; skills: string[] };
  result: EventResult;
  stuckStep: string | null;
  mistake: string | null;
  hints: number;
  timeMs: number | null;
  occurredAt: string;
  evidence: { kind: EvidenceKind; id: string } | null;
}

export interface LearningEvent extends NewLearningEvent {
  id: string;
}

export type AppendResult =
  | { ok: true; created: boolean; event: LearningEvent }
  | { ok: false; error: "invalid"; reason: string }
  | { ok: false; error: "key_conflict"; event: LearningEvent }
  | { ok: false; error: "family_refused"; reason: string };

export interface TimeRange {
  from: string;
  to: string;
}

export interface LearningEventStore {
  insert(event: NewLearningEvent): Promise<{ created: boolean; event: LearningEvent } | { refused: string }>;
  range(childId: string, range: TimeRange): Promise<LearningEvent[]>;
}

export interface LearningEvents {
  append(event: NewLearningEvent): Promise<AppendResult>;
  read(childId: string, range: TimeRange): Promise<LearningEvent[]>;
}

export function learningEvents(store: LearningEventStore): LearningEvents {
  return {
    async append(input) {
      const checked = checkEvent(input);
      if (typeof checked === "string") return { ok: false, error: "invalid", reason: checked };
      const inserted = await store.insert(checked);
      if ("refused" in inserted) return { ok: false, error: "family_refused", reason: inserted.refused };
      const { created, event: stored } = inserted;
      if (!created && !sameEvent(stored, checked)) return { ok: false, error: "key_conflict", event: stored };
      return { ok: true, created, event: stored };
    },
    async read(childId, range) {
      const [from, to] = [utc(range.from), utc(range.to)];
      if (!from || !to || from >= to) throw new RangeError(`learning events: the range ${range.from} to ${range.to} does not end after it starts`);
      return UUID.test(childId) ? store.range(childId.toLowerCase(), { from, to }) : [];
    },
  };
}

function content(e: NewLearningEvent) {
  const q = e.question;
  return [
    e.key, e.parentId, e.childId, e.source,
    q.source === "workbook" ? [q.source, q.workbookId, q.page, q.question] : [q.source, q.assessmentId, q.questionId],
    e.skill.standard, e.skill.skills, e.result, e.stuckStep, e.mistake, e.hints, e.timeMs, new Date(e.occurredAt).toISOString(),
    e.evidence && [e.evidence.kind, e.evidence.id],
  ];
}

const sameEvent = (a: NewLearningEvent, b: NewLearningEvent) => JSON.stringify(content(a)) === JSON.stringify(content(b));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;
const SOURCES: readonly EventSource[] = ["call", "marking", "assessment"];
const RESULTS: readonly EventResult[] = ["right", "wrong", "blank", "right_with_help"];
const EVIDENCE: readonly EvidenceKind[] = ["call", "scan", "answer"];
const STANDARDS = new Set(BC_SKILL_MAP.standards.map((s) => s.code));
const SKILLS = new Set(BC_SKILL_MAP.standards.flatMap((s) => s.skills.map((k) => k.id)));
export const MAX_HINTS = 100;
export const MAX_TIME_MS = 86_400_000;

function utc(time: unknown): string | null {
  if (typeof time !== "string" || !ISO_TIME.test(time)) return null;
  const ms = Date.parse(time);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length >= 1 && v.length <= max && !/[\u0000-\u001f]/.test(v);
const whole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const lowerRef = (q: QuestionRef): QuestionRef => (q.source === "workbook" ? { ...q, workbookId: q.workbookId.toLowerCase() } : { ...q, assessmentId: q.assessmentId.toLowerCase() });

function questionProblem(q: QuestionRef): string | null {
  if (q?.source === "workbook") {
    if (!UUID.test(String(q.workbookId))) return "a workbook question needs the workbook's id";
    if (!whole(q.page, 1, 9999) || !whole(q.question, 1, 9999)) return "a workbook question needs a page number and a question number from 1";
    return null;
  }
  if (q?.source === "assessment") {
    if (!UUID.test(String(q.assessmentId))) return "an assessment question needs the test's id";
    return text(q.questionId, 40) ? null : "an assessment question needs its question id";
  }
  return "the question reference is not a workbook or an assessment question";
}

function checkEvent(e: NewLearningEvent): NewLearningEvent | string {
  if (!text(e.key, 200)) return "the idempotency key must be 1 to 200 characters";
  if (!UUID.test(String(e.parentId)) || !UUID.test(String(e.childId))) return "the parent and the child need their ids";
  if (!SOURCES.includes(e.source)) return `unknown source ${e.source}`;
  const question = questionProblem(e.question);
  if (question) return question;
  if (e.source === "assessment" && e.question.source !== "assessment") return "an assessment event is on an assessment question";
  if (!STANDARDS.has(e.skill?.standard)) return `the BC skill map has no standard ${e.skill?.standard}`;
  if (!Array.isArray(e.skill.skills) || e.skill.skills.length > 20 || !e.skill.skills.every((k) => SKILLS.has(k))) return "every skill must be a skill of the BC skill map";
  if (!RESULTS.includes(e.result)) return `unknown result ${e.result}`;
  if (e.mistake !== null && (e.result !== "wrong" || !text(e.mistake, 40))) return "only a wrong answer has a mistake (a cause id)";
  if (e.stuckStep !== null && (e.result === "right" || !text(e.stuckStep, 40))) return "a right answer with no help has no stuck step";
  if (!whole(e.hints, 0, MAX_HINTS)) return `hints must be a whole number from 0 to ${MAX_HINTS}`;
  if (e.timeMs !== null && !whole(e.timeMs, 0, MAX_TIME_MS)) return "the time spent must be a whole number of milliseconds, at most a day";
  const occurredAt = utc(e.occurredAt);
  if (!occurredAt) return "the time it happened must be an ISO time with its time zone";
  if (e.evidence !== null && (!EVIDENCE.includes(e.evidence?.kind) || !text(e.evidence.id, 100))) return "the evidence needs its kind and its id";
  return { ...e, parentId: e.parentId.toLowerCase(), childId: e.childId.toLowerCase(), question: lowerRef(e.question), occurredAt };
}

export const LEARNING_EVENT_ASSISTANCE = ["independent", "hinted", "demonstrated", "uncertain"] as const;
