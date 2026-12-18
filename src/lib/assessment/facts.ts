import { atLeast } from "./constants";
import { rngFor, type Rng } from "./rng";
import type { ChildProfile, Grade } from "./types";

export type FactOp = "+" | "-" | "×" | "÷";

export type FactFamilyId = "add5" | "sub5" | "add10" | "sub10" | "add20" | "sub20" | "mul2510" | "mul234510" | "mul100" | "div100";

export interface Fact {
  id: string;
  family: FactFamilyId;
  a: number;
  op: FactOp;
  b: number;
  answer: number;
}

interface FactFamily {
  bcGrade: Grade;
  standard: string;
  asks: Readonly<Record<string, readonly string[]>>;
  draw(rng: Rng): Pick<Fact, "a" | "op" | "b" | "answer">;
}

const add = (a: number, b: number) => ({ a, op: "+" as const, b, answer: a + b });
const sub = (a: number, b: number) => ({ a, op: "-" as const, b, answer: a - b });
const mul = (a: number, b: number) => ({ a, op: "×" as const, b, answer: a * b });
const either = (rng: Rng, a: number, b: number) => (rng.int(0, 1) ? mul(a, b) : mul(b, a));

const ADD_20 = { "1.3": ["1.3-add-within-20"], "2.3": ["2.3-fact-strategies-20"], "3.4": ["3.4-recall-addition-20"], "4.7": ["4.7-addition-facts-fluency"], "5.8": [] };
const SUB_20 = { "1.3": ["1.3-subtract-within-20"], "2.3": ["2.3-fact-strategies-20"], "3.4": ["3.4-subtraction-facts-20"], "4.7": ["4.7-addition-facts-fluency"], "5.8": [] };
const MUL_100 = { "4.8": ["4.8-multiplication-facts"], "5.9": ["5.9-recall-facts"], "6.2": [], "7.1": [] };
const DIV_100 = { "4.8": ["4.8-division-facts"], "5.9": [], "6.2": [], "7.1": [] };

const FAMILIES: Record<FactFamilyId, FactFamily> = {
  add5: { bcGrade: 0, standard: "K5", asks: { K5: ["K5-add-on-change"] }, draw: (rng) => { const a = rng.int(1, 4); return add(a, rng.int(1, 5 - a)); } },
  sub5: { bcGrade: 0, standard: "K5", asks: { K5: ["K5-take-away-change"] }, draw: (rng) => { const a = rng.int(2, 5); return sub(a, rng.int(1, a - 1)); } },
  add10: { bcGrade: 1, standard: "1.3", asks: { "1.3": ["1.3-add-within-20"] }, draw: (rng) => { const a = rng.int(1, 9); return add(a, rng.int(1, 10 - a)); } },
  sub10: { bcGrade: 1, standard: "1.3", asks: { "1.3": ["1.3-subtract-within-20"] }, draw: (rng) => { const a = rng.int(2, 10); return sub(a, rng.int(1, a)); } },
  add20: { bcGrade: 2, standard: "2.3", asks: ADD_20, draw: (rng) => add(rng.int(2, 10), rng.int(2, 10)) },
  sub20: { bcGrade: 2, standard: "2.3", asks: SUB_20, draw: (rng) => { const b = rng.int(2, 10); return sub(b + rng.int(2, 10), b); } },
  mul2510: { bcGrade: 4, standard: "4.8", asks: { "4.8": ["4.8-multiplication-facts"] }, draw: (rng) => either(rng, rng.pick([2, 5, 10]), rng.int(2, 10)) },
  mul234510: { bcGrade: 5, standard: "5.9", asks: { "4.8": ["4.8-multiplication-facts"], "5.9": ["5.9-recall-facts"] }, draw: (rng) => either(rng, rng.pick([2, 3, 4, 5, 10]), rng.int(2, 10)) },
  mul100: { bcGrade: 6, standard: "6.2", asks: MUL_100, draw: (rng) => mul(rng.int(2, 10), rng.int(2, 10)) },
  div100: { bcGrade: 6, standard: "6.2", asks: DIV_100, draw: (rng) => { const b = rng.int(2, 10); const q = rng.int(2, 10); return { a: b * q, op: "÷" as const, b, answer: q }; } },
};

