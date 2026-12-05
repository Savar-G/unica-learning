// The facts column of a v2 attempt (assessment_v2_attempts.facts, migration 20261205020002_assessment_v2_facts.sql),
// decoded in full by both stores. SQL null is "no step"; anything else that is not a valid step is damaged, never read
// as "no step" and never thrown: the facts step refuses it (facts_damaged) and the placement finishes without it.
import { parseFactsSession, type FactsSession } from "@/lib/assessment-v2";
import type { FactsColumn, FactsDamaged, FactsGuard } from "./types";

export const FACTS_DAMAGED: FactsDamaged = Object.freeze({ damaged: true });

export const isFactsDamaged = (facts: FactsColumn): facts is FactsDamaged => facts !== null && "damaged" in facts;

/**
 * The revisions the facts writer (facts-step.ts) can store with a session: the start is revision 0 and each later write
 * adds 1, and each later write is one answer or the one early end. So the revision is the number of answers, plus 1
 * once an end stored the stop (a stop an answer stored adds nothing). Any other revision is damaged: a token that is
 * not a small whole number cannot guard a write (2^53 + 1 is 2^53, so two writes would both pass it).
 */
const revisionFits = (revision: unknown, session: FactsSession): revision is number => {
  const extra = typeof revision === "number" ? revision - session.answers.length : NaN;
  return extra === 0 || (extra === 1 && session.endedMs !== null);
};

export function decodeFactsColumn(value: unknown): FactsColumn {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return FACTS_DAMAGED;
  const { startedAt, revision, session } = value as Record<string, unknown>;
  if (typeof startedAt !== "string" || !Number.isFinite(Date.parse(startedAt))) return FACTS_DAMAGED;
  const parsed = parseFactsSession(session);
  return parsed && revisionFits(revision, parsed) ? { startedAt, revision, session: parsed } : FACTS_DAMAGED;
}

/**
 * The facts column read as Postgres text (`facts::text`), which keeps the two nulls apart: SQL null is "no step"; a
 * JSON null, or text that is not JSON, is damaged.
 */
export function decodeFactsText(value: unknown): FactsColumn {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return FACTS_DAMAGED;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return FACTS_DAMAGED;
  }
  return parsed === null ? FACTS_DAMAGED : decodeFactsColumn(parsed);
}

/** The completion's condition on the facts column it read. */
export const factsGuardOf = (facts: FactsColumn): FactsGuard => (facts === null ? null : isFactsDamaged(facts) ? "any" : facts.revision);

/** Whether a decoded column matches a completion's condition. */
export function factsMatch(facts: FactsColumn, guard: FactsGuard): boolean {
  if (guard === "any") return true;
  if (isFactsDamaged(facts)) return false;
  return (facts?.revision ?? null) === guard;
}
