// The facts step of Assessment v2 (UNI-322): a 2-minute timed step that opens the test. The child types answers to
// basic facts; the result gives one line per operation. The step never moves the level and makes no gap topic: the
// placement engine never reads it. Pure functions over plain data: the caller passes the seed and every time value
// (milliseconds since the step started, measured by the server). Only the server's times score the step: the screen's
// time is kept as information and never changes a median or a line. Today's facts section (assessment/facts.ts) stays
// as it is for v1 tests.
import { atLeast } from "@/lib/assessment/constants";
import { median } from "@/lib/assessment/facts";
import { seededInts } from "./rng";

export type FactOperation = "+" | "-" | "×" | "÷";
/** Every operation, in the order the step draws them and the result lists them. */
export const FACT_OPERATIONS: readonly FactOperation[] = ["+", "-", "×", "÷"];

/** The facts step's numbers. A change to any value is a new version. */
export interface FactsRules {
  version: string;
  /** How long the step runs. */
  seconds: number;
  /** An answer sent just before the time ends may reach the server this much later and still count. */
  lateMs: number;
  /** From this grade the step also asks times tables and division facts. */
  tablesFromGrade: number;
  /** Each addend of an addition fact, and the subtrahend and difference of a subtraction fact: facts within 20. */
  addends: { min: number; max: number };
  /** Each factor of a multiplication fact, and the divisor and quotient of a division fact. From 1: no division by 0. */
  tables: { min: number; max: number };
  /** The same fact never comes back within this many facts (at least 1; each operation's facts must be enough for it). */
  noRepeatWithin: number;
  /** How many facts still to come the screen gets, so it shows the next one without a wait. */
  ahead: number;
  /** Percent of an operation's answers right for "secure" or "slow". */
  securePercent: number;
  /** The median server time per answer at or under this is "secure"; over it is "slow". */
  quickMs: number;
  /** Fewer answers than this on an operation is "not enough answers". */
  minAnswers: number;
  /** A step stores at most this many answers; the last one ends the step. 600 is one fact every 0.2 s for 120 s. */
  maxAnswers: number;
}

/** The UNI-305 spec defaults (founders, 2026-12-02). */
export const DEFAULT_FACTS_RULES: FactsRules = {
  version: "2026-12-05.1",
  seconds: 120,
  lateMs: 3000,
  tablesFromGrade: 4,
  addends: { min: 2, max: 10 },
  tables: { min: 2, max: 9 },
  noRepeatWithin: 8,
  ahead: 40,
  securePercent: 90,
  quickMs: 3000,
  minAnswers: 5,
  maxAnswers: 600,
};

export interface FactV2 {
  /**
   * `f<n>-<a><op><b>`: the nth fact of the step (from 0) and the fact itself (op p, m, x or d), so an id names this
   * attempt's fact, not only its position. The answer is never in it.
   */
  id: string;
  op: FactOperation;
  a: number;
  b: number;
  answer: number;
}

/** A fact as the screen receives it: no answer. */
export type PublicFactV2 = Pick<FactV2, "id" | "a" | "op" | "b">;

/** One answer as the step stores it, kept small: the fact comes again from the grade, the seed and the position. */
export interface FactEntryV2 {
  /** The typed answer as sent (see parseFactResponse). Empty means the child skipped the fact: not an answer. */
  response: string;
  /** Milliseconds from the start of the step to when the server received the answer. Never lower than the one before. */
  atMs: number;
  /** The screen's time on this fact, whole milliseconds, never more than `atMs`; null when there is none. Information only. */
  browserMs: number | null;
}

/** One answer with its fact and its times, as the result keeps it for the report. */
export interface FactAnswerV2 extends FactV2, FactEntryV2 {
  factId: string;
  correct: boolean;
  /** The server's time on this fact: from when it became current (the start, or the answer before) to this one's arrival. */
  serverMs: number;
}

