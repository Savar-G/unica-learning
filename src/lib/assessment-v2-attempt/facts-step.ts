// The facts step of a v2 attempt (UNI-322): start it, read it, answer its facts and end it early. The server measures
// every time from the step's stored start, so the browser clock never decides when the time is up or how fast a child
// was. The step is stored beside the attempt (assessment_v2_attempts.facts); its result goes into the result record when
// the test finishes and never changes the placement.
//
// Each call checks the caller first, then the payload, then the attempt. A write is stored only over the revision it
// read and only while the attempt is in progress; when another write came first, the call reads the step again and
// makes its own change again (WRITE_TRIES times, then busy). So an early end always takes effect unless the step had
// already ended, and an answer stored meanwhile is kept and comes before the stop.
//
// One answer at a time (rule F12): an answer to fact n+1 that arrives before answer n is stored is refused as
// not_current_fact and stores nothing. The server measures an answer's time from its arrival, so an answer that arrived
// before the one before it was stored would be timed from the wrong place. A running view carries `answerToken`, the
// token of the fact the step is on (factsAnswerToken: signed with the step's own key, bound to the attempt and the
// position). The server gives position n+1's token only in a view made after answer n was stored (the reply that
// stored it, or a later read), and submitFactAnswer stores an answer only with its position's token. So the screen
// (UNI-344) sends each answer with the answerToken of the latest view; it may show the next fact at once (the view's
// `facts`), but it sends that answer only after the reply that saved the one before. A token from before a time out
// still works for an answer inside the late margin.
//
// Refusals: step_ended (after an early end, or past the late margin of a time out), not_current_fact (not the fact the
// step is on), already_answered (this fact already has its answer), step_full (the step holds maxAnswers),
// attempt_finished, attempt_expired, facts_damaged (the stored step cannot be read), bad_answer (not 1 to 3 digits or ""),
// bad_request (a missing fact id or answer token). A wrong answer token is not_current_fact.
import {
  DEFAULT_FACTS_RULES, endFacts, factsResult, factsResultView, factsView, parseFactResponse, startFacts, submitFact,
  type FactRefusal, type FactsEndedView, type FactsSession, type FactsStepView,
} from "@/lib/assessment-v2";
import { isFactTime } from "@/lib/facts-api";
import { factsAnswerToken, isFactsAnswerToken, isFactsDamaged, newAnswerKey } from "./facts-record";
import { hasNul } from "./http";
import { authorized, BUSY, current, factsAtMs, isError, iso, refuse, WRITE_TRIES, type Caller } from "./service";
import type { AssessmentV2Store, AttemptV2Error, AttemptV2Outcome, AttemptV2Row, FactsStepRecord, StoredAttemptV2 } from "./types";

export interface FactsDeps { store: AssessmentV2Store; now: () => number }

/** A running step's view, with the token the answer to its current fact must carry. */
export type RunningFactsV2View = Extract<FactsStepView, { status: "running" }> & { answerToken: string };
/** What the facts screen gets: "not_started" before the step starts, then the step's view. */
export type FactsStepV2View = { status: "not_started"; seconds: number } | RunningFactsV2View | FactsEndedView;
export type FactsStepOutcome = AttemptV2Outcome<{ facts: FactsStepV2View }>;

const MAX_FACT_ID = 20;
const MAX_ANSWER_TOKEN = 64;

const REFUSED: Record<FactRefusal, () => AttemptV2Error> = {
  "bad-time": () => refuse("bad_request", "The server time is not a time."),
  "bad-answer": () => refuse("bad_answer", "A fact answer is empty or 1 to 3 digits."),
  full: () => refuse("step_full", "The facts step holds no more answers."),
  ended: () => refuse("step_ended", "The facts step has ended."),
  answered: () => refuse("already_answered", "This fact is already answered."),
  "wrong-fact": () => refuse("not_current_fact", "This is not the fact the step is on."),
};
const NOT_FOUND = () => refuse("not_found", "No test was found.");
const NOT_STARTED = () => refuse("bad_request", "The facts step has not started.");
const DAMAGED = () => refuse("facts_damaged", "The facts step cannot be read.");
const NOT_STARTED_VIEW: FactsStepV2View = { status: "not_started", seconds: DEFAULT_FACTS_RULES.seconds };
/**
 * A finished or expired test with no facts step to show (the step never started, or its column was damaged): the step
 * reads as ended before it ran, with nothing answered and its clock at 0. It never reads as not started (a start is
 * refused once the test is finished or expired) and never as damaged (the test closed without the step).
 */
const NO_STEP_VIEW: FactsStepV2View = { status: "ended", seconds: DEFAULT_FACTS_RULES.seconds, elapsedMs: 0, answered: 0, endedBy: "early" };

const ok = (facts: FactsStepV2View): FactsStepOutcome => ({ ok: true, facts });
/** The step's view at the server's time; a running one carries the token of the fact it is on. */
function viewOf(facts: FactsStepRecord, attemptId: string, nowMs: number): FactsStepV2View {
  const view = factsView(facts.session, factsAtMs(facts, nowMs));
  return view.status === "running" ? { ...view, answerToken: factsAnswerToken(facts, attemptId, facts.session.answers.length) } : view;
}

/** The step frozen where the attempt closed (`closedMs`), or where its stop was stored. */
const frozenAt = (facts: FactsStepRecord, closedMs: number): FactsEndedView => factsResultView(factsResult(facts.session, factsAtMs(facts, closedMs)));

