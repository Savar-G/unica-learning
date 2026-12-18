import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { factsResultOf, replayFactsSession } from "@/lib/assessment-v2";
import type { AttemptV2Result, FactsColumn, FactsDamaged, FactsGuard, FactsStepRecord } from "./types";

export const FACTS_DAMAGED: FactsDamaged = Object.freeze({ damaged: true });

export const isFactsDamaged = (facts: FactsColumn): facts is FactsDamaged => facts !== null && "damaged" in facts;

export interface FactsOwner { grade: number; seed: number; resumeUntil: string }

const EARLIEST_START_MS = Date.parse("2020-01-01T00:00:00.000Z");
const START_SLACK_MS = 3_600_000;
const DATE_LIMIT_MS = 8.64e15;
const RECORD_KEYS = ["startedAt", "revision", "session", "answerKey"];
const ANSWER_KEY = /^[A-Za-z0-9_-]{43}$/;
// External (PostgreSQL jsonb / JS Number): jsonb compares numbers as exact numeric whereas JSON.parse rounds values like 1.00000000000000001 to 1.
const REVISION_TEXT = /"revision"\s*:\s*(-?[0-9][0-9.eE+-]*)/g;
const WHOLE_TEXT = /^(0|[1-9][0-9]*)(\.0+)?$/;

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const newAnswerKey = (): string => randomBytes(32).toString("base64url");

function startMs(startedAt: unknown, owner: FactsOwner): number | null {
  if (typeof startedAt !== "string") return null;
  const ms = Date.parse(startedAt);
  return ms >= EARLIEST_START_MS && ms <= Date.parse(owner.resumeUntil) + START_SLACK_MS && new Date(ms).toISOString() === startedAt ? ms : null;
}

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

// External (PostgreSQL / PostgREST): returns both SQL NULL and 'null'::jsonb as JSON null, requiring facts::text reads to distinguish them.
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

function decodeResult(value: unknown): AttemptV2Result | null {
  if (!isRec(value)) return null;
  const result = value as unknown as AttemptV2Result;
  if (!Object.hasOwn(value, "facts")) return result;
  return { ...result, facts: value.facts === null ? null : factsResultOf(value.facts) };
}

export interface StoredFactsValues { facts: FactsColumn; result: AttemptV2Result | null }

export function readStoredFacts(row: { facts: unknown; result: unknown }, owner: FactsOwner, form: "text" | "json"): StoredFactsValues {
  return { facts: form === "text" ? decodeFactsText(row.facts, owner) : decodeFactsColumn(row.facts, owner), result: decodeResult(row.result) };
}

export const factsAnswerToken = (record: FactsStepRecord, attemptId: string, position: number): string =>
  createHmac("sha256", record.answerKey).update(`assessment-v2-facts:${attemptId}:${position}`).digest("base64url");

export function isFactsAnswerToken(token: string, record: FactsStepRecord, attemptId: string, position: number): boolean {
  const want = Buffer.from(factsAnswerToken(record, attemptId, position));
  const got = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

export const factsGuardOf = (facts: FactsColumn): FactsGuard => (facts === null ? null : isFactsDamaged(facts) ? "any" : facts.revision);

export function factsMatch(facts: FactsColumn, guard: FactsGuard): boolean {
  if (guard === "any") return true;
  if (isFactsDamaged(facts)) return false;
  return (facts?.revision ?? null) === guard;
}