/** One facts step as the server stores it. Plain data. The facts come from the grade, the seed and the rules. */
export interface FactsSession {
  grade: number;
  seed: number;
  rules: FactsRules;
  answers: FactEntryV2[];
  /**
   * Where the clock stopped (milliseconds since the start): an early end, or the time limit once a write after the time
   * out stored it. Null while the step runs, or when it timed out and nothing was written since. A stored stop never
   * reopens, whatever time a later read brings.
   */
  endedMs: number | null;
}

export type FactsEnd = "time" | "early";

/** The clock of the step. It stops when the step ends: at the time limit, or where the step ended early. */
export interface FactsClock {
  running: boolean;
  elapsedMs: number;
  remainingMs: number;
  endedBy: FactsEnd | null;
}

export type FactsEndedView = { status: "ended"; seconds: number; elapsedMs: number; answered: number; endedBy: FactsEnd };
/** What the facts screen gets: the facts still to come (never their answers) and the clock, or the clock where it stopped. */
export type FactsStepView =
  | { status: "running"; seconds: number; elapsedMs: number; remainingMs: number; answered: number; facts: PublicFactV2[] }
  | FactsEndedView;

export type FactsLine = "secure" | "slow" | "gaps" | "not-enough-answers";

export interface FactsOperationResult {
  op: FactOperation;
  line: FactsLine;
  /** Facts with a typed answer (skips not counted). */
  answered: number;
  correct: number;
  skipped: number;
  /** Median server time per answered fact; null when nothing was answered. */
  medianMs: number | null;
  /** For a "gaps" line on multiplication or division: the tables of the facts answered wrong, lowest first. */
  tablesMissed?: number[];
}

/** The facts result kept in the v2 result record. */
export interface FactsResultV2 {
  rulesVersion: string;
  seconds: number;
  elapsedMs: number;
  endedBy: FactsEnd;
  operations: FactsOperationResult[];
  /** Every answer, with its fact and its times: for the report only, never for a public reply. */
  answers: FactAnswerV2[];
}

/** The facts result as a public reply carries it: no answers, no rules. */
export type PublicFactsResultV2 = Pick<FactsResultV2, "seconds" | "elapsedMs" | "endedBy" | "operations">;

const isWhole = (n: unknown, least: number, most = Number.MAX_SAFE_INTEGER): n is number => typeof n === "number" && Number.isInteger(n) && n >= least && n <= most;
const isRec = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** The largest answer a child can type: three digits. */
const MAX_TYPED = 999;
/**
 * The writer's bounds on the rules (shared by every stored step's replay): at most 600 answers, a step of at most 10
 * minutes and a late margin of at most 10 seconds. So a stored step's replay draws at most 600 facts and every time it
 * holds is within 610 s of its start. Only DEFAULT_FACTS_RULES has ever been stored, and it is inside them.
 */
export const MAX_FACT_ANSWERS = 600;
const MAX_SECONDS = 600;
const MAX_LATE_MS = 10_000;
/** The longest facts step a stored result can hold (factsResultOf: elapsedMs <= seconds * 1000). The timing summary's SQL cap. */
export const MAX_FACTS_ELAPSED_MS = MAX_SECONDS * 1000;
/** A rules version: short plain text (no quote or backslash, so a stored step's text holds no key inside a string). */
const VERSION = /^[0-9A-Za-z.-]{1,32}$/;

/** How many facts of each operation the step can draw. */
function poolSize(op: FactOperation, rules: FactsRules): number {
  const { min, max } = op === "+" || op === "-" ? rules.addends : rules.tables;
  return (max - min + 1) ** 2;
}

/**
 * How many facts of the same operation the repeat window can hold: one in two for addition and subtraction (grades
 * below `tablesFromGrade` draw only those two), one in four for multiplication and division.
 */
const recentSameOp = (op: FactOperation, rules: FactsRules) => Math.floor(rules.noRepeatWithin / (op === "+" || op === "-" ? 2 : 4));

