// The facts column of a v2 attempt (assessment_v2_attempts.facts, migration 20261205020002_assessment_v2_facts.sql),
// decoded in full by both stores. SQL null is "no step"; anything else that is not a valid step is damaged, never read
// as "no step" and never thrown: the facts step refuses it (facts_damaged) and the placement finishes without it.
//
// One rule decodes a stored step: replay. A record is valid only if the writer (facts-step.ts over startFacts,
// submitFact and endFacts) makes it again, field for field, from the attempt's own grade and seed (from the attempt
// row, never from the record), with the revision counted as the writer counts it. No check here is case by case.
import { replayFactsSession } from "@/lib/assessment-v2";
import type { FactsColumn, FactsDamaged, FactsGuard } from "./types";

export const FACTS_DAMAGED: FactsDamaged = Object.freeze({ damaged: true });

export const isFactsDamaged = (facts: FactsColumn): facts is FactsDamaged => facts !== null && "damaged" in facts;

/** The attempt row a facts column belongs to: the grade and seed its facts come from, and its open window. */
export interface FactsOwner { grade: number; seed: number; resumeUntil: string }

/** No facts step started before this. */
const EARLIEST_START_MS = Date.parse("2020-01-01T00:00:00.000Z");
/**
 * A step starts only while its attempt is open (at or before resume_until, which only moves later), so a start after
 * resume_until is not one the writer stores. The hour of slack keeps a real step readable if resume_until is ever moved
 * a little earlier or a server's clock steps; the bound is what keeps every time of the step one a Date can hold.
 */
const START_SLACK_MS = 3_600_000;
const RECORD_KEYS = ["startedAt", "revision", "session"];

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A start the writer stores: `new Date(ms).toISOString()` of a time from 2020 to the attempt's window (plus slack). */
function startFits(startedAt: unknown, owner: FactsOwner): startedAt is string {
  if (typeof startedAt !== "string") return false;
  const ms = Date.parse(startedAt);
  return ms >= EARLIEST_START_MS && ms <= Date.parse(owner.resumeUntil) + START_SLACK_MS && new Date(ms).toISOString() === startedAt;
}

/**
 * The facts column decoded by replay. The writer stores revision 0 at the start and one more on each later write (an
 * answer, or the one end that stores a stop), so a revision one above the answers says an end was written: the replay
 * gives the stored stop through endFacts, and the rebuilt revision must equal the stored one.
 */
export function decodeFactsColumn(value: unknown, owner: FactsOwner): FactsColumn {
  if (value === null || value === undefined) return null;
  if (!isRec(value) || Object.keys(value).length !== RECORD_KEYS.length || !RECORD_KEYS.every((k) => Object.hasOwn(value, k))) return FACTS_DAMAGED;
  const { startedAt, revision, session } = value;
  if (!startFits(startedAt, owner)) return FACTS_DAMAGED;
  const stored = isRec(session) && Array.isArray(session.answers) ? session.answers.length : NaN;
  const replayed = replayFactsSession(session, owner, revision === stored + 1);
  if (!replayed || replayed.writes !== revision) return FACTS_DAMAGED;
  return { startedAt, revision: replayed.writes, session: replayed.session };
}

/**
 * The facts column read as Postgres text (`facts::text`), which keeps the two nulls apart: SQL null is "no step"; a
 * JSON null, or text that is not JSON, is damaged.
 */
export function decodeFactsText(value: unknown, owner: FactsOwner): FactsColumn {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return FACTS_DAMAGED;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return FACTS_DAMAGED;
  }
  return parsed === null ? FACTS_DAMAGED : decodeFactsColumn(parsed, owner);
}

/** The completion's condition on the facts column it read. */
export const factsGuardOf = (facts: FactsColumn): FactsGuard => (facts === null ? null : isFactsDamaged(facts) ? "any" : facts.revision);

/** Whether a decoded column matches a completion's condition. */
export function factsMatch(facts: FactsColumn, guard: FactsGuard): boolean {
  if (guard === "any") return true;
  if (isFactsDamaged(facts)) return false;
  return (facts?.revision ?? null) === guard;
}
