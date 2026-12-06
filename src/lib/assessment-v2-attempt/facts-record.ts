// The stored facts values of a v2 attempt: the facts column (assessment_v2_attempts.facts, migration
// 20261205020002_assessment_v2_facts.sql) and the facts result inside the result record. Both stores read them through
// readStoredFacts, once per read, before any replay or use, so a value edited outside the app never throws and never
// leaves a write busy for ever: a facts column outside the writer's bounds is damaged (the facts step refuses it with
// facts_damaged and the placement finishes without it), and a facts result outside them reads as `facts: null` (the
// placement result stays). SQL null is "no step", never damaged.
//
// One rule decodes a stored step: replay. A record is valid only if the writer (facts-step.ts over startFacts,
// submitFact and endFacts) makes it again, field for field, from the attempt's own grade and seed (from the attempt
// row, never from the record), on rules inside the writer's bounds (factsRulesProblem: at most 600 answers, so a replay
// is bounded), with the revision counted as the writer counts it. No check here is case by case.
//
// Known limits (Savar, 2026-12-05): a value edited outside the app is bounded only where that is cheap, and the rest is
// not supported, because it needs a stored value the service never writes. So an edited `result.facts` may report
// `answered` counts above what the step can hold (factsResultOf checks each line's own bounds, not the lines against
// the step), and an oversized edited facts value is scanned and parsed before it is refused.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { factsResultOf, replayFactsSession } from "@/lib/assessment-v2";
import type { AttemptV2Result, FactsColumn, FactsDamaged, FactsGuard, FactsStepRecord } from "./types";

export const FACTS_DAMAGED: FactsDamaged = Object.freeze({ damaged: true });

export const isFactsDamaged = (facts: FactsColumn): facts is FactsDamaged => facts !== null && "damaged" in facts;

/** The attempt row a facts column belongs to: the grade and seed its facts come from, and its open window. */
export interface FactsOwner { grade: number; seed: number; resumeUntil: string }

/** No facts step started before this. */
const EARLIEST_START_MS = Date.parse("2020-01-01T00:00:00.000Z");
/**
 * A step starts only while its attempt is open (at or before resume_until, which only moves later), so a start after
 * resume_until is not one the writer stores. The hour of slack keeps a real step readable if resume_until is ever moved
 * a little earlier or a server's clock steps.
 */
const START_SLACK_MS = 3_600_000;
/** The largest time a Date holds (8.64e15 ms either side of 1970). */
const DATE_LIMIT_MS = 8.64e15;
const RECORD_KEYS = ["startedAt", "revision", "session", "answerKey"];
/** The step's answer key: 32 random bytes, base64url. */
const ANSWER_KEY = /^[A-Za-z0-9_-]{43}$/;
/**
 * The revision as Postgres prints it in `facts::text`: a whole number, with trailing zeros after a point allowed (jsonb
 * keeps `1.0`, and `'1.0'::jsonb = '1'::jsonb`, so the revision guard still matches it). Postgres prints no exponent.
 * Any other number (`1.00000000000000001`, which JSON.parse rounds to 1 but the jsonb guard never matches) is damaged.
 */
const REVISION_TEXT = /"revision"\s*:\s*(-?[0-9][0-9.eE+-]*)/g;
const WHOLE_TEXT = /^(0|[1-9][0-9]*)(\.0+)?$/;

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A new step's answer key: never sent, it signs the answer tokens (factsAnswerToken). */
export const newAnswerKey = (): string => randomBytes(32).toString("base64url");

/** A start the writer stores: `new Date(ms).toISOString()` of a time from 2020 to the attempt's window (plus slack). */
function startMs(startedAt: unknown, owner: FactsOwner): number | null {
  if (typeof startedAt !== "string") return null;
  const ms = Date.parse(startedAt);
  return ms >= EARLIEST_START_MS && ms <= Date.parse(owner.resumeUntil) + START_SLACK_MS && new Date(ms).toISOString() === startedAt ? ms : null;
}

/**
 * The facts column decoded by replay. The writer stores revision 0 at the start and one more on each later write (an
 * answer, or the one end that stores a stop), so a revision one above the answers says an end was written: the replay
 * gives the stored stop through endFacts, and the rebuilt revision must equal the stored one. Every time of the step,
 * added to its start (up to its time limit and late margin), must be one a Date holds.
 */