/** Why a step cannot run on these rules, or null when it can: the one check for the writer and for every stored step. */
export function factsRulesProblem(rules: FactsRules): string | null {
  if (typeof rules.version !== "string" || !VERSION.test(rules.version)) return "its version is not 1 to 32 letters, digits, dots or dashes";
  if (!isWhole(rules.seconds, 1, MAX_SECONDS)) return `seconds is not from 1 to ${MAX_SECONDS}`;
  if (!isWhole(rules.lateMs, 0, MAX_LATE_MS)) return `lateMs is not from 0 to ${MAX_LATE_MS}`;
  if (!isWhole(rules.quickMs, 0, MAX_SECONDS * 1000)) return "quickMs is not a whole number of milliseconds within the longest step";
  if (!isWhole(rules.maxAnswers, 1, MAX_FACT_ANSWERS)) return `maxAnswers is not from 1 to ${MAX_FACT_ANSWERS}`;
  if (![rules.ahead, rules.minAnswers, rules.noRepeatWithin].every((n) => isWhole(n, 1, MAX_FACT_ANSWERS))) return `a count is not a whole number from 1 to ${MAX_FACT_ANSWERS}`;
  if (!isWhole(rules.tablesFromGrade, 1, 13)) return "tablesFromGrade is not from 1 to 13";
  if (!isRec(rules.addends) || !isWhole(rules.addends.min, 0) || !isWhole(rules.addends.max, rules.addends.min)) return "the addends are not a range from 0";
  if (!isRec(rules.tables) || !isWhole(rules.tables.min, 1) || !isWhole(rules.tables.max, rules.tables.min)) return "the tables are not a range from 1";
  if (rules.addends.max * 2 > MAX_TYPED || rules.tables.max ** 2 > MAX_TYPED) return "an answer would need more than three digits";
  if (!(typeof rules.securePercent === "number" && rules.securePercent > 0 && rules.securePercent <= 100)) return "securePercent is not from 0 to 100";
  const short = FACT_OPERATIONS.find((op) => poolSize(op, rules) <= recentSameOp(op, rules));
  if (short) return `the ${short} facts are too few for a repeat window of ${rules.noRepeatWithin}`;
  return null;
}

/** Throws on rules a step cannot run on. */
export function validateFactsRules(rules: FactsRules): void {
  const problem = factsRulesProblem(rules);
  if (problem) throw new Error(`The facts rules ${String(rules.version)} are not valid: ${problem}.`);
}

/**
 * The one grammar of a typed fact answer, for the service and this module alike: 1 to 3 digits (leading zeros allowed,
 * "07" is 7), or "" for a skip. Nothing is trimmed: spaces, signs, decimals and longer text are refused (null).
 */
export function parseFactResponse(response: unknown): { skip: true } | { skip: false; value: number } | null {
  if (typeof response !== "string" || !/^\d{0,3}$/.test(response)) return null;
  return response === "" ? { skip: true } : { skip: false, value: Number(response) };
}

/** The operations of a grade: addition and subtraction, and from `tablesFromGrade` also multiplication and division. */
export function factOperations(grade: number, rules: FactsRules = DEFAULT_FACTS_RULES): readonly FactOperation[] {
  if (!Number.isInteger(grade)) throw new Error("The grade must be a whole number.");
  return grade >= rules.tablesFromGrade ? FACT_OPERATIONS : FACT_OPERATIONS.slice(0, 2);
}

type Fact = Omit<FactV2, "id">;

/** The fact of an operation from its two drawn numbers: the addends, the subtrahend and difference, the factors, the divisor and quotient. */
function factOf(op: FactOperation, x: number, y: number): Fact {
  switch (op) {
    case "+": return { op, a: x, b: y, answer: x + y };
    case "-": return { op, a: x + y, b: x, answer: y };
    case "×": return { op, a: x, b: y, answer: x * y };
    case "÷": return { op, a: x * y, b: x, answer: y };
  }
}

