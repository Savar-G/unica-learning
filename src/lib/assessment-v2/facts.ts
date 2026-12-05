// The facts step of Assessment v2 (UNI-322): a 2-minute timed step that opens the test. The child types answers to
// basic facts; the result gives one line per operation. The step never moves the level and makes no gap topic: the
// placement engine never reads it. Pure functions over plain data: the caller passes the seed and every time value
// (milliseconds since the step started, measured by the server). Today's facts section (assessment/facts.ts) stays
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
  /** Each factor of a multiplication fact, and the divisor and quotient of a division fact. */
  tables: { min: number; max: number };
  /** The same fact never comes back within this many facts. */
  noRepeatWithin: number;
  /** How many facts still to come the screen gets, so it shows the next one without a wait. */
  ahead: number;
  /** Percent of an operation's answers right for "secure" or "slow". */
  securePercent: number;
  /** The median time per answer at or under this is "secure"; over it is "slow". */
  quickMs: number;
  /** Fewer answers than this on an operation is "not enough answers". */
  minAnswers: number;
}

/** The UNI-305 spec defaults (founders, 2026-12-02). */
export const DEFAULT_FACTS_RULES: FactsRules = {
  version: "2026-12-04.1",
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
};

export interface FactV2 {
  /** `f<n>`: the nth fact of the step, from 0. */
  id: string;
  op: FactOperation;
  a: number;
  b: number;
  answer: number;
}

/** A fact as the screen receives it: no answer. */
export type PublicFactV2 = Pick<FactV2, "id" | "a" | "op" | "b">;

export interface FactAnswerV2 extends FactV2 {
  factId: string;
  /** The typed answer, trimmed. Empty means the child skipped the fact: not an answer. */
  response: string;
  correct: boolean;
  /** Milliseconds from the start of the step to when the server received the answer. */
  atMs: number;
  /** The server's time on this fact: from the answer before it (or the start) to this one's arrival. */
  serverMs: number;
  /** The screen's time on this fact (shown to Enter), whole milliseconds, never more than `atMs`; null when there is none. */
  browserMs: number | null;
}