export const FACTS_BY_GRADE: Record<Grade, readonly FactFamilyId[]> = {
  0: ["add5", "sub5"],
  1: ["add10", "sub10"],
  2: ["add20", "sub20"],
  3: ["add20", "sub20"],
  4: ["add20", "sub20", "mul2510"],
  5: ["add20", "sub20", "mul234510"],
  6: ["mul100", "div100"],
  7: ["mul100", "div100"],
  8: ["mul100", "div100"],
  9: ["mul100", "div100"],
  10: ["mul100", "div100"],
  11: ["mul100", "div100"],
  12: ["mul100", "div100"],
};

export function factsCoverage(families: readonly FactFamilyId[]): Record<string, string[]> {
  const coverage: Record<string, string[]> = {};
  for (const [code, skills] of families.flatMap((f) => Object.entries(FAMILIES[f].asks))) {
    coverage[code] = [...new Set([...(coverage[code] ?? []), ...skills])];
  }
  return coverage;
}
export const factsStandards = (families: readonly FactFamilyId[]): string[] => Object.keys(factsCoverage(families));
export const factsSkills = (families: readonly FactFamilyId[]): string[] => [...new Set(Object.values(factsCoverage(families)).flat())];

export const FACTS_SECONDS = 60;
export const FACTS_LATE_MS = 3000;

export const FACTS_DRAWN = 90;
const NO_REPEAT_WITHIN = 8;

const key = (f: Pick<Fact, "a" | "op" | "b">) => `${f.a}${f.op}${f.b}`;

export interface FactsTest {
  grade: Grade;
  facts: Fact[];
}

export interface FactSubmission {
  factId: string;
  response: string;
  atMs: number;
  browserMs?: number | null;
}

export interface FactAnswer extends FactSubmission {
  correct: boolean;
  serverMs: number;
  browserMs: number | null;
}

function browserTime(ms: number | null | undefined, atMs: number): number | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  return Math.min(Math.round(ms), atMs);
}

const factTime = (a: FactAnswer) => a.browserMs ?? a.serverMs;

export interface FactsSession extends FactsTest {
  answers: FactAnswer[];
}

export type PublicFact = Pick<Fact, "id" | "a" | "op" | "b">;

export type FactsStep =
  | { status: "ready"; seconds: number }
  | { status: "running"; seconds: number; remainingMs: number; answered: number; facts: PublicFact[] }
  | { status: "done"; answered: number };

export function createFacts(profile: ChildProfile, seed: number): FactsSession {
  if (!Number.isInteger(seed)) throw new Error("The seed must be a whole number");
  const rng = rngFor(seed, "facts");
  const families = FACTS_BY_GRADE[profile.grade];
  const facts: Fact[] = [];
  for (let i = 0; i < FACTS_DRAWN; i++) {
    const family = families[i % families.length];
    let drawn = FAMILIES[family].draw(rng);
    const recent = new Set(facts.slice(-NO_REPEAT_WITHIN).map(key));
    for (let retry = 0; recent.has(key(drawn)) && retry < 20; retry++) drawn = FAMILIES[family].draw(rng);
    facts.push({ id: `f${i}`, family, ...drawn });
  }
  return { grade: profile.grade, facts, answers: [] };
}

const SECTION_MS = FACTS_SECONDS * 1000;
const isSkip = (response: string) => response.trim() === "";
const nextFact = (session: FactsSession): Fact | null => session.facts[session.answers.length] ?? null;

export function submitFact(session: FactsSession, submission: FactSubmission): FactsSession {
  const fact = nextFact(session);
  if (!fact) throw new Error("Every fact is answered");
  if (submission.factId !== fact.id) throw new Error(`Expected an answer to ${fact.id}, got ${submission.factId}`);
  const last = session.answers.at(-1)?.atMs ?? 0;
  if (!Number.isFinite(submission.atMs) || submission.atMs < last) throw new Error("atMs must be a time after the last answer");
  if (submission.atMs > SECTION_MS + FACTS_LATE_MS) throw new Error("The time is up");
  const response = submission.response.trim();
  const correct = /^\d+$/.test(response) && Number(response) === fact.answer;
  const { atMs } = submission;
  const answer: FactAnswer = { factId: fact.id, response, atMs, correct, serverMs: atMs - last, browserMs: browserTime(submission.browserMs, atMs) };
  return { ...session, answers: [...session.answers, answer] };
}