const rangeOf = (op: FactOperation, rules: FactsRules) => (op === "+" || op === "-" ? rules.addends : rules.tables);

function drawOne(op: FactOperation, int: (min: number, max: number) => number, rules: FactsRules): Fact {
  const { min, max } = rangeOf(op, rules);
  const x = int(min, max);
  return factOf(op, x, int(min, max));
}

/** Every fact of an operation, in a fixed order. */
function poolOf(op: FactOperation, rules: FactsRules): Fact[] {
  const { min, max } = rangeOf(op, rules);
  const out: Fact[] = [];
  for (let x = min; x <= max; x++) for (let y = min; y <= max; y++) out.push(factOf(op, x, y));
  return out;
}

const key = (f: Fact) => `${f.a}${f.op}${f.b}`;
const OP_LETTER: Record<FactOperation, string> = { "+": "p", "-": "m", "×": "x", "÷": "d" };
const idOf = (n: number, f: Fact) => `f${n}-${f.a}${OP_LETTER[f.op]}${f.b}`;

/**
 * The first `count` facts of a step: the operations in turn, so every operation gets the same number, give or take
 * one, and no fact within `noRepeatWithin` facts of the same one. The same grade, seed and rules always give the same
 * facts, and a longer draw starts with a shorter one, so the step can draw as far as any child gets.
 */
export function drawFacts(grade: number, seed: number, count: number, rules: FactsRules = DEFAULT_FACTS_RULES): FactV2[] {
  if (!Number.isSafeInteger(grade) || !Number.isSafeInteger(seed)) throw new Error("The grade and the seed must be safe whole numbers.");
  if (!isWhole(count, 0)) throw new Error("The count must be a whole number of 0 or more.");
  validateFactsRules(rules);
  const ops = factOperations(grade, rules);
  const int = seededInts(seed, "facts-v2");
  const facts: FactV2[] = [];
  for (let i = 0; i < count; i++) {
    const op = ops[i % ops.length];
    const recent = new Set(facts.slice(Math.max(0, facts.length - rules.noRepeatWithin)).map(key));
    let drawn = drawOne(op, int, rules);
    for (let retry = 0; recent.has(key(drawn)) && retry < 20; retry++) drawn = drawOne(op, int, rules);
    if (recent.has(key(drawn))) {
      // Rare: the next fact of the pool, from a drawn place, that is not in the window. The rules make sure there is one.
      const pool = poolOf(op, rules);
      const from = int(0, pool.length - 1);
      drawn = pool.map((_, j) => pool[(from + j) % pool.length]).find((f) => !recent.has(key(f)))!;
    }
    facts.push({ id: idOf(i, drawn), ...drawn });
  }
  return facts;
}

/** A new step. It refuses what a stored step may not hold (drawFacts' checks), so a decoder that replays it refuses the same. */
export function startFacts(input: { grade: number; seed: number; rules?: FactsRules }): FactsSession {
  const rules = input.rules ?? DEFAULT_FACTS_RULES;
  drawFacts(input.grade, input.seed, 0, rules);
  return { grade: input.grade, seed: input.seed, rules, answers: [], endedMs: null };
}

const limitMs = (rules: FactsRules) => rules.seconds * 1000;
const lastAtMs = (session: FactsSession) => session.answers.at(-1)?.atMs ?? 0;
const isSkip = (a: FactEntryV2) => a.response === "";

/** The clock at `atMs`, never before the last stored answer: a lower time from another server never turns the clock back. */
export function factsClock(session: FactsSession, atMs: number): FactsClock {
  const limit = limitMs(session.rules);
  const elapsedMs = session.endedMs ?? Math.min(Math.max(0, atMs, lastAtMs(session)), limit);
  const running = session.endedMs === null && elapsedMs < limit;
  return { running, elapsedMs, remainingMs: running ? limit - elapsedMs : 0, endedBy: running ? null : elapsedMs >= limit ? "time" : "early" };
}

