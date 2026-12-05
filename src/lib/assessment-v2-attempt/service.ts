// The Assessment v2 attempt service (UNI-316): start an anonymous attempt, read it, and answer its next question. Pure
// orchestration over a store, the frozen bank, a clock, a seed source and a token source. An attempt pins the rules
// and the ladder versions it started on and replays its stored answers on them, so a level frozen again mid-attempt
// changes nothing. Responses never hold an expected answer or the team-only flags. Before a parent claims an attempt
// it holds no name and no email (D-348).
import { answer, DEFAULT_PLACEMENT_RULES, next, result, start, type PlacementState } from "@/lib/assessment-v2";
import { readLadder, readLadderAtVersions, type LadderInput } from "@/lib/workbook-v2-bank/ladder-reader";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { computeAttemptV2Flags } from "./flags";
import { markAnswerV2 } from "./marking";
import { publicQuestion, replayAttempt, twoBoxAnsweredOf } from "./replay";
import { settleAttemptStart, type AttemptStartDeps } from "./start";
import { hasNul } from "./http";
import { hashAttemptToken, verifyAttemptToken } from "./token";
import {
  V2_MAX_GRADE, V2_MIN_GRADE, V2_RESUME_HOURS,
  type AnswerInsert, type AssessmentV2Store, type AttemptV2AnswerRow, type AttemptV2Error, type AttemptV2ErrorCode, type AttemptV2Outcome,
  type AttemptV2View, type NewAttemptV2, type PublicQuestionV2, type StoredAttemptV2,
} from "./types";

const HOUR_MS = 3_600_000;
/** Largest value of a Postgres integer column. */
const INT4_MAX = 2_147_483_647;
const MAX_BOXES = 4;
const MAX_BOX_CHARS = 64;

const STATUS: Record<AttemptV2ErrorCode, number> = {
  bad_request: 400, forbidden: 403, not_found: 404, expired: 410, not_in_progress: 409, already_answered: 409, wrong_question: 409, bank_unavailable: 503, email_failed: 502, rate_limited: 429,
};

export const refuse = (code: AttemptV2ErrorCode, message: string): AttemptV2Error => ({ ok: false, code, status: STATUS[code], message });
const NOT_FOUND = () => refuse("not_found", "No test was found.");
const EXPIRED = () => refuse("expired", "This test has expired. Start a new one.");

const iso = (ms: number) => new Date(ms).toISOString();
const resumeUntilFrom = (ms: number) => iso(ms + V2_RESUME_HOURS * HOUR_MS);

/** `start`: where Workbook 1 starts is decided once an attempt is finished and claimed (UNI-364); without it, never. */
interface Deps { store: AssessmentV2Store; bankStore: BankStore; now: () => number; start?: AttemptStartDeps }
export interface StartDeps extends Deps { newSeed: () => number; newToken: () => string }
/** Who is asking: the attempt token, or the signed-in parent who owns the attempt. */
export interface Caller { attemptId: string; token?: string | null; parentId?: string | null }

export interface StartedV2 { attemptId: string; token: string; grade: number; status: "in_progress"; resumeUntil: string; answeredCount: 0; twoBoxAnswered: 0; question: PublicQuestionV2 }

export const isV2Grade = (grade: unknown): grade is number => typeof grade === "number" && Number.isInteger(grade) && grade >= V2_MIN_GRADE && grade <= V2_MAX_GRADE;

/** A new attempt on the live frozen ladder, pinned, with its first question and its token (only the hash is stored). */
export async function prepareAttempt(grade: number, deps: Omit<StartDeps, "store">): Promise<AttemptV2Outcome<{ attempt: NewAttemptV2; token: string; question: PublicQuestionV2 }>> {
  const read = await readLadder(deps.bankStore);
  if (!read.ok) return refuse("bank_unavailable", read.problems.join(" "));
  const rules = DEFAULT_PLACEMENT_RULES;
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

function closedView({ attempt, answers }: StoredAttemptV2): AttemptV2View | null {
  const base = { attemptId: attempt.id, grade: attempt.grade, answeredCount: answers.length };
  if (attempt.status === "completed" && attempt.result && attempt.completedAt) return { status: "completed", ...base, completedAt: attempt.completedAt, result: attempt.result };
  if (attempt.status === "expired") return { status: "expired", ...base };
  return null;
}

async function pinnedLadder(bankStore: BankStore, stored: StoredAttemptV2): Promise<LadderInput | AttemptV2Error> {
  const read = await readLadderAtVersions(bankStore, stored.attempt.ladderVersions);
  return read.ok ? read : refuse("bank_unavailable", read.problems.join(" "));
}

/**
 * Stores the result and the team-only flags of a finished attempt, and gives its view (never the flags). A claimed
 * attempt then decides where Workbook 1 starts, before the view is given.
 */
async function finish({ store, start }: Deps, stored: StoredAttemptV2, state: PlacementState, answers: AttemptV2AnswerRow[], nowMs: number): Promise<AttemptV2Outcome<{ view: AttemptV2View }>> {
  const placement = result(state);
  const completedAt = iso(nowMs);
  const flags = computeAttemptV2Flags(answers);
  if (await store.completeAttempt(stored.attempt.id, { completedAt, result: placement, flags })) {
    await settleAttemptStart(start, { attempt: { ...stored.attempt, status: "completed", completedAt, result: placement, flags }, answers });
    return { ok: true, view: { status: "completed", attemptId: stored.attempt.id, grade: stored.attempt.grade, answeredCount: answers.length, completedAt, result: placement } };
  }
  const again = await store.readAttempt(stored.attempt.id);
  await settleAttemptStart(start, again);
  const view = again && closedView(again);
  return view ? { ok: true, view } : refuse("not_in_progress", "This test is no longer open.");
}

/**
 * The attempt as it stands at `nowMs`. An open attempt past its window is expired, but only while the database still
 * sees it past its window (assessment_v2_expire_if_due): when the expiry is refused (an answer moved the window, or the
 * attempt finished meanwhile) the row is read again, never reported as expired. Null when the row is gone.
 */
export async function current(store: AssessmentV2Store, stored: StoredAttemptV2, nowMs: number): Promise<StoredAttemptV2 | null> {
  if (stored.attempt.status !== "in_progress" || nowMs <= Date.parse(stored.attempt.resumeUntil)) return stored;
  if (await store.expireAttempt(stored.attempt.id, iso(nowMs))) return { ...stored, attempt: { ...stored.attempt, status: "expired" } };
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
    await settleAttemptStart(input.start, stored);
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
  if (answeredBefore) return refuse("already_answered", "This question is already answered.");
  if (stored.attempt.status !== "in_progress") return refuse("not_in_progress", "This test is finished.");
  const read = await pinnedLadder(bankStore, stored);
  if (isError(read)) return read;
  const { state, step } = replayAttempt(read, stored.attempt, stored.answers);
  if (step === "finished") return finish(input, stored, state, stored.answers, nowMs);
  if (step.question.id !== fields.questionId) return refuse("wrong_question", "This is not the question the test is on.");
  const marked = markAnswerV2(fields.boxes, read.answers[step.question.id]);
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
