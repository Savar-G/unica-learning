// The facts step of a v2 attempt (UNI-322): start it, read it, answer its facts and end it early. The server measures
// every time from the step's stored start, so the browser clock never decides when the time is up. The step is stored
// beside the attempt (assessment_v2_attempts.facts); its result goes into the result record when the test finishes and
// never changes the placement.
import { DEFAULT_FACTS_RULES, endFacts, factsView, startFacts, submitFact, type FactRefusal, type FactsSession, type FactsStepView } from "@/lib/assessment-v2";
import { isFactResponse, isFactTime } from "@/lib/facts-api";
import { hasNul } from "./http";
import { authorized, current, factsAtMs, isError, iso, refuse, type Caller } from "./service";
import type { AssessmentV2Store, AttemptV2Error, AttemptV2Outcome, FactsStepRecord, StoredAttemptV2 } from "./types";

export interface FactsDeps { store: AssessmentV2Store; now: () => number }

/** What the facts screen gets: "not_started" before the step starts, then the step's view. */
export type FactsStepV2View = { status: "not_started"; seconds: number } | FactsStepView;
export type FactsStepOutcome = AttemptV2Outcome<{ facts: FactsStepV2View }>;

const MAX_FACT_ID = 20;

const REFUSED: Record<FactRefusal, () => AttemptV2Error> = {
  ended: () => refuse("not_in_progress", "The facts step has ended."),
  answered: () => refuse("already_answered", "This fact is already answered."),
  "wrong-fact": () => refuse("wrong_question", "This is not the fact the step is on."),
  "bad-time": () => refuse("bad_request", "The answer came before the last one."),
};

const viewOf = (facts: FactsStepRecord | null, nowMs: number): FactsStepV2View =>
  facts ? factsView(facts.session, factsAtMs(facts, nowMs)) : { status: "not_started", seconds: DEFAULT_FACTS_RULES.seconds };

/** The attempt when the caller may see it and it is still in progress. */
async function openAttempt(input: Caller & FactsDeps, nowMs: number): Promise<StoredAttemptV2 | AttemptV2Error> {
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  const stored = await current(input.store, found, nowMs);
  if (!stored) return refuse("not_found", "No test was found.");
  if (stored.attempt.status === "expired") return refuse("expired", "This test has expired. Start a new one.");
  if (stored.attempt.status !== "in_progress") return refuse("not_in_progress", "This test is finished.");
  return stored;
}

/**
 * Stores the step over the revision it was read at, and gives its view. When another write came first, the step is
 * read again: an attempt no longer open is refused, and a changed step asks the screen to read it again.
 */
async function save(input: Caller & FactsDeps, stored: StoredAttemptV2, session: FactsSession, nowMs: number): Promise<FactsStepOutcome> {
  const before = stored.attempt.facts;
  const facts: FactsStepRecord = { startedAt: before?.startedAt ?? iso(nowMs), revision: (before?.revision ?? -1) + 1, session };
  if (await input.store.saveFacts(stored.attempt.id, facts, before?.revision ?? null)) return { ok: true, facts: viewOf(facts, nowMs) };
  const again = await openAttempt(input, nowMs);
  if (isError(again)) return again;
  return refuse("already_answered", "The facts step changed. Read it again.");
}

/** Starts the facts step at the server's time. A step already started is given as it stands. */
export async function startFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const stored = await openAttempt(input, nowMs);
  if (isError(stored)) return stored;
  if (stored.attempt.facts) return { ok: true, facts: viewOf(stored.attempt.facts, nowMs) };
  const session = startFacts({ grade: stored.attempt.grade, seed: stored.attempt.seed, rules: DEFAULT_FACTS_RULES });
  const saved = await save(input, stored, session, nowMs);
  if (saved.ok) return saved;
  // Another start came first: give the step it stored.
  const again = await openAttempt(input, nowMs);
  return isError(again) ? again : { ok: true, facts: viewOf(again.attempt.facts, nowMs) };
}

/** The facts step as it stands, with its clock at the server's time (stopped where the step ended). */
export async function readFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  return { ok: true, facts: viewOf(found.attempt.facts, nowMs) };
}

export interface FactAnswerInputV2 { factId: unknown; response: unknown; browserMs?: unknown }

/** Marks the answer to the fact the step is on, timed by the server. An empty response skips the fact. */
export async function submitFactAnswer(input: Caller & FactsDeps & FactAnswerInputV2): Promise<FactsStepOutcome> {
  const { factId, response, browserMs = null } = input;
  if (typeof factId !== "string" || factId.length === 0 || factId.length > MAX_FACT_ID || hasNul(factId)) return refuse("bad_request", "The fact id is missing.");
  if (!isFactResponse(response)) return refuse("bad_request", "A fact answer is empty or up to three digits.");
  if (!isFactTime(browserMs)) return refuse("bad_request", "The fact time must be a number of 0 or more.");
  const nowMs = input.now();
  const stored = await openAttempt(input, nowMs);
  if (isError(stored)) return stored;
  const { facts } = stored.attempt;
  if (!facts) return refuse("bad_request", "The facts step has not started.");
  const submitted = submitFact(facts.session, { factId, response, atMs: factsAtMs(facts, nowMs), browserMs });
  if (!submitted.ok) return REFUSED[submitted.reason]();
  return save(input, stored, submitted.session, nowMs);
}

/** Ends the facts step early at the server's time; its clock stays where it stopped. A step that already ended is given as it stands. */
export async function endFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const stored = await openAttempt(input, nowMs);
  if (isError(stored)) return stored;
  const { facts } = stored.attempt;
  if (!facts) return refuse("bad_request", "The facts step has not started.");
  const ended = endFacts(facts.session, factsAtMs(facts, nowMs));
  if (ended === facts.session) return { ok: true, facts: viewOf(facts, nowMs) };
  return save(input, stored, ended, nowMs);
}