export interface FactSubmissionV2 {
  factId: string;
  response: string;
  /** Milliseconds from the start of the step to when the server received the answer: whole, as the server's clock gives them. */
  atMs: number;
  browserMs?: number | null;
}

/**
 * Why an answer was not taken: not a time, not an answer (see parseFactResponse), the step holds `maxAnswers`, the step
 * ended, this fact already has its answer, or it is not the fact the step is on.
 */
export type FactRefusal = "bad-time" | "bad-answer" | "full" | "ended" | "answered" | "wrong-fact";

function browserTime(ms: number | null | undefined, atMs: number): number | null {
  if (!isTime(ms)) return null;
  return Math.min(Math.round(ms), atMs);
}

/**
 * Marks the answer to the fact the step is on. An answer after an early end, or past the late margin of a time out, is
 * refused; one inside the late margin counts and stores the stop. A time before the last answer counts as the last
 * answer's time, so the answers stay in order. The answer that fills the step ends it.
 */
export function submitFact(session: FactsSession, submission: FactSubmissionV2): FactSubmitted {
  return submitOn(session, submission, () => drawFacts(session.grade, session.seed, session.answers.length + 1, session.rules));
}

type FactSubmitted = { ok: true; session: FactsSession } | { ok: false; reason: FactRefusal };

/** submitFact on the step's facts drawn so far (`drawn` gives at least one more than the stored answers): one writer, drawn once by a replay. */
function submitOn(session: FactsSession, submission: FactSubmissionV2, drawn: () => FactV2[]): FactSubmitted {
  if (!Number.isSafeInteger(submission.atMs)) return { ok: false, reason: "bad-time" };
  if (!parseFactResponse(submission.response)) return { ok: false, reason: "bad-answer" };
  const { rules } = session;
  const limit = limitMs(rules);
  const atMs = Math.max(submission.atMs, lastAtMs(session));
  if (session.answers.length >= rules.maxAnswers) return { ok: false, reason: "full" };
  const endedEarly = session.endedMs !== null && session.endedMs < limit;
  if (endedEarly || atMs > limit + rules.lateMs) return { ok: false, reason: "ended" };
  const at = session.answers.length;
  const facts = drawn();
  if (facts.slice(0, at).some((f) => f.id === submission.factId)) return { ok: false, reason: "answered" };
  if (submission.factId !== facts[at].id) return { ok: false, reason: "wrong-fact" };
  const answers = [...session.answers, { response: submission.response, atMs, browserMs: browserTime(submission.browserMs, atMs) }];
  const endedMs = session.endedMs ?? (atMs >= limit ? limit : answers.length >= rules.maxAnswers ? atMs : null);
  return { ok: true, session: { ...session, answers, endedMs } };
}

/**
 * Ends the step at `atMs`: early while it runs (never before its last answer), or at the time limit once the time is up,
 * so the stop is stored and never reopens. A step whose stop is stored stays as it was.
 */
export function endFacts(session: FactsSession, atMs: number): FactsSession {
  if (!Number.isSafeInteger(atMs)) throw new Error("atMs must be whole milliseconds.");
  if (session.endedMs !== null) return session;
  return { ...session, endedMs: factsClock(session, atMs).elapsedMs };
}

const answeredOf = (session: FactsSession) => session.answers.filter((a) => !isSkip(a)).length;

export function factsView(session: FactsSession, atMs: number): FactsStepView {
  const clock = factsClock(session, atMs);
  const answered = answeredOf(session);
  const { seconds, ahead, maxAnswers } = session.rules;
  if (!clock.running) return { status: "ended", seconds, elapsedMs: clock.elapsedMs, answered, endedBy: clock.endedBy ?? "time" };
  const from = session.answers.length;
  const facts = drawFacts(session.grade, session.seed, Math.min(from + ahead, maxAnswers), session.rules).slice(from).map(({ id, a, op, b }) => ({ id, a, op, b }));
  return { status: "running", seconds, elapsedMs: clock.elapsedMs, remainingMs: clock.remainingMs, answered, facts };
}

