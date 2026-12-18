import { atLeast } from "@/lib/assessment/constants";
import { median } from "@/lib/assessment/facts";
import { seededInts } from "./rng";

export type FactOperation = "+" | "-" | "×" | "÷";
export const FACT_OPERATIONS: readonly FactOperation[] = ["+", "-", "×", "÷"];

export interface FactsRules {
  version: string;
  seconds: number;
  lateMs: number;
  tablesFromGrade: number;
  addends: { min: number; max: number };
  tables: { min: number; max: number };
  noRepeatWithin: number;
  ahead: number;
  securePercent: number;
  quickMs: number;
  minAnswers: number;
  maxAnswers: number;
}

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
  id: string;
  op: FactOperation;
  a: number;
  b: number;
  answer: number;
}

export type PublicFactV2 = Pick<FactV2, "id" | "a" | "op" | "b">;

export interface FactEntryV2 {
  response: string;
  atMs: number;
  browserMs: number | null;
}

export interface FactAnswerV2 extends FactV2, FactEntryV2 {
  factId: string;
  correct: boolean;
  serverMs: number;
}

export interface FactsSession {
  grade: number;
  seed: number;
  rules: FactsRules;
  answers: FactEntryV2[];
  endedMs: number | null;
}

export type FactsEnd = "time" | "early";

export interface FactsClock {
  running: boolean;
  elapsedMs: number;
  remainingMs: number;
  endedBy: FactsEnd | null;
}

export type FactsEndedView = { status: "ended"; seconds: number; elapsedMs: number; answered: number; endedBy: FactsEnd };
export type FactsStepView =
  | { status: "running"; seconds: number; elapsedMs: number; remainingMs: number; answered: number; facts: PublicFactV2[] }
  | FactsEndedView;

export type FactsLine = "secure" | "slow" | "gaps" | "not-enough-answers";

export interface FactsOperationResult {
  op: FactOperation;
  line: FactsLine;
  answered: number;
  correct: number;
  skipped: number;
  medianMs: number | null;
  tablesMissed?: number[];
}

export interface FactsResultV2 {
  rulesVersion: string;
  seconds: number;
  elapsedMs: number;
  endedBy: FactsEnd;
  operations: FactsOperationResult[];
  answers: FactAnswerV2[];
}

export type PublicFactsResultV2 = Pick<FactsResultV2, "seconds" | "elapsedMs" | "endedBy" | "operations">;

const isWhole = (n: unknown, least: number, most = Number.MAX_SAFE_INTEGER): n is number => typeof n === "number" && Number.isInteger(n) && n >= least && n <= most;
const isRec = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

const MAX_TYPED = 999;
export const MAX_FACT_ANSWERS = 600;
const MAX_SECONDS = 600;
const MAX_LATE_MS = 10_000;
export const MAX_FACTS_ELAPSED_MS = MAX_SECONDS * 1000;
const VERSION = /^[0-9A-Za-z.-]{1,32}$/;

function poolSize(op: FactOperation, rules: FactsRules): number {
  const { min, max } = op === "+" || op === "-" ? rules.addends : rules.tables;
  return (max - min + 1) ** 2;
}

const recentSameOp = (op: FactOperation, rules: FactsRules) => Math.floor(rules.noRepeatWithin / (op === "+" || op === "-" ? 2 : 4));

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

export function validateFactsRules(rules: FactsRules): void {
  const problem = factsRulesProblem(rules);
  if (problem) throw new Error(`The facts rules ${String(rules.version)} are not valid: ${problem}.`);
}

export function parseFactResponse(response: unknown): { skip: true } | { skip: false; value: number } | null {
  if (typeof response !== "string" || !/^\d{0,3}$/.test(response)) return null;
  return response === "" ? { skip: true } : { skip: false, value: Number(response) };
}

export function factOperations(grade: number, rules: FactsRules = DEFAULT_FACTS_RULES): readonly FactOperation[] {
  if (!Number.isInteger(grade)) throw new Error("The grade must be a whole number.");
  return grade >= rules.tablesFromGrade ? FACT_OPERATIONS : FACT_OPERATIONS.slice(0, 2);
}

type Fact = Omit<FactV2, "id">;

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

function poolOf(op: FactOperation, rules: FactsRules): Fact[] {
  const { min, max } = rangeOf(op, rules);
  const out: Fact[] = [];
  for (let x = min; x <= max; x++) for (let y = min; y <= max; y++) out.push(factOf(op, x, y));
  return out;
}

const key = (f: Fact) => `${f.a}${f.op}${f.b}`;
const OP_LETTER: Record<FactOperation, string> = { "+": "p", "-": "m", "×": "x", "÷": "d" };
const idOf = (n: number, f: Fact) => `f${n}-${f.a}${OP_LETTER[f.op]}${f.b}`;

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
      const pool = poolOf(op, rules);
      const from = int(0, pool.length - 1);
      drawn = pool.map((_, j) => pool[(from + j) % pool.length]).find((f) => !recent.has(key(f)))!;
    }
    facts.push({ id: idOf(i, drawn), ...drawn });
  }
  return facts;
}

export function startFacts(input: { grade: number; seed: number; rules?: FactsRules }): FactsSession {
  const rules = input.rules ?? DEFAULT_FACTS_RULES;
  drawFacts(input.grade, input.seed, 0, rules);
  return { grade: input.grade, seed: input.seed, rules, answers: [], endedMs: null };
}