export function decodeFactsColumn(value: unknown, owner: FactsOwner): FactsColumn {
  if (value === null || value === undefined) return null;
  if (!isRec(value) || Object.keys(value).length !== RECORD_KEYS.length || !RECORD_KEYS.every((k) => Object.hasOwn(value, k))) return FACTS_DAMAGED;
  const { startedAt, revision, session, answerKey } = value;
  const started = startMs(startedAt, owner);
  if (started === null || typeof answerKey !== "string" || !ANSWER_KEY.test(answerKey)) return FACTS_DAMAGED;
  const stored = isRec(session) && Array.isArray(session.answers) ? session.answers.length : NaN;
  const replayed = replayFactsSession(session, owner, revision === stored + 1);
  if (!replayed || replayed.writes !== revision) return FACTS_DAMAGED;
  const { rules } = replayed.session;
  if (started + rules.seconds * 1000 + rules.lateMs > DATE_LIMIT_MS) return FACTS_DAMAGED;
  return { startedAt: startedAt as string, revision: replayed.writes, session: replayed.session, answerKey };
}

/**
 * The facts column read as Postgres text (`facts::text`), which keeps the two nulls apart and every number as stored:
 * SQL null is "no step"; a JSON null, text that is not JSON, or a revision that is not exactly a whole number (see
 * REVISION_TEXT) is damaged. A valid record's strings hold no quote, so its text holds exactly one revision key.
 */
export function decodeFactsText(value: unknown, owner: FactsOwner): FactsColumn {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return FACTS_DAMAGED;
  const revisions = [...value.matchAll(REVISION_TEXT)];
  if (revisions.length !== 1 || !WHOLE_TEXT.test(revisions[0][1])) return FACTS_DAMAGED;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return FACTS_DAMAGED;
  }
  return parsed === null ? FACTS_DAMAGED : decodeFactsColumn(parsed, owner);
}

/**
 * The result record with its facts result inside the writer's bounds (factsResultOf), or `facts: null` when it is not;
 * the placement result stays. A record with no facts key (finished before the facts step) keeps none.
 */
function decodeResult(value: unknown): AttemptV2Result | null {
  if (!isRec(value)) return null;
  // The placement part is read with a shape check and a cast, as before the facts step.
  const result = value as unknown as AttemptV2Result;
  if (!Object.hasOwn(value, "facts")) return result;
  return { ...result, facts: value.facts === null ? null : factsResultOf(value.facts) };
}

/** The stored facts values of an attempt row, as a store reads them. */
export interface StoredFactsValues { facts: FactsColumn; result: AttemptV2Result | null }

/**
 * The one bounds check of every stored value the facts and result code reads, run once by each store on each read:
 * the facts column (as Postgres text from the Supabase store, as JSON from the memory store) and the result record.
 */
export function readStoredFacts(row: { facts: unknown; result: unknown }, owner: FactsOwner, form: "text" | "json"): StoredFactsValues {
  return { facts: form === "text" ? decodeFactsText(row.facts, owner) : decodeFactsColumn(row.facts, owner), result: decodeResult(row.result) };
}

/**
 * The token that lets an answer to the fact at `position` be stored: an HMAC of the attempt and the position under the
 * step's answer key, which never leaves the server. The server gives position n+1's token only in a view read or
 * written after answer n was stored, so an answer sent before that cannot carry it (rule F12).
 */
export const factsAnswerToken = (record: FactsStepRecord, attemptId: string, position: number): string =>
  createHmac("sha256", record.answerKey).update(`assessment-v2-facts:${attemptId}:${position}`).digest("base64url");

/** Whether `token` is the token of the fact at `position` (constant time). */
export function isFactsAnswerToken(token: string, record: FactsStepRecord, attemptId: string, position: number): boolean {
  const want = Buffer.from(factsAnswerToken(record, attemptId, position));
  const got = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The completion's condition on the facts column it read. */
export const factsGuardOf = (facts: FactsColumn): FactsGuard => (facts === null ? null : isFactsDamaged(facts) ? "any" : facts.revision);

/** Whether a decoded column matches a completion's condition. */
export function factsMatch(facts: FactsColumn, guard: FactsGuard): boolean {
  if (guard === "any") return true;
  if (isFactsDamaged(facts)) return false;
  return (facts?.revision ?? null) === guard;
}