/** Every stored answer with its fact, whether it is right, and its server time. */
export function factAnswers(session: FactsSession): FactAnswerV2[] {
  const facts = drawFacts(session.grade, session.seed, session.answers.length, session.rules);
  return session.answers.map((entry, i) => {
    const parsed = parseFactResponse(entry.response);
    const fact = facts[i];
    const correct = !!parsed && !parsed.skip && parsed.value === fact.answer;
    const serverMs = entry.atMs - (i === 0 ? 0 : session.answers[i - 1].atMs);
    return { ...fact, factId: fact.id, response: entry.response, correct, atMs: entry.atMs, serverMs, browserMs: entry.browserMs };
  });
}

/** The tables of a fact: both factors of a multiplication, the divisor and the quotient of a division. */
const tablesOf = (a: FactAnswerV2): number[] => (a.op === "×" ? [a.a, a.b] : [a.b, a.answer]);

function lineOf(answered: number, correct: number, medianMs: number | null, rules: FactsRules): FactsLine {
  if (answered < rules.minAnswers || medianMs === null) return "not-enough-answers";
  if (!atLeast(correct, answered, rules.securePercent)) return "gaps";
  return medianMs <= rules.quickMs ? "secure" : "slow";
}

/** One line per operation of the grade, from the answers given, timed by the server. Skips are not answers; their time is not counted. */
export function scoreFacts(grade: number, answers: readonly FactAnswerV2[], rules: FactsRules = DEFAULT_FACTS_RULES): FactsOperationResult[] {
  return factOperations(grade, rules).map((op) => {
    const given = answers.filter((a) => a.op === op);
    const typed = given.filter((a) => !isSkip(a));
    const correct = typed.filter((a) => a.correct).length;
    const medianMs = median(typed.map((a) => a.serverMs));
    const line = lineOf(typed.length, correct, medianMs, rules);
    const result: FactsOperationResult = { op, line, answered: typed.length, correct, skipped: given.length - typed.length, medianMs };
    if (line === "gaps" && (op === "×" || op === "÷")) {
      result.tablesMissed = [...new Set(typed.filter((a) => !a.correct).flatMap(tablesOf))].sort((x, y) => x - y);
    }
    return result;
  });
}

/** The result of the step at `atMs`: the clock where it stopped (or stops now), one line per operation, every answer. */
export function factsResult(session: FactsSession, atMs: number): FactsResultV2 {
  const clock = factsClock(endFacts(session, atMs), atMs);
  const answers = factAnswers(session);
  return {
    rulesVersion: session.rules.version,
    seconds: session.rules.seconds,
    elapsedMs: clock.elapsedMs,
    endedBy: clock.endedBy ?? "time",
    operations: scoreFacts(session.grade, answers, session.rules),
    answers,
  };
}

/** The frozen view of a finished step, from its result. */
export function factsResultView(result: FactsResultV2): FactsEndedView {
  const answered = result.operations.reduce((sum, op) => sum + op.answered, 0);
  return { status: "ended", seconds: result.seconds, elapsedMs: result.elapsedMs, answered, endedBy: result.endedBy };
}

/** The facts result for a public reply: the clock and the lines, never the answers or the rules. */
export function publicFactsResult(result: FactsResultV2): PublicFactsResultV2 {
  return { seconds: result.seconds, elapsedMs: result.elapsedMs, endedBy: result.endedBy, operations: result.operations.map((op) => ({ ...op })) };
}

