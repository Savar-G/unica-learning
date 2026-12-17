// The Assessment v2 attempt service (UNI-316): start an anonymous attempt, read it, and answer its next question. Pure
// orchestration over a store, the frozen bank, a clock, a seed source and a token source. An attempt pins the rules
// and the ladder versions it started on and replays its stored answers on them, so a level frozen again mid-attempt
// changes nothing. Responses never hold an expected answer or the team-only flags. Before a parent claims an attempt
// it holds no name and no email (D-348).
import { answer, DEFAULT_PLACEMENT_RULES, factsResult, next, publicFactsResult, result, start, type FactsResultV2, type PlacementState } from "@/lib/assessment-v2";
import { monitorProduct } from "@/lib/product-monitoring";
import { readLadder, readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { factsGuardOf, isFactsDamaged } from "./facts-record";
import { computeAttemptV2Flags } from "./flags";
import { levelVersionSuffix, placementLiveLevels } from "./live-levels";
import { markAnswerV2 } from "./marking";
import { isQuotientOnlyDivision } from "./test-screen";
import { pinnedQuestion, publicQuestion, replayAttempt, twoBoxAnsweredOf } from "./replay";
import { isClearlyRushed } from "./report-reliability";
import { settleAttemptStart, type AttemptStartDeps } from "./start";
import { hasNul } from "./http";
import { hashAttemptToken, verifyAttemptToken } from "./token";
import {
  isV2Grade, V2_MAX_GRADE, V2_MIN_GRADE, V2_RESUME_HOURS,
  type AnswerInsert, type AssessmentV2Store, type AttemptV2AnswerRow, type AttemptV2Error, type AttemptV2ErrorCode, type AttemptV2Outcome,
  type AttemptV2Result, type AttemptV2Row, type AttemptV2View, type FactsColumn, type FactsStepRecord, type NewAttemptV2, type PublicAttemptV2Result,
  type PublicQuestionV2, type StoredAttemptV2,
} from "./types";

const HOUR_MS = 3_600_000;
/** Largest value of a Postgres integer column. */
const INT4_MAX = 2_147_483_647;
const MAX_BOXES = 4;
const MAX_BOX_CHARS = 64;

const STATUS: Record<AttemptV2ErrorCode, number> = {
  bad_request: 400, forbidden: 403, not_found: 404, expired: 410, not_in_progress: 409, already_answered: 409, wrong_question: 409, bank_unavailable: 503, email_failed: 502, rate_limited: 429,
  grade_not_open: 409, busy: 503, bad_answer: 400, step_ended: 409, step_full: 409, not_current_fact: 409, attempt_finished: 409, attempt_expired: 410, facts_damaged: 500,
};
/** Writes refused because another write came first are read again and made again this many times, then refused as busy. */
export const WRITE_TRIES = 3;

export const refuse = (code: AttemptV2ErrorCode, message: string): AttemptV2Error => ({ ok: false, code, status: STATUS[code], message });
const NOT_FOUND = () => refuse("not_found", "No test was found.");
const EXPIRED = () => refuse("expired", "This test has expired. Start a new one.");
export const BUSY = () => refuse("busy", "The test is busy. Try again.");

export const iso = (ms: number) => new Date(ms).toISOString();
const resumeUntilFrom = (ms: number) => iso(ms + V2_RESUME_HOURS * HOUR_MS);

/** Tells the team that an attempt's facts column is damaged: the attempt id only, never its data. */
export type ReportDamagedFacts = (attemptId: string) => void | Promise<void>;
/** `start`: where Workbook 1 starts is decided once an attempt is finished and claimed (UNI-364); without it, never. */
export type OnCompleted = (owner: { attemptId: string; parentId: string; childId: string }) => void;
interface Deps { store: AssessmentV2Store; bankStore: BankStore; now: () => number; reportDamagedFacts?: ReportDamagedFacts; start?: AttemptStartDeps; onCompleted?: OnCompleted }
export interface StartDeps extends Deps { newSeed: () => number; newToken: () => string }
/** Who is asking: the attempt token, or the signed-in parent who owns the attempt. */
export interface Caller { attemptId: string; token?: string | null; parentId?: string | null }

export interface StartedV2 { attemptId: string; token: string; grade: number; status: "in_progress"; resumeUntil: string; answeredCount: 0; twoBoxAnswered: 0; question: PublicQuestionV2 }

export { isV2Grade } from "./types";

/** A new attempt on the live frozen ladder, pinned, with its first question and its token (only the hash is stored). */
export async function prepareAttempt(grade: number, deps: Omit<StartDeps, "store">): Promise<AttemptV2Outcome<{ attempt: NewAttemptV2; token: string; question: PublicQuestionV2 }>> {
  const liveLevels = placementLiveLevels();
  if (!liveLevels) return refuse("bank_unavailable", "The assessment's live level range is invalid.");
  const read = await readLadder(deps.bankStore, liveLevels);
  if (!read.ok) return refuse("bank_unavailable", read.problems.join(" "));
  const lowerLine = liveLevels.lower === 2 ? { level: 3, crossing: "topic-check" } as const : undefined;
  const lineVersion = lowerLine ? `/line-${lowerLine.level}-${lowerLine.crossing}` : "";
  const rules = {
    ...DEFAULT_PLACEMENT_RULES,
    version: DEFAULT_PLACEMENT_RULES.version + lineVersion + levelVersionSuffix(liveLevels),
    liveLevels,
    ...(lowerLine && { lowerLine }),
  };
  const seed = deps.newSeed();
  const token = deps.newToken();
  const startedMs = deps.now();
  const attempt: NewAttemptV2 = {
    accessTokenHash: hashAttemptToken(token), grade, seed, rulesVersion: rules.version, rules, ladderVersions: read.versions,
    startedAt: iso(startedMs), resumeUntil: resumeUntilFrom(startedMs),
  };
  const step = next(start({ grade, ladder: read.ladder, rules, seed }));
  if (step === "finished") return refuse("bank_unavailable", "The ladder has no question to ask.");
  return { ok: true, attempt, token, question: publicQuestion(step, read) };
}

export async function startAnonymousAttempt(input: { grade: unknown } & StartDeps): Promise<AttemptV2Outcome<StartedV2>> {
  const { grade, store } = input;
  if (!isV2Grade(grade)) return refuse("bad_request", `The grade must be a whole number from ${V2_MIN_GRADE} to ${V2_MAX_GRADE}.`);
  const prepared = await prepareAttempt(grade, input);
  if (!prepared.ok) return prepared;
  const { attempt, token, question } = prepared;
  const attemptId = await store.insertAttempt(attempt);
  return { ok: true, attemptId, token, grade, status: "in_progress", resumeUntil: attempt.resumeUntil, answeredCount: 0, twoBoxAnswered: 0, question };
}

/** The stored attempt when the caller may see it: the right token, or the owning parent. */
export async function authorized(store: AssessmentV2Store, caller: Caller): Promise<StoredAttemptV2 | AttemptV2Error> {
  const stored = await store.readAttempt(caller.attemptId);
  const byToken = !!stored && !!caller.token && verifyAttemptToken(caller.token, stored.attempt.accessTokenHash);
  const byOwner = !!stored && !!caller.parentId && stored.attempt.parentId === caller.parentId;
  return stored && (byToken || byOwner) ? stored : NOT_FOUND();
}

export const isError = (value: unknown): value is AttemptV2Error => typeof value === "object" && value !== null && (value as { ok?: unknown }).ok === false;

/** The result record for a reply: the facts lines without the answers or the rules (the stored record keeps all for the report). */
export function publicResult(record: AttemptV2Result): PublicAttemptV2Result {
  const { facts, ...placement } = record;
  return facts === undefined ? placement : { ...placement, facts: facts && publicFactsResult(facts) };
}

function closedView({ attempt, answers }: StoredAttemptV2): AttemptV2View | null {
  const base = { attemptId: attempt.id, grade: attempt.grade, answeredCount: answers.length };
  if (attempt.status === "completed" && attempt.result && attempt.completedAt) return { status: "completed", ...base, completedAt: attempt.completedAt, result: publicResult(attempt.result) };
  if (attempt.status === "expired") return { status: "expired", ...base };
  return null;
}

async function pinnedLadder(bankStore: BankStore, stored: StoredAttemptV2): Promise<LadderInput | AttemptV2Error> {
  const read = await readLadderAtVersions(bankStore, stored.attempt.ladderVersions);
  return read.ok ? read : refuse("bank_unavailable", read.problems.join(" "));
}

/** The facts step's time: milliseconds since it started. */
export const factsAtMs = (facts: FactsStepRecord, nowMs: number) => nowMs - Date.parse(facts.startedAt);

/** Tells the team, never stopping the placement: a reporter that throws or rejects is ignored. */
function reportSafely(report: ReportDamagedFacts | undefined, attemptId: string): void {
  if (!report) return;
  try {
    void Promise.resolve(report(attemptId)).catch(() => undefined);
  } catch {
    // The report is telemetry: the completion goes on without it.
  }
}

/** The largest time a Date holds (8.64e15 ms either side of 1970). */
const DATE_LIMIT_MS = 8.64e15;
const isDateMs = (ms: number) => Number.isFinite(ms) && Math.abs(ms) <= DATE_LIMIT_MS;

/**
 * The earliest time a completion may carry: never before the attempt started, its last placement answer, or the latest
 * time its facts step stored (the last fact answer, or the stop, whichever is later; a late answer comes after a stop at
 * the limit). Another server's clock may be behind the one that stored them. It never throws: a time that is not one a
 * Date holds is left out (the decoder already reads a facts step with such a time as damaged), so the completion then
 * takes the server's time; with no time left, the floor is -Infinity.
 */
function completionFloorMs(attempt: AttemptV2Row, answers: AttemptV2AnswerRow[]): number {
  const times = [Date.parse(attempt.startedAt), ...answers.map((a) => Date.parse(a.answeredAt))];
  const { facts } = attempt;
  if (facts !== null && !isFactsDamaged(facts)) {
    const { answers: factAnswers, endedMs } = facts.session;
    times.push(Date.parse(facts.startedAt) + Math.max(factAnswers.at(-1)?.atMs ?? 0, endedMs ?? 0));
  }
  return times.filter(isDateMs).reduce((latest, ms) => Math.max(latest, ms), -Infinity);
}

/** The facts result of a finishing attempt from the facts column it read: none for no step or a damaged one. */
const finalFacts = (facts: FactsColumn, nowMs: number): FactsResultV2 | null =>
  facts === null || isFactsDamaged(facts) ? null : factsResult(facts.session, factsAtMs(facts, nowMs));

/**
 * Stores the result and the team-only flags of a finished attempt, and gives its view (never the flags). The facts
 * result goes beside the placement, which never reads it: the facts step never moves the level or adds a gap topic.
 * The completion is guarded on the facts column it read, so the result always holds the newest facts step: when a
 * facts write came first, the attempt is read again and the facts result made again (WRITE_TRIES times, then busy).
 * Each write, the first and every retry, takes the server's time (again on a retry), never before the attempt's latest
 * stored time (completionFloorMs), so the completion never comes before a facts answer or stop it holds, even one a
 * server with a later clock stored; a stop already stored stays where it is.
 * A damaged facts column never stops the placement: the result holds no facts, and the completion whose write is
 * stored tells the team (only that one: two completions that read the same damaged row never both tell; a failing
 * report never stops it either).
 * A claimed attempt then decides where Workbook 1 starts (UNI-364), before the view is given.
 */
async function settleCompletion(deps: Pick<Deps, "start" | "onCompleted">, stored: StoredAttemptV2) {
  await settleAttemptStart(deps.start, stored);
  const { id, parentId, childId, status } = stored.attempt;
  if (status === "completed" && parentId && childId) deps.onCompleted?.({ attemptId: id, parentId, childId });
}

async function finish(deps: Pick<Deps, "store" | "reportDamagedFacts" | "now" | "start" | "onCompleted">, stored: StoredAttemptV2, state: PlacementState, answers: AttemptV2AnswerRow[], firstMs: number): Promise<AttemptV2Outcome<{ view: AttemptV2View }>> {
  const { store } = deps;
  const placement = result(state);
  const flags = computeAttemptV2Flags(answers);
  let attempt: AttemptV2Row = stored.attempt;
  let nowMs = firstMs;
  for (let tries = 0; tries < WRITE_TRIES; tries++) {
    nowMs = Math.max(nowMs, completionFloorMs(attempt, answers));
    const completedAt = iso(nowMs);
    const record: AttemptV2Result = { ...placement, facts: finalFacts(attempt.facts, nowMs) };
    if (await store.completeAttempt(attempt.id, { completedAt, result: record, flags }, factsGuardOf(attempt.facts))) {
      if (isFactsDamaged(attempt.facts)) reportSafely(deps.reportDamagedFacts, attempt.id);
      const finished = { attempt: { ...attempt, status: "completed" as const, completedAt, result: record, flags }, answers };
      if (attempt.retakeOf && isClearlyRushed(finished)) monitorProduct("report_rushed_retake");
      await settleCompletion(deps, finished);
      return { ok: true, view: { status: "completed", attemptId: attempt.id, grade: attempt.grade, answeredCount: answers.length, completedAt, result: publicResult(record) } };
    }
    const again = await store.readAttempt(attempt.id);
    if (!again) return NOT_FOUND();
    const view = closedView(again);
    if (view) {
      await settleCompletion(deps, again);
      return { ok: true, view };
    }
    if (again.attempt.status !== "in_progress") return refuse("not_in_progress", "This test is no longer open.");
    attempt = again.attempt;
    nowMs = Math.max(nowMs, deps.now());
  }
  return BUSY();
}

/**
 * The attempt as it stands at `nowMs`. An open attempt past its window is expired, but only while the database still
 * sees it past its window (assessment_v2_expire_if_due): when the expiry is refused (an answer moved the window, or the
 * attempt finished meanwhile) the row is read again, never reported as expired. When the expiry is stored the row is
 * read again too, so a facts write stored just before it is never missing from the expired view (the expiry keeps
 * resume_until, where that view freezes). Null when the row is gone.
 */
export async function current(store: AssessmentV2Store, stored: StoredAttemptV2, nowMs: number): Promise<StoredAttemptV2 | null> {
  if (stored.attempt.status !== "in_progress" || nowMs <= Date.parse(stored.attempt.resumeUntil)) return stored;
  await store.expireAttempt(stored.attempt.id, iso(nowMs));
  return store.readAttempt(stored.attempt.id);
}

export async function readAttempt(input: Caller & Deps): Promise<AttemptV2Outcome<{ view: AttemptV2View }>> {
  const found = await authorized(input.store, input);
  if (isError(found)) return found;
  const nowMs = input.now();
  const stored = await current(input.store, found, nowMs);
  if (!stored) return NOT_FOUND();
  const closed = closedView(stored);
  if (closed) {
    // A finished attempt whose start a lost response left undecided decides it now; a decided one is only read.
    await settleCompletion(input, stored);
    return { ok: true, view: closed };
  }
  const read = await pinnedLadder(input.bankStore, stored);
  if (isError(read)) return read;
  const { state, step } = replayAttempt(read, stored.attempt, stored.answers);
  if (step === "finished") return finish(input, stored, state, stored.answers, nowMs);
  return { ok: true, view: { status: "in_progress", attemptId: stored.attempt.id, grade: stored.attempt.grade, answeredCount: stored.answers.length, twoBoxAnswered: twoBoxAnsweredOf(read, stored.answers), resumeUntil: stored.attempt.resumeUntil, question: publicQuestion(step, read) } };
}

/** The answer to each refusal of the atomic answer insert. */
const ANSWER_REFUSED: Record<Exclude<AnswerInsert, { ok: true }>["reason"], () => AttemptV2Error> = {
  duplicate: () => refuse("already_answered", "This question is already answered."),
  closed: () => refuse("not_in_progress", "This test is no longer open."),
  expired: EXPIRED,
  not_found: NOT_FOUND,
};

export interface AnswerInputV2 { questionId: unknown; boxes: unknown; timeMs: unknown; awayCount?: unknown; awayMs?: unknown }

/** Grade the live remainder box for exact division while retaining the pinned key and legacy zero-remainder storage. */
function markPlacementAnswer(boxes: string[], key: LadderInput["answers"][string], prompt: string) {
  if (boxes.length !== 2 || !isQuotientOnlyDivision(prompt, key.form)) return markAnswerV2(boxes, key);
  const [quotient] = key.boxes;
  const marked = markAnswerV2(boxes, { ...key, form: "quotient_remainder", boxes: [quotient.replace(/\.0*$/, ""), "0"] });
  if (!marked.ok || marked.normalized[1] !== "0") return marked;
  return { ...marked, normalized: marked.normalized.slice(0, 1) };
}

const count = (value: unknown, fallback?: number): number | null => {
  const n = value === undefined ? fallback : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= INT4_MAX ? n : null;
};

/** The answer fields, checked, or why they cannot be stored. */
function answerFields(input: AnswerInputV2): { questionId: string; boxes: string[]; timeMs: number; awayCount: number; awayMs: number } | AttemptV2Error {
  const { questionId, boxes } = input;
  if (typeof questionId !== "string" || questionId.length === 0 || questionId.length > 200 || hasNul(questionId)) return refuse("bad_request", "The question id is missing.");
  if (!Array.isArray(boxes) || boxes.length === 0 || boxes.length > MAX_BOXES || boxes.some((box) => typeof box !== "string" || box.length > MAX_BOX_CHARS || hasNul(box))) {
    return refuse("bad_request", "The answer boxes must be a short list of text.");
  }
  const timeMs = count(input.timeMs);
  const awayCount = count(input.awayCount, 0);
  const awayMs = count(input.awayMs, 0);
  if (timeMs === null || awayCount === null || awayMs === null) return refuse("bad_request", "The answer times must be whole numbers of 0 or more.");
  return { questionId, boxes: boxes as string[], timeMs, awayCount, awayMs };
}

/**
 * An answer to a question already answered: already_answered, unless it repeats the saved last answer that ended the
 * test: the same question and the same boxes, normalised as the stored ones were (markAnswerV2 on the pinned key). A
 * finish refused as busy after that answer was saved is then made again (or the finished test is given as it stands),
 * and no answer is stored again. Another answer to that question is already_answered, and the stored one stays. On a
 * finished test whose pinned ladder cannot be read, a repeat still gives the saved result. Either completed retry
 * can settle an undecided workbook start without writing the answer again.
 */
async function repeatedAnswer(input: Deps, stored: StoredAttemptV2, fields: { questionId: string; boxes: string[] }, nowMs: number): Promise<AttemptV2Outcome<{ view: AttemptV2View }>> {
  const alreadyAnswered = () => refuse("already_answered", "This question is already answered.");
  const last = stored.answers.at(-1);
  if (last?.questionId !== fields.questionId) return alreadyAnswered();
  if (stored.attempt.status !== "in_progress" && stored.attempt.status !== "completed") return alreadyAnswered();
  const read = await pinnedLadder(input.bankStore, stored);
  const closed = closedView(stored);
  if (isError(read)) {
    if (!closed) return read;
    await settleAttemptStart(input.start, stored);
    return { ok: true, view: closed };
  }
  const key = read.answers[fields.questionId];
  const question = pinnedQuestion(read, last);
  const marked = key && question ? markPlacementAnswer(fields.boxes, key, question.prompt) : null;
  if (!marked?.ok || marked.normalized.length !== last.boxes.length || marked.normalized.some((box, i) => box !== last.boxes[i])) return alreadyAnswered();
  if (closed) {
    await settleAttemptStart(input.start, stored);
    return { ok: true, view: closed };
  }
  if (stored.attempt.status !== "in_progress") return alreadyAnswered();
  const { state, step } = replayAttempt(read, stored.attempt, stored.answers);
  return step === "finished" ? finish(input, stored, state, stored.answers, nowMs) : alreadyAnswered();
}

export async function submitAttemptAnswer(input: Caller & Deps & AnswerInputV2): Promise<AttemptV2Outcome<{ view: AttemptV2View }>> {
  const { store, bankStore } = input;
  const found = await authorized(store, input);
  if (isError(found)) return found;
  const fields = answerFields(input);
  if (isError(fields)) return fields;
  const nowMs = input.now();
  const stored = await current(store, found, nowMs);
  if (!stored) return NOT_FOUND();
  const answeredBefore = stored.answers.some((a) => a.questionId === fields.questionId);
  if (stored.attempt.status === "expired") return EXPIRED();
  if (answeredBefore) return repeatedAnswer(input, stored, fields, nowMs);
  if (stored.attempt.status !== "in_progress") return refuse("not_in_progress", "This test is finished.");
  const read = await pinnedLadder(bankStore, stored);
  if (isError(read)) return read;
  const { state, step } = replayAttempt(read, stored.attempt, stored.answers);
  // Every question is answered and only the finish is left (it was refused as busy): only a GET or a repeat of the
  // saved last answer may finish it, never an answer to another question.
  if (step === "finished") return refuse("wrong_question", "This is not the question the test is on.");
  if (step.question.id !== fields.questionId) return refuse("wrong_question", "This is not the question the test is on.");
  const marked = markPlacementAnswer(fields.boxes, read.answers[step.question.id], step.question.prompt);
  if (!marked.ok) return refuse("bad_request", marked.error);
  const row: AttemptV2AnswerRow = {
    position: stored.answers.length, levelId: step.levelId, topicId: step.topicId, questionId: step.question.id, boxes: marked.normalized,
    right: marked.right, timeMs: fields.timeMs, awayCount: fields.awayCount, awayMs: fields.awayMs, answeredAt: iso(nowMs),
  };
  const resumeUntil = resumeUntilFrom(nowMs);
  const inserted = await store.insertAnswer(stored.attempt.id, row, { resumeUntil, now: row.answeredAt });
  if (!inserted.ok) return ANSWER_REFUSED[inserted.reason]();
  const answers = [...stored.answers, row];
  const after = answer(state, step, marked.right);
  const following = next(after);
  if (following === "finished") return finish(input, stored, after, answers, nowMs);
  return { ok: true, view: { status: "in_progress", attemptId: stored.attempt.id, grade: stored.attempt.grade, answeredCount: answers.length, twoBoxAnswered: twoBoxAnsweredOf(read, answers), resumeUntil, question: publicQuestion(following, read) } };
}
