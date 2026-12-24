import { RESPONSE_MAX } from "@/lib/assessment/constants";
import { QUESTION_TIME_CAP_MS } from "@/lib/test-api";

export interface AnswerChange {
  value: string;
  atMs: number;
}

export interface AnswerEvents {
  changes: AnswerChange[];
  readAloud: { count: number; atMs: number[] };
  away: { count: number; ms: number };
}

export const ANSWER_CHANGES_MAX = 50;
export const READ_ALOUD_TIMES_MAX = 20;
export const EVENT_COUNT_MAX = 1000;

type Parsed<T> = T | undefined;

const time = (raw: unknown): Parsed<number> =>
  typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.min(Math.round(raw), QUESTION_TIME_CAP_MS) : undefined;
const count = (raw: unknown): Parsed<number> =>
  typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? Math.min(Math.round(raw), EVENT_COUNT_MAX) : undefined;
const record = (raw: unknown): Record<string, unknown> | undefined =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;

function all<T>(items: unknown[], parse: (item: unknown) => Parsed<T>): Parsed<T[]> {
  const out: T[] = [];
  for (const item of items) {
    const parsed = parse(item);
    if (parsed === undefined) return undefined;
    out.push(parsed);
  }
  return out;
}

function change(raw: unknown): Parsed<AnswerChange> {
  const c = record(raw);
  const atMs = time(c?.atMs);
  if (typeof c?.value !== "string" || atMs === undefined) return undefined;
  return { value: [...c.value].slice(0, RESPONSE_MAX).join(""), atMs };
}

export function parseAnswerEvents(raw: unknown): AnswerEvents | null {
  const events = record(raw);
  const read = record(events?.readAloud);
  const away = record(events?.away);
  if (!events || !Array.isArray(events.changes) || !read || !Array.isArray(read.atMs) || !away) return null;
  const changes = all(events.changes.slice(0, ANSWER_CHANGES_MAX), change);
  const readTimes = all(read.atMs, time);
  const readCount = count(read.count);
  const awayCount = count(away.count);
  const awayMs = time(away.ms);
  if (!changes || !readTimes || readCount === undefined || awayCount === undefined || awayMs === undefined) return null;
  return {
    changes,
    readAloud: { count: Math.min(Math.max(readCount, readTimes.length), EVENT_COUNT_MAX), atMs: readTimes.slice(0, READ_ALOUD_TIMES_MAX) },
    away: { count: awayCount, ms: awayMs },
  };
}

export function mergeEvents(earlier: AnswerEvents | null, earlierMs: number, later: AnswerEvents | null): AnswerEvents | null {
  if (!later) return earlier;
  const shift = (atMs: number) => Math.min(Math.max(0, Math.round(earlierMs + atMs)), QUESTION_TIME_CAP_MS);
  const before = earlier ?? { changes: [], readAloud: { count: 0, atMs: [] }, away: { count: 0, ms: 0 } };
  return {
    changes: [...before.changes, ...later.changes.map((c) => ({ value: c.value, atMs: shift(c.atMs) }))].slice(0, ANSWER_CHANGES_MAX),
    readAloud: {
      count: Math.min(before.readAloud.count + later.readAloud.count, EVENT_COUNT_MAX),
      atMs: [...before.readAloud.atMs, ...later.readAloud.atMs.map(shift)].slice(0, READ_ALOUD_TIMES_MAX),
    },
    away: { count: Math.min(before.away.count + later.away.count, EVENT_COUNT_MAX), ms: Math.min(before.away.ms + later.away.ms, QUESTION_TIME_CAP_MS) },
  };
}

export function answerRecorder(shown = "") {
  const changes: AnswerChange[] = [];
  const readAloud = { count: 0, atMs: [] as number[] };
  const away = { count: 0, ms: 0 };
  let hiddenAt: number | null = null;
  let last = shown;
  const ms = (at: number) => Math.min(Math.max(0, Math.round(at)), QUESTION_TIME_CAP_MS);
  return {
    change(value: string, at: number) {
      if (value === last) return;
      last = value;
      if (changes.length < ANSWER_CHANGES_MAX) changes.push({ value, atMs: ms(at) });
    },
    readAloud(at: number) {
      readAloud.count = Math.min(readAloud.count + 1, EVENT_COUNT_MAX);
      if (readAloud.atMs.length < READ_ALOUD_TIMES_MAX) readAloud.atMs.push(ms(at));
    },
    hidden(at: number) {
      if (hiddenAt !== null) return;
      hiddenAt = at;
      away.count = Math.min(away.count + 1, EVENT_COUNT_MAX);
    },
    visible(at: number) {
      if (hiddenAt === null) return;
      away.ms = ms(away.ms + Math.max(0, at - hiddenAt));
      hiddenAt = null;
    },
    events(at: number): AnswerEvents {
      const running = hiddenAt === null ? 0 : Math.max(0, at - hiddenAt);
      return { changes: [...changes], readAloud: { count: readAloud.count, atMs: [...readAloud.atMs] }, away: { count: away.count, ms: ms(away.ms + running) } };
    },
  };
}