const limitMs = (rules: FactsRules) => rules.seconds * 1000;
const lastAtMs = (session: FactsSession) => session.answers.at(-1)?.atMs ?? 0;
const isSkip = (a: FactEntryV2) => a.response === "";

export function factsClock(session: FactsSession, atMs: number): FactsClock {
  const limit = limitMs(session.rules);
  const elapsedMs = session.endedMs ?? Math.min(Math.max(0, atMs, lastAtMs(session)), limit);
  const running = session.endedMs === null && elapsedMs < limit;
  return { running, elapsedMs, remainingMs: running ? limit - elapsedMs : 0, endedBy: running ? null : elapsedMs >= limit ? "time" : "early" };
}

export interface FactSubmissionV2 {
  factId: string;
  response: string;
  atMs: number;
  browserMs?: number | null;
}

export type FactRefusal = "bad-time" | "bad-answer" | "full" | "ended" | "answered" | "wrong-fact";

function browserTime(ms: number | null | undefined, atMs: number): number | null {
  if (!isTime(ms)) return null;
  return Math.min(Math.round(ms), atMs);
}

export function submitFact(session: FactsSession, submission: FactSubmissionV2): FactSubmitted {
  return submitOn(session, submission, () => drawFacts(session.grade, session.seed, session.answers.length + 1, session.rules));
}

type FactSubmitted = { ok: true; session: FactsSession } | { ok: false; reason: FactRefusal };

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

const tablesOf = (a: FactAnswerV2): number[] => (a.op === "×" ? [a.a, a.b] : [a.b, a.answer]);

function lineOf(answered: number, correct: number, medianMs: number | null, rules: FactsRules): FactsLine {
  if (answered < rules.minAnswers || medianMs === null) return "not-enough-answers";
  if (!atLeast(correct, answered, rules.securePercent)) return "gaps";
  return medianMs <= rules.quickMs ? "secure" : "slow";
}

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

export function factsResultView(result: FactsResultV2): FactsEndedView {
  const answered = result.operations.reduce((sum, op) => sum + op.answered, 0);
  return { status: "ended", seconds: result.seconds, elapsedMs: result.elapsedMs, answered, endedBy: result.endedBy };
}

export function publicFactsResult(result: FactsResultV2): PublicFactsResultV2 {
  return { seconds: result.seconds, elapsedMs: result.elapsedMs, endedBy: result.endedBy, operations: result.operations.map((op) => ({ ...op })) };
}

const FACTS_LINES: readonly FactsLine[] = ["secure", "slow", "gaps", "not-enough-answers"];
const FACT_ID = /^f\d{1,3}-\d{1,3}[pmxd]\d{1,3}$/;
const hasKeys = (value: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []) =>
  keys.every((k) => Object.hasOwn(value, k)) && Object.keys(value).every((k) => keys.includes(k) || optional.includes(k));

function lineFits(value: unknown, op: FactOperation, limitMs: number): boolean {
  if (!isRec(value) || !hasKeys(value, ["op", "line", "answered", "correct", "skipped", "medianMs"], ["tablesMissed"])) return false;
  const { answered, correct, skipped, medianMs, tablesMissed } = value;
  return value.op === op && FACTS_LINES.includes(value.line as FactsLine)
    && isWhole(answered, 0, MAX_FACT_ANSWERS) && isWhole(correct, 0, answered) && isWhole(skipped, 0, MAX_FACT_ANSWERS)
    && (medianMs === null || (isTime(medianMs) && medianMs <= limitMs))
    && (tablesMissed === undefined || (Array.isArray(tablesMissed) && tablesMissed.length <= 100 && tablesMissed.every((t) => isWhole(t, 0, MAX_TYPED))));
}

function answerFits(value: unknown, limitMs: number): boolean {
  if (!isRec(value) || !hasKeys(value, ["id", "op", "a", "b", "answer", "factId", "response", "atMs", "browserMs", "correct", "serverMs"])) return false;
  const { id, a, b, answer, atMs, browserMs, serverMs } = value;
  return typeof id === "string" && FACT_ID.test(id) && value.factId === id && FACT_OPERATIONS.includes(value.op as FactOperation)
    && [a, b, answer].every((n) => isWhole(n, 0, MAX_TYPED)) && parseFactResponse(value.response) !== null
    && isWhole(atMs, 0, limitMs) && (browserMs === null || isWhole(browserMs, 0, atMs)) && isWhole(serverMs, 0, atMs) && typeof value.correct === "boolean";
}

export function isPublicFactsResult(value: unknown): value is PublicFactsResultV2 {
  if (!isRec(value)) return false;
  const { seconds, elapsedMs, endedBy, operations } = value;
  return isWhole(seconds, 1, MAX_SECONDS) && isWhole(elapsedMs, 0, seconds * 1000)
    && (endedBy === "time" || endedBy === "early")
    && Array.isArray(operations) && (operations.length === 2 || operations.length === 4)
    && operations.every((line, i) => lineFits(line, FACT_OPERATIONS[i], seconds * 1000 + MAX_LATE_MS));
}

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

export interface FactsOwner { grade: number; seed: number }

function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  if (isRec(a) || isRec(b)) {
    if (!isRec(a) || !isRec(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]));
  }
  return a === b;
}

export interface FactsReplay { session: FactsSession; writes: number }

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

export function parseFactsSession(value: unknown, owner: FactsOwner): FactsSession | null {
  return (replayFactsSession(value, owner, false) ?? replayFactsSession(value, owner, true))?.session ?? null;
}