/** One facts step as the server stores it. Plain data. The facts come from the grade, the seed and the rules. */
export interface FactsSession {
  grade: number;
  seed: number;
  rules: FactsRules;
  answers: FactAnswerV2[];
  /** When the step ended early (milliseconds since its start); null while it runs or once it timed out. */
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

/** What the facts screen gets: the facts still to come and the clock, or the clock where it stopped. */
export type FactsStepView =
  | { status: "running"; seconds: number; elapsedMs: number; remainingMs: number; answered: number; facts: PublicFactV2[] }
  | { status: "ended"; seconds: number; elapsedMs: number; answered: number; endedBy: FactsEnd };

export type FactsLine = "secure" | "slow" | "gaps" | "not-enough-answers";

export interface FactsOperationResult {
  op: FactOperation;
  line: FactsLine;
  /** Facts with a typed answer (skips not counted). */
  answered: number;
  correct: number;
  skipped: number;
  /** Median time per answered fact: the screen's time, or the server's when there is none; null when nothing was answered. */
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
  /** Every answer, with its times. */
  answers: FactAnswerV2[];
}

const isWhole = (n: unknown, least: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= least;

/** Throws on rules a step cannot run on. */
export function validateFactsRules(rules: FactsRules): void {
  const ranges = [rules.addends, rules.tables];
  const wholes = [rules.seconds, rules.ahead, rules.minAnswers, rules.tablesFromGrade].every((n) => isWhole(n, 1)) &&
    [rules.lateMs, rules.noRepeatWithin, rules.quickMs].every((n) => isWhole(n, 0));
  if (!wholes || !ranges.every((r) => isWhole(r.min, 0) && isWhole(r.max, r.min)) || !(rules.securePercent > 0 && rules.securePercent <= 100)) {
    throw new Error(`The facts rules ${rules.version} are not valid.`);
  }
}

/** The operations of a grade: addition and subtraction, and from `tablesFromGrade` also multiplication and division. */
export function factOperations(grade: number, rules: FactsRules = DEFAULT_FACTS_RULES): readonly FactOperation[] {
  if (!Number.isInteger(grade)) throw new Error("The grade must be a whole number.");
  return grade >= rules.tablesFromGrade ? FACT_OPERATIONS : FACT_OPERATIONS.slice(0, 2);
}

function drawOne(op: FactOperation, int: (min: number, max: number) => number, rules: FactsRules): Omit<FactV2, "id"> {
  const { addends: add, tables: t } = rules;
  switch (op) {
    case "+": {
      const a = int(add.min, add.max);
      const b = int(add.min, add.max);
      return { op, a, b, answer: a + b };
    }
    case "-": {
      const b = int(add.min, add.max);
      const answer = int(add.min, add.max);
      return { op, a: b + answer, b, answer };
    }
    case "×": {
      const a = int(t.min, t.max);
      const b = int(t.min, t.max);
      return { op, a, b, answer: a * b };
    }
    case "÷": {
      const b = int(t.min, t.max);
      const answer = int(t.min, t.max);
      return { op, a: b * answer, b, answer };
    }
  }
}

const key = (f: Omit<FactV2, "id">) => `${f.a}${f.op}${f.b}`;

/**
 * The first `count` facts of a step: the operations in turn, so every operation gets the same number, give or take
 * one. The same grade, seed and rules always give the same facts, and a longer draw starts with a shorter one, so the
 * step can draw as far as any child gets.
 */
export function drawFacts(grade: number, seed: number, count: number, rules: FactsRules = DEFAULT_FACTS_RULES): FactV2[] {
  if (!Number.isInteger(seed)) throw new Error("The seed must be a whole number.");
  if (!isWhole(count, 0)) throw new Error("The count must be a whole number of 0 or more.");
  const ops = factOperations(grade, rules);
  const int = seededInts(seed, "facts-v2");
  const facts: FactV2[] = [];
  for (let i = 0; i < count; i++) {
    const op = ops[i % ops.length];
    const recent = new Set(facts.slice(-rules.noRepeatWithin).map(key));
    let drawn = drawOne(op, int, rules);
    for (let retry = 0; recent.has(key(drawn)) && retry < 20; retry++) drawn = drawOne(op, int, rules);
    facts.push({ id: `f${i}`, ...drawn });
  }
  return facts;
}

export function startFacts(input: { grade: number; seed: number; rules?: FactsRules }): FactsSession {
  const rules = input.rules ?? DEFAULT_FACTS_RULES;
  validateFactsRules(rules);
  drawFacts(input.grade, input.seed, 0, rules);
  return { grade: input.grade, seed: input.seed, rules, answers: [], endedMs: null };
}

const limitMs = (rules: FactsRules) => rules.seconds * 1000;
const isSkip = (a: FactAnswerV2) => a.response === "";

export function factsClock(session: FactsSession, atMs: number): FactsClock {
  const limit = limitMs(session.rules);
  const elapsedMs = session.endedMs ?? Math.min(Math.max(0, atMs), limit);
  const running = session.endedMs === null && elapsedMs < limit;
  return { running, elapsedMs, remainingMs: running ? limit - elapsedMs : 0, endedBy: running ? null : elapsedMs >= limit ? "time" : "early" };
}

export interface FactSubmissionV2 {
  factId: string;
  response: string;
  /** Milliseconds from the start of the step to when the server received the answer. */
  atMs: number;
  browserMs?: number | null;
}

/** Why an answer was not taken: the step ended, the fact has its answer, it is not the fact the step is on, or a time before the last answer. */
export type FactRefusal = "ended" | "answered" | "wrong-fact" | "bad-time";

function browserTime(ms: number | null | undefined, atMs: number): number | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  return Math.min(Math.round(ms), atMs);
}

/** Marks the answer to the fact the step is on. An answer after the step ended (past the late margin of a time out) is refused. */
export function submitFact(session: FactsSession, submission: FactSubmissionV2): { ok: true; session: FactsSession } | { ok: false; reason: FactRefusal } {
  const { atMs } = submission;
  const last = session.answers.at(-1)?.atMs ?? 0;
  if (!Number.isFinite(atMs) || atMs < last) return { ok: false, reason: "bad-time" };
  if (session.endedMs !== null || atMs > limitMs(session.rules) + session.rules.lateMs) return { ok: false, reason: "ended" };
  const at = session.answers.length;
  const fact = drawFacts(session.grade, session.seed, at + 1, session.rules)[at];
  if (session.answers.some((a) => a.factId === submission.factId)) return { ok: false, reason: "answered" };
  if (submission.factId !== fact.id) return { ok: false, reason: "wrong-fact" };
  const response = submission.response.trim();
  const correct = /^\d+$/.test(response) && Number(response) === fact.answer;
  const answer: FactAnswerV2 = { ...fact, factId: fact.id, response, correct, atMs, serverMs: atMs - last, browserMs: browserTime(submission.browserMs, atMs) };
  return { ok: true, session: { ...session, answers: [...session.answers, answer] } };
}

/** Ends the step early at `atMs`. A step that already ended stays as it was; the clock never runs past the limit. */
export function endFacts(session: FactsSession, atMs: number): FactsSession {
  if (!Number.isFinite(atMs)) throw new Error("atMs must be a time.");
  const clock = factsClock(session, atMs);
  return clock.running ? { ...session, endedMs: clock.elapsedMs } : session;
}

export function factsView(session: FactsSession, atMs: number): FactsStepView {
  const clock = factsClock(session, atMs);
  const answered = session.answers.filter((a) => !isSkip(a)).length;
  const { seconds } = session.rules;
  if (!clock.running) return { status: "ended", seconds, elapsedMs: clock.elapsedMs, answered, endedBy: clock.endedBy ?? "time" };
  const from = session.answers.length;
  const facts = drawFacts(session.grade, session.seed, from + session.rules.ahead, session.rules).slice(from).map(({ id, a, op, b }) => ({ id, a, op, b }));
  return { status: "running", seconds, elapsedMs: clock.elapsedMs, remainingMs: clock.remainingMs, answered, facts };
}

/** The tables of a fact: both factors of a multiplication, the divisor and the quotient of a division. */
const tablesOf = (a: FactAnswerV2): number[] => (a.op === "×" ? [a.a, a.b] : [a.b, a.answer]);

function lineOf(answered: number, correct: number, medianMs: number | null, rules: FactsRules): FactsLine {
  if (answered < rules.minAnswers || medianMs === null) return "not-enough-answers";
  if (!atLeast(correct, answered, rules.securePercent)) return "gaps";
  return medianMs <= rules.quickMs ? "secure" : "slow";
}

/** One line per operation of the grade, from the answers given. Skips are not answers; their time is not counted. */
export function scoreFacts(grade: number, answers: readonly FactAnswerV2[], rules: FactsRules = DEFAULT_FACTS_RULES): FactsOperationResult[] {
  return factOperations(grade, rules).map((op) => {
    const given = answers.filter((a) => a.op === op);
    const typed = given.filter((a) => !isSkip(a));
    const correct = typed.filter((a) => a.correct).length;
    const medianMs = median(typed.map((a) => a.browserMs ?? a.serverMs));
    const line = lineOf(typed.length, correct, medianMs, rules);
    const result: FactsOperationResult = { op, line, answered: typed.length, correct, skipped: given.length - typed.length, medianMs };
    if (line === "gaps" && (op === "×" || op === "÷")) {
      result.tablesMissed = [...new Set(typed.filter((a) => !a.correct).flatMap(tablesOf))].sort((x, y) => x - y);
    }
    return result;
  });
}

/** The result of the step at `atMs`: the clock where it stopped (or stands), one line per operation, every answer. */
export function factsResult(session: FactsSession, atMs: number): FactsResultV2 {
  const clock = factsClock(endFacts(session, atMs), atMs);
  return {
    rulesVersion: session.rules.version,
    seconds: session.rules.seconds,
    elapsedMs: clock.elapsedMs,
    endedBy: clock.endedBy ?? "time",
    operations: scoreFacts(session.grade, session.answers, session.rules),
    answers: session.answers.map((a) => ({ ...a })),
  };
}