const FACTS_LINES: readonly FactsLine[] = ["secure", "slow", "gaps", "not-enough-answers"];
const FACT_ID = /^f\d{1,3}-\d{1,3}[pmxd]\d{1,3}$/;
const hasKeys = (value: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []) =>
  keys.every((k) => Object.hasOwn(value, k)) && Object.keys(value).every((k) => keys.includes(k) || optional.includes(k));

/** One stored operation line within the writer's bounds, on operation `op`. */
function lineFits(value: unknown, op: FactOperation, limitMs: number): boolean {
  if (!isRec(value) || !hasKeys(value, ["op", "line", "answered", "correct", "skipped", "medianMs"], ["tablesMissed"])) return false;
  const { answered, correct, skipped, medianMs, tablesMissed } = value;
  return value.op === op && FACTS_LINES.includes(value.line as FactsLine)
    && isWhole(answered, 0, MAX_FACT_ANSWERS) && isWhole(correct, 0, answered) && isWhole(skipped, 0, MAX_FACT_ANSWERS)
    && (medianMs === null || (isTime(medianMs) && medianMs <= limitMs))
    && (tablesMissed === undefined || (Array.isArray(tablesMissed) && tablesMissed.length <= 100 && tablesMissed.every((t) => isWhole(t, 0, MAX_TYPED))));
}

/** One stored answer of a result within the writer's bounds. */
function answerFits(value: unknown, limitMs: number): boolean {
  if (!isRec(value) || !hasKeys(value, ["id", "op", "a", "b", "answer", "factId", "response", "atMs", "browserMs", "correct", "serverMs"])) return false;
  const { id, a, b, answer, atMs, browserMs, serverMs } = value;
  return typeof id === "string" && FACT_ID.test(id) && value.factId === id && FACT_OPERATIONS.includes(value.op as FactOperation)
    && [a, b, answer].every((n) => isWhole(n, 0, MAX_TYPED)) && parseFactResponse(value.response) !== null
    && isWhole(atMs, 0, limitMs) && (browserMs === null || isWhole(browserMs, 0, atMs)) && isWhole(serverMs, 0, atMs) && typeof value.correct === "boolean";
}

/** The operation lines and clock shared by stored and public results. */
export function isPublicFactsResult(value: unknown): value is PublicFactsResultV2 {
  if (!isRec(value)) return false;
  const { seconds, elapsedMs, endedBy, operations } = value;
  return isWhole(seconds, 1, MAX_SECONDS) && isWhole(elapsedMs, 0, seconds * 1000)
    && (endedBy === "time" || endedBy === "early")
    && Array.isArray(operations) && (operations.length === 2 || operations.length === 4)
    && operations.every((line, i) => lineFits(line, FACT_OPERATIONS[i], seconds * 1000 + MAX_LATE_MS));
}

/**
 * A stored facts result (the result record's `facts`) within the writer's bounds, or null: the writer's keys only, a
 * step of at most 10 minutes, 2 or 4 operation lines in the writer's order, at most 600 answers, every count and time a
 * whole number in range. So the result code (factsResultView, publicFactsResult, the report) never throws on it.
 */
export function factsResultOf(value: unknown): FactsResultV2 | null {
  if (!isRec(value) || !hasKeys(value, ["rulesVersion", "seconds", "elapsedMs", "endedBy", "operations", "answers"])) return null;
  const { rulesVersion, answers } = value;
  if (!isPublicFactsResult(value)) return null;
  const { seconds } = value;
  if (typeof rulesVersion !== "string" || !VERSION.test(rulesVersion)) return null;
  const limitMs = seconds * 1000 + MAX_LATE_MS;
  if (!Array.isArray(answers) || answers.length > MAX_FACT_ANSWERS || !answers.every((a) => answerFits(a, limitMs))) return null;
  return value as unknown as FactsResultV2;
}