/** A planned write: the step to store, or the answer to give without a write. */
type Plan = { save: FactsSession } | { reply: FactsStepOutcome };

/**
 * Makes a facts write from the attempt as it stands, and stores it over the revision it read. When another write came
 * first, the attempt is read again and the plan made again on it.
 */
async function write(store: AssessmentV2Store, found: StoredAttemptV2, nowMs: number, plan: (facts: FactsStepRecord | null, attempt: AttemptV2Row) => Plan): Promise<FactsStepOutcome> {
  let stored = found;
  for (let tries = 0; tries < WRITE_TRIES; tries++) {
    const open = await current(store, stored, nowMs);
    if (!open) return NOT_FOUND();
    const { attempt } = open;
    if (attempt.status === "expired") return refuse("attempt_expired", "This test has expired. Start a new one.");
    if (attempt.status !== "in_progress") return refuse("attempt_finished", "This test is finished.");
    if (isFactsDamaged(attempt.facts)) return DAMAGED();
    const before = attempt.facts;
    const planned = plan(before, attempt);
    if ("reply" in planned) return planned.reply;
    const record: FactsStepRecord = {
      startedAt: before?.startedAt ?? iso(nowMs), revision: (before?.revision ?? -1) + 1, session: planned.save, answerKey: before?.answerKey ?? newAnswerKey(),
    };
    if (await store.saveFacts(attempt.id, record, before?.revision ?? null)) return ok(viewOf(record, attempt.id, nowMs));
    const again = await store.readAttempt(attempt.id);
    if (!again) return NOT_FOUND();
    stored = again;
  }
  return BUSY();
}

/** Starts the facts step at the server's time. A step already started is given as it stands. */
export async function startFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  return write(input.store, found, nowMs, (facts, attempt) =>
    facts ? { reply: ok(viewOf(facts, attempt.id, nowMs)) } : { save: startFacts({ grade: attempt.grade, seed: attempt.seed, rules: DEFAULT_FACTS_RULES }) });
}

/**
 * The facts step as it stands, with its clock at the server's time. The attempt's status comes first, so a view never
 * contradicts the next call (a closed attempt refuses every facts write): a finished attempt gives the frozen view of
 * its result, an expired one the step stopped where its stop was stored or where the attempt timed out, and either
 * gives NO_STEP_VIEW when it has no readable step. Neither ever runs. Only an open attempt reads as not started or
 * damaged.
 */
export async function readFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  const stored = await current(input.store, found, nowMs);
  if (!stored) return NOT_FOUND();
  const { attempt } = stored;
  const { facts } = attempt;
  if (attempt.status !== "in_progress") {
    const final = attempt.status === "completed" ? attempt.result?.facts : null;
    if (final) return ok(factsResultView(final));
    if (facts === null || isFactsDamaged(facts)) return ok(NO_STEP_VIEW);
    const closedAt = attempt.status === "completed" ? attempt.completedAt ?? attempt.resumeUntil : attempt.resumeUntil;
    return ok(frozenAt(facts, Date.parse(closedAt)));
  }
  if (facts === null) return ok(NOT_STARTED_VIEW);
  if (isFactsDamaged(facts)) return DAMAGED();
  return ok(viewOf(facts, attempt.id, nowMs));
}

export interface FactAnswerInputV2 { factId: unknown; response: unknown; browserMs?: unknown; answerToken: unknown }

/**
 * Marks the answer to the fact the step is on, timed by the server from its arrival. An empty response skips the fact.
 * The answer is stored only with the answer token of its position (rule F12); a wrong token is not_current_fact.
 */
export async function submitFactAnswer(input: Caller & FactsDeps & FactAnswerInputV2): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  const { factId, response, browserMs = null, answerToken } = input;
  if (typeof factId !== "string" || factId.length === 0 || factId.length > MAX_FACT_ID || hasNul(factId)) return refuse("bad_request", "The fact id is missing.");
  if (typeof answerToken !== "string" || answerToken.length === 0 || answerToken.length > MAX_ANSWER_TOKEN) return refuse("bad_request", "The answer token is missing.");
  if (typeof response !== "string" || !parseFactResponse(response)) return REFUSED["bad-answer"]();
  if (!isFactTime(browserMs)) return refuse("bad_request", "The fact time must be a number of 0 or more.");
  return write(input.store, found, nowMs, (facts, attempt) => {
    if (!facts) return { reply: NOT_STARTED() };
    const submitted = submitFact(facts.session, { factId, response, atMs: factsAtMs(facts, nowMs), browserMs });
    if (!submitted.ok) return { reply: REFUSED[submitted.reason]() };
    // Checked on the step as it stands at this write (again on a retry): an answer sent before the one before it was stored has an older token.
    return isFactsAnswerToken(answerToken, facts, attempt.id, facts.session.answers.length) ? { save: submitted.session } : { reply: REFUSED["wrong-fact"]() };
  });
}

/** Ends the facts step at the server's time; its clock stays where it stopped. A step whose stop is stored is given as it stands. */
export async function endFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  return write(input.store, found, nowMs, (facts, attempt) => {
    if (!facts) return { reply: NOT_STARTED() };
    const ended = endFacts(facts.session, factsAtMs(facts, nowMs));
    return ended === facts.session ? { reply: ok(viewOf(facts, attempt.id, nowMs)) } : { save: ended };
  });
}