export function factsStep(session: FactsSession, elapsedMs: number): FactsStep {
  const answered = session.answers.filter((a) => !isSkip(a.response)).length;
  const remainingMs = SECTION_MS - elapsedMs;
  if (remainingMs <= 0 || !nextFact(session)) return { status: "done", answered };
  const facts = session.facts.slice(session.answers.length).map(({ id, a, op, b }) => ({ id, a, op, b }));
  return { status: "running", seconds: FACTS_SECONDS, remainingMs, answered, facts };
}

export function storedFacts(session: FactsSession): FactsTest {
  return { grade: session.grade, facts: session.facts };
}

export const FACTS_QUICK_MS = 3000;
export const FACTS_SECURE_PERCENT = 90;
export const FACT_SPEED_FROM_GRADE = 5;

export type FactsAccuracy = "secure" | "needs-practice";
export type FactsSpeed = "quick" | "needs-practice";

export interface FactsResult {
  families: FactFamilyId[];
  seconds: number;
  answered: number;
  correct: number;
  skipped: number;
  medianMs: number | null;
  accuracy: FactsAccuracy | null;
  speed: FactsSpeed | null;
  byFamily?: Partial<Record<FactFamilyId, Pick<FactsResult, "answered" | "correct" | "skipped" | "medianMs" | "accuracy" | "speed">>>;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function score(answers: readonly FactAnswer[]): Omit<FactsResult, "families" | "seconds" | "byFamily"> {
  const answered = answers.filter((a) => !isSkip(a.response));
  const correct = answered.filter((a) => a.correct).length;
  const medianMs = median(answered.map(factTime));
  return {
    answered: answered.length,
    correct,
    skipped: answers.length - answered.length,
    medianMs,
    accuracy: answered.length === 0 ? null : atLeast(correct, answered.length, FACTS_SECURE_PERCENT) ? "secure" : "needs-practice",
    speed: medianMs === null ? null : medianMs <= FACTS_QUICK_MS ? "quick" : "needs-practice",
  };
}

export function factsResult(session: FactsSession): FactsResult {
  const families = [...FACTS_BY_GRADE[session.grade]];
  const familyOf = new Map(session.facts.map((fact) => [fact.id, fact.family]));
  return {
    families,
    seconds: FACTS_SECONDS,
    ...score(session.answers),
    byFamily: Object.fromEntries(families.map((family) => [family, score(session.answers.filter((a) => familyOf.get(a.factId) === family))])),
  };
}

const SCOPE: Record<FactFamilyId, string> = {
  add5: "adding and taking away within 5",
  sub5: "adding and taking away within 5",
  add10: "addition and subtraction facts to 10",
  sub10: "addition and subtraction facts to 10",
  add20: "addition and subtraction facts to 20",
  sub20: "addition and subtraction facts to 20",
  mul2510: "multiplication facts for 2, 5 and 10",
  mul234510: "multiplication facts for 2, 3, 4, 5 and 10",
  mul100: "multiplication and division facts to 100",
  div100: "multiplication and division facts to 100",
};

export interface ReportFacts {
  scope: string;
  seconds: number;
  answered: number;
  correct: number;
  secondsPerFact: number | null;
  accuracy: FactsAccuracy | null;
  speed: FactsSpeed | null;
}

export function factsReport(result: FactsResult): ReportFacts {
  const scope = [...new Set(result.families.map((f) => SCOPE[f]))].join(", and ");
  return {
    scope: scope.charAt(0).toUpperCase() + scope.slice(1),
    seconds: result.seconds,
    answered: result.answered,
    correct: result.correct,
    secondsPerFact: result.medianMs === null ? null : Math.round(result.medianMs / 100) / 10,
    accuracy: result.accuracy,
    speed: result.speed,
  };
}

export function restoreFacts(stored: FactsTest, submissions: readonly FactSubmission[]): FactsSession {
  const start: FactsSession = { grade: stored.grade, facts: stored.facts, answers: [] };
  return submissions.reduce((session, { factId, response, atMs, browserMs }) => submitFact(session, { factId, response, atMs, browserMs }), start);
}