function rulesOf(value: unknown): FactsRules | null {
  if (!isRec(value) || !isRec(value.addends) || !isRec(value.tables)) return null;
  const n = (v: unknown) => (typeof v === "number" ? v : NaN);
  const rules: FactsRules = {
    version: typeof value.version === "string" ? value.version : "", seconds: n(value.seconds), lateMs: n(value.lateMs), tablesFromGrade: n(value.tablesFromGrade),
    addends: { min: n(value.addends.min), max: n(value.addends.max) }, tables: { min: n(value.tables.min), max: n(value.tables.max) },
    noRepeatWithin: n(value.noRepeatWithin), ahead: n(value.ahead), securePercent: n(value.securePercent), quickMs: n(value.quickMs),
    minAnswers: n(value.minAnswers), maxAnswers: n(value.maxAnswers),
  };
  return factsRulesProblem(rules) === null ? rules : null;
}

/** The attempt a facts step belongs to: its facts come from this grade and seed, never from the stored step. */
export interface FactsOwner { grade: number; seed: number }

/** Two plain JSON values are the same: the same keys, the same items in order, the same numbers, text and literals. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  if (isRec(a) || isRec(b)) {
    if (!isRec(a) || !isRec(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]));
  }
  return a === b;
}

/** What a replay gives: the session rebuilt by the writer, and how many writes made it after the start. */
export interface FactsReplay { session: FactsSession; writes: number }

/**
 * A stored session decoded by replay: the one rule for every stored step is that the writer (startFacts, submitFact,
 * endFacts) makes it again. The replay starts a step from the owner's grade and seed (never the stored ones) on the
 * stored rules, gives it each stored answer, in order, as the answer to the fact it is on, and, when `endWrite` says one
 * of the step's writes was an end, gives it the stored stop through endFacts: first when the stop is the time limit (an
 * end once the time is up comes before any late answer and stores the same step wherever it came), last otherwise (no
 * answer is taken after an early end). The stored session is valid only if the rebuilt one is the same JSON, key for key;
 * a refusal, a throw or any difference is null. So the decoder takes exactly what the writer makes, and a check added to
 * the writer is a check on what is read.
 */
export function replayFactsSession(stored: unknown, owner: FactsOwner, endWrite: boolean): FactsReplay | null {
  try {
    return replay(stored, owner, endWrite);
  } catch {
    return null;
  }
}

function replay(stored: unknown, owner: FactsOwner, endWrite: boolean): FactsReplay | null {
  if (!isRec(stored) || !Array.isArray(stored.answers)) return null;
  const rules = rulesOf(stored.rules);
  const stop = stored.endedMs;
  if (!rules || stored.answers.length > rules.maxAnswers || (endWrite && typeof stop !== "number")) return null;
  let session = startFacts({ grade: owner.grade, seed: owner.seed, rules });
  let writes = 0;
  /** The end write: refused (false) when the step's stop is already stored, as the writer then stores nothing. */
  const end = () => {
    const ended = endFacts(session, stop as number);
    if (ended === session) return false;
    session = ended;
    writes += 1;
    return true;
  };
  const endFirst = endWrite && stop === limitMs(rules);
  if (endFirst && !end()) return null;
  const facts = drawFacts(owner.grade, owner.seed, stored.answers.length, rules);
  for (const [i, entry] of (stored.answers as unknown[]).entries()) {
    if (!isRec(entry)) return null;
    const done = submitOn(session, { factId: facts[i].id, response: entry.response as string, atMs: entry.atMs as number, browserMs: entry.browserMs as number | null }, () => facts);
    if (!done.ok) return null;
    session = done.session;
    writes += 1;
  }
  if (endWrite && !endFirst && !end()) return null;
  return sameJson(session, stored) ? { session, writes } : null;
}

/** A stored session the writer can make for this owner, with or without an end write (replayFactsSession); null otherwise. */
export function parseFactsSession(value: unknown, owner: FactsOwner): FactsSession | null {
  return (replayFactsSession(value, owner, false) ?? replayFactsSession(value, owner, true))?.session ?? null;
}
