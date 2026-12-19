import { answer, DEFAULT_PLACEMENT_RULES, factsResult, next, publicFactsResult, result, start, type FactsResultV2, type PlacementState } from "@/lib/assessment-v2";
import { monitorProduct } from "@/lib/product-monitoring";
import { readLadder, readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { BankStore, LevelListing, SnapshotMeta } from "@/lib/workbook-v2-bank/types";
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

const APPROVED_LEVEL_2_E2_CONTENT_HASH = "8c84f3a2f12e494526595b96203da95dcb9188bf279ca01de307ebea9bb85375";

const HOUR_MS = 3_600_000;
// External (PostgreSQL): 32-bit signed integer caps positive values at 2^31 - 1 (2,147,483,647).
const INT4_MAX = 2_147_483_647;
const MAX_BOXES = 4;
const MAX_BOX_CHARS = 64;

const STATUS: Record<AttemptV2ErrorCode, number> = {
  bad_request: 400, forbidden: 403, not_found: 404, expired: 410, not_in_progress: 409, already_answered: 409, wrong_question: 409, bank_unavailable: 503, email_failed: 502, rate_limited: 429,
  grade_not_open: 409, busy: 503, bad_answer: 400, step_ended: 409, step_full: 409, not_current_fact: 409, attempt_finished: 409, attempt_expired: 410, facts_damaged: 500,
};
export const WRITE_TRIES = 3;

export const refuse = (code: AttemptV2ErrorCode, message: string): AttemptV2Error => ({ ok: false, code, status: STATUS[code], message });
const NOT_FOUND = () => refuse("not_found", "No test was found.");
const EXPIRED = () => refuse("expired", "This test has expired. Start a new one.");
export const BUSY = () => refuse("busy", "The test is busy. Try again.");

export const iso = (ms: number) => new Date(ms).toISOString();
const resumeUntilFrom = (ms: number) => iso(ms + V2_RESUME_HOURS * HOUR_MS);

export type ReportDamagedFacts = (attemptId: string) => void | Promise<void>;
export type OnCompleted = (owner: { attemptId: string; parentId: string; childId: string }) => void;
interface Deps { store: AssessmentV2Store; bankStore: BankStore; now: () => number; reportDamagedFacts?: ReportDamagedFacts; start?: AttemptStartDeps; onCompleted?: OnCompleted }
export interface StartDeps extends Deps { newSeed: () => number; newToken: () => string }
export interface Caller { attemptId: string; token?: string | null; parentId?: string | null }

export interface StartedV2 { attemptId: string; token: string; grade: number; status: "in_progress"; resumeUntil: string; answeredCount: 0; twoBoxAnswered: 0; question: PublicQuestionV2 }

export { isV2Grade } from "./types";

export async function prepareAttempt(grade: number, deps: Omit<StartDeps, "store">): Promise<AttemptV2Outcome<{ attempt: NewAttemptV2; token: string; question: PublicQuestionV2 }>> {
  const liveLevels = placementLiveLevels();
  if (!liveLevels) return refuse("bank_unavailable", "The assessment's live level range is invalid.");
  const lowerLine = liveLevels.lower === 2 ? { level: 3, crossing: "topic-check" } as const : undefined;
  const allowE2 = !!lowerLine && liveLevels.upper >= 3 && process.env.ASSESSMENT_V2_LEVEL_2_E2 !== "off";
  const chooseVersion = lowerLine ? allowE2 ? level2AddingVersion : level2V1 : undefined;
  let read = await readLadder(deps.bankStore, liveLevels, chooseVersion);
  if (!read.ok) return refuse("bank_unavailable", read.problems.join(" "));
  let e2: "e2" | undefined;
  if (allowE2 && read.versions[0]?.version === 2) {
    if (hasAddingPools(read)) e2 = "e2";
    else {
      monitorProduct("assessment.level_2_e2_pin_mismatch");
      read = await readLadder(deps.bankStore, liveLevels, level2V1);
      if (!read.ok) return refuse("bank_unavailable", read.problems.join(" "));
    }
  }
  const lineVersion = lowerLine ? `/line-${lowerLine.level}-${lowerLine.crossing}` : "";
  const rules = {
    ...DEFAULT_PLACEMENT_RULES,
    version: DEFAULT_PLACEMENT_RULES.version + lineVersion + (e2 ? "/e2" : "") + levelVersionSuffix(liveLevels),
    liveLevels,
    ...(lowerLine && { lowerLine: e2 ? { ...lowerLine, crossing: "topic-check-e2" as const } : lowerLine }),
    ...(e2 && { level2AddingGap: e2 }),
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

function level2V1(level: LevelListing, latest: SnapshotMeta): number {
  return level.display_name === "2" ? 1 : latest.version;
}

function level2AddingVersion(level: LevelListing, latest: SnapshotMeta): number {
  if (level.display_name !== "2" || latest.version === 1) return latest.version;
  if (level.id === "level-2" && latest.version === 2 && latest.name === "level-2-v2"
    && latest.scope === "test" && latest.content_hash === APPROVED_LEVEL_2_E2_CONTENT_HASH) return 2;
  monitorProduct("assessment.level_2_e2_pin_mismatch");
  return 1;
}

function hasAddingPools(read: LadderInput): boolean {
  const [two, three] = read.ladder;
  const topics = two?.groups.flatMap(({ topics }) => topics) ?? [];
  const usable = (id: string, expected: number) => {
    const topic = topics.find((topic) => topic.tested && topic.id === id);
    return topic?.questions.length === expected && new Set(topic.questions.map(({ id }) => id)).size === expected
      && new Set(topic.questions.map(({ prompt }) => prompt)).size === expected;
  };
  return three?.groups[0]?.topics[0]?.id === "3-1"
    && usable("2-8", 12) && usable("2-9", 12) && usable("2-10", 16);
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

export async function authorized(store: AssessmentV2Store, caller: Caller): Promise<StoredAttemptV2 | AttemptV2Error> {
  const stored = await store.readAttempt(caller.attemptId);
  const byToken = !!stored && !!caller.token && verifyAttemptToken(caller.token, stored.attempt.accessTokenHash);
  const byOwner = !!stored && !!caller.parentId && stored.attempt.parentId === caller.parentId;
  return stored && (byToken || byOwner) ? stored : NOT_FOUND();
}

export const isError = (value: unknown): value is AttemptV2Error => typeof value === "object" && value !== null && (value as { ok?: unknown }).ok === false;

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

export const factsAtMs = (facts: FactsStepRecord, nowMs: number) => nowMs - Date.parse(facts.startedAt);

function reportSafely(report: ReportDamagedFacts | undefined, attemptId: string): void {
  if (!report) return;
  try {
    void Promise.resolve(report(attemptId)).catch(() => undefined);
  } catch {
  }
}

const DATE_LIMIT_MS = 8.64e15;
const isDateMs = (ms: number) => Number.isFinite(ms) && Math.abs(ms) <= DATE_LIMIT_MS;

// External (Serverless clocks): another serverless instance's wall clock may lag behind the event writer, so clamp completion timestamp to stored events.
function completionFloorMs(attempt: AttemptV2Row, answers: AttemptV2AnswerRow[]): number {
  const times = [Date.parse(attempt.startedAt), ...answers.map((a) => Date.parse(a.answeredAt))];
  const { facts } = attempt;
  if (facts !== null && !isFactsDamaged(facts)) {
    const { answers: factAnswers, endedMs } = facts.session;
    times.push(Date.parse(facts.startedAt) + Math.max(factAnswers.at(-1)?.atMs ?? 0, endedMs ?? 0));
  }
  return times.filter(isDateMs).reduce((latest, ms) => Math.max(latest, ms), -Infinity);
}

const finalFacts = (facts: FactsColumn, nowMs: number): FactsResultV2 | null =>
  facts === null || isFactsDamaged(facts) ? null : factsResult(facts.session, factsAtMs(facts, nowMs));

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
    await settleCompletion(input, stored);
    return { ok: true, view: closed };
  }
  const read = await pinnedLadder(input.bankStore, stored);
  if (isError(read)) return read;
  const { state, step } = replayAttempt(read, stored.attempt, stored.answers);
  if (step === "finished") return finish(input, stored, state, stored.answers, nowMs);
  return { ok: true, view: { status: "in_progress", attemptId: stored.attempt.id, grade: stored.attempt.grade, answeredCount: stored.answers.length, twoBoxAnswered: twoBoxAnsweredOf(read, stored.answers), resumeUntil: stored.attempt.resumeUntil, question: publicQuestion(step, read) } };
}

const ANSWER_REFUSED: Record<Exclude<AnswerInsert, { ok: true }>["reason"], () => AttemptV2Error> = {
  duplicate: () => refuse("already_answered", "This question is already answered."),
  closed: () => refuse("not_in_progress", "This test is no longer open."),
  expired: EXPIRED,
  not_found: NOT_FOUND,
};

export interface AnswerInputV2 { questionId: unknown; boxes: unknown; timeMs: unknown; awayCount?: unknown; awayMs?: unknown }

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
