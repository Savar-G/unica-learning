import {
  DEFAULT_FACTS_RULES, endFacts, factsClock, factsResult, factsResultView, factsView, parseFactResponse, startFacts, submitFact,
  type FactRefusal, type FactsEndedView, type FactsSession, type FactsStepView,
} from "@/lib/assessment-v2";
import { isFactTime } from "@/lib/facts-api";
import { factsAnswerToken, isFactsAnswerToken, isFactsDamaged, newAnswerKey } from "./facts-record";
import { hasNul } from "./http";
import { authorized, BUSY, current, factsAtMs, isError, iso, refuse, WRITE_TRIES, type Caller } from "./service";
import type { AssessmentV2Store, AttemptV2Error, AttemptV2Outcome, AttemptV2Row, FactsStepRecord, StoredAttemptV2 } from "./types";

export interface FactsDeps { store: AssessmentV2Store; now: () => number }

export type RunningFactsV2View = Extract<FactsStepView, { status: "running" }> & { position: number; answerToken: string };
type StoppedFactsV2View = FactsEndedView & { position: number | null };
export type FactsStepV2View = { status: "not_started"; seconds: number } | RunningFactsV2View | StoppedFactsV2View;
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
const NO_STEP_VIEW: StoppedFactsV2View = { status: "ended", seconds: DEFAULT_FACTS_RULES.seconds, elapsedMs: 0, answered: 0, endedBy: "early", position: null };

const ok = (facts: FactsStepV2View): FactsStepOutcome => ({ ok: true, facts });
function viewOf(facts: FactsStepRecord, attemptId: string, nowMs: number): FactsStepV2View {
  const view = factsView(facts.session, factsAtMs(facts, nowMs));
  const position = facts.session.answers.length;
  return view.status === "running" ? { ...view, position, answerToken: factsAnswerToken(facts, attemptId, position) } : { ...view, position };
}

function frozenView(result: ReturnType<typeof factsResult>): StoppedFactsV2View {
  return { ...factsResultView(result), position: result.answers.length };
}

const frozenAt = (facts: FactsStepRecord, closedMs: number): StoppedFactsV2View => frozenView(factsResult(facts.session, factsAtMs(facts, closedMs)));

function timeUpStop(facts: FactsStepRecord, nowMs: number): FactsSession | null {
  const atMs = factsAtMs(facts, nowMs);
  return facts.session.endedMs === null && !factsClock(facts.session, atMs).running ? endFacts(facts.session, atMs) : null;
}

type Plan = { save: FactsSession } | { reply: FactsStepOutcome };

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
    const stop = before && timeUpStop(before, nowMs);
    const planned = plan(stop ? { ...before, session: stop } : before, attempt);
    const save = "save" in planned ? planned.save : stop;
    if (!save) return (planned as { reply: FactsStepOutcome }).reply;
    const record: FactsStepRecord = {
      startedAt: before?.startedAt ?? iso(nowMs), revision: (before?.revision ?? -1) + 1, session: save, answerKey: before?.answerKey ?? newAnswerKey(),
    };
    if (await store.saveFacts(attempt.id, record, before?.revision ?? null)) return "reply" in planned ? planned.reply : ok(viewOf(record, attempt.id, nowMs));
    const again = await store.readAttempt(attempt.id);
    if (!again) return NOT_FOUND();
    stored = again;
  }
  return BUSY();
}

export async function startFactsStep(input: Caller & FactsDeps): Promise<FactsStepOutcome> {
  const nowMs = input.now();
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  return write(input.store, found, nowMs, (facts, attempt) =>
    facts ? { reply: ok(viewOf(facts, attempt.id, nowMs)) } : { save: startFacts({ grade: attempt.grade, seed: attempt.seed, rules: DEFAULT_FACTS_RULES }) });
}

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
    if (final) return ok(frozenView(final));
    if (facts === null || isFactsDamaged(facts)) return ok(NO_STEP_VIEW);
    const closedAt = attempt.status === "completed" ? attempt.completedAt ?? attempt.resumeUntil : attempt.resumeUntil;
    return ok(frozenAt(facts, Date.parse(closedAt)));
  }
  if (facts === null) return ok(NOT_STARTED_VIEW);
  if (isFactsDamaged(facts)) return DAMAGED();
  if (!timeUpStop(facts, nowMs)) return ok(viewOf(facts, attempt.id, nowMs));
  const stopped = await write(input.store, stored, nowMs, (step, open) => ({ reply: step ? ok(viewOf(step, open.id, nowMs)) : ok(NOT_STARTED_VIEW) }));
  return !stopped.ok && (stopped.code === "attempt_finished" || stopped.code === "attempt_expired") ? readFactsStep(input) : stopped;
}

export interface FactAnswerInputV2 { factId: unknown; response: unknown; browserMs?: unknown; answerToken: unknown }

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
    return isFactsAnswerToken(answerToken, facts, attempt.id, facts.session.answers.length) ? { save: submitted.session } : { reply: REFUSED["wrong-fact"]() };
  });
}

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
