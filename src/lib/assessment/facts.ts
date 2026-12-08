// The timed facts section (#70): quick number facts, only the ones BC expects at the child's grade.
// Pure functions over plain data, like the session: the caller passes the seed and every time value.
// The server measures the times (ms since the section started), so the browser clock never decides when the time is up
// or which answers count. Each fact also keeps the browser's time on it, which the speed uses when it is there (#185).
import { atLeast } from "./constants";
import { rngFor, type Rng } from "./rng";
import type { ChildProfile, Grade } from "./types";

export type FactOp = "+" | "-" | "×" | "÷";

/** One fact family, with the BC grade that expects it (bc-math-curriculum-map.md, section 1). */
export type FactFamilyId = "add5" | "sub5" | "add10" | "sub10" | "add20" | "sub20" | "mul2510" | "mul234510" | "mul100" | "div100";

/** One fact as the server holds it. */
export interface Fact {
  id: string;
  family: FactFamilyId;
  a: number;
  op: FactOp;
  b: number;
  answer: number;
}

interface FactFamily {
  /** The first BC grade that expects this family. */
  bcGrade: Grade;
  /** BC learning standard, for example "4.8". */
  standard: string;
  /**
   * #242, #245: what the family's facts ask, the one source for both the standards and the skills a round tests: each
   * BC standard whose facts it asks, with the skill map skills of that standard its facts ask (skill-map.ts). A standard
   * whose BC title is these facts counts in every grade BC repeats them ("addition and subtraction facts to 20" in grades
   * 2-5, the facts to 100 in grades 4-7), also when its skills go past the facts (5.8 extends the facts to 20 to larger
   * numbers, 6.2 and 7.1 use strategies with larger numbers): then it lists no skill. A family of multiplication facts
   * lists no division skill.
   */
  asks: Readonly<Record<string, readonly string[]>>;
  draw(rng: Rng): Pick<Fact, "a" | "op" | "b" | "answer">;
}

const add = (a: number, b: number) => ({ a, op: "+" as const, b, answer: a + b });
const sub = (a: number, b: number) => ({ a, op: "-" as const, b, answer: a - b });
const mul = (a: number, b: number) => ({ a, op: "×" as const, b, answer: a * b });
/** Either order: 7 × 5 and 5 × 7 are the same fact. */
const either = (rng: Rng, a: number, b: number) => (rng.int(0, 1) ? mul(a, b) : mul(b, a));

/** Addition and subtraction facts to 20, in each grade BC lists them, with the skills an addition or a subtraction fact asks. */
const ADD_20 = { "1.3": ["1.3-add-within-20"], "2.3": ["2.3-fact-strategies-20"], "3.4": ["3.4-recall-addition-20"], "4.7": ["4.7-addition-facts-fluency"], "5.8": [] };
const SUB_20 = { "1.3": ["1.3-subtract-within-20"], "2.3": ["2.3-fact-strategies-20"], "3.4": ["3.4-subtraction-facts-20"], "4.7": ["4.7-addition-facts-fluency"], "5.8": [] };
/** Multiplication and division facts to 100, in each grade BC lists them: 10 × 10 holds the 2s, 5s and 10s of grade 4. */
const MUL_100 = { "4.8": ["4.8-multiplication-facts"], "5.9": ["5.9-recall-facts"], "6.2": [], "7.1": [] };
const DIV_100 = { "4.8": ["4.8-division-facts"], "5.9": [], "6.2": [], "7.1": [] };

const FAMILIES: Record<FactFamilyId, FactFamily> = {
  // D-156: Kindergarten. BC asks no fact recall in K; K5 "change in quantity to 10" and K2 "ways to make 5" are the
  // nearest standards, so a Kindergarten round adds and takes away within 5. The report shows accuracy only (D-120).
  add5: { bcGrade: 0, standard: "K5", asks: { K5: ["K5-add-on-change"] }, draw: (rng) => { const a = rng.int(1, 4); return add(a, rng.int(1, 5 - a)); } },
  sub5: { bcGrade: 0, standard: "K5", asks: { K5: ["K5-take-away-change"] }, draw: (rng) => { const a = rng.int(2, 5); return sub(a, rng.int(1, a - 1)); } },
  // 1.3 addition and subtraction to 20 (understanding); facts to 10 come first (K-1, "ways to make 10").
  add10: { bcGrade: 1, standard: "1.3", asks: { "1.3": ["1.3-add-within-20"] }, draw: (rng) => { const a = rng.int(1, 9); return add(a, rng.int(1, 10 - a)); } },
  sub10: { bcGrade: 1, standard: "1.3", asks: { "1.3": ["1.3-subtract-within-20"] }, draw: (rng) => { const a = rng.int(2, 10); return sub(a, rng.int(1, a)); } },
  // 2.3 addition and subtraction facts to 20.
  add20: { bcGrade: 2, standard: "2.3", asks: ADD_20, draw: (rng) => add(rng.int(2, 10), rng.int(2, 10)) },
  sub20: { bcGrade: 2, standard: "2.3", asks: SUB_20, draw: (rng) => { const b = rng.int(2, 10); return sub(b + rng.int(2, 10), b); } },
  // 4.8: recall 2s, 5s and 10s by the end of grade 4. 3.5 says memorizing multiplication facts is not intended in grade 3.
  mul2510: { bcGrade: 4, standard: "4.8", asks: { "4.8": ["4.8-multiplication-facts"] }, draw: (rng) => either(rng, rng.pick([2, 5, 10]), rng.int(2, 10)) },
  // 5.9: recall many facts (2s, 3s, 4s, 5s, 10s) by the end of grade 5.
  mul234510: { bcGrade: 5, standard: "5.9", asks: { "4.8": ["4.8-multiplication-facts"], "5.9": ["5.9-recall-facts"] }, draw: (rng) => either(rng, rng.pick([2, 3, 4, 5, 10]), rng.int(2, 10)) },
  // 6.2 and 7.1: multiplication and division facts to 100 (10 × 10, never 12 × 12).
  mul100: { bcGrade: 6, standard: "6.2", asks: MUL_100, draw: (rng) => mul(rng.int(2, 10), rng.int(2, 10)) },
  div100: { bcGrade: 6, standard: "6.2", asks: DIV_100, draw: (rng) => { const b = rng.int(2, 10); const q = rng.int(2, 10); return { a: b * q, op: "÷" as const, b, answer: q }; } },
};

/** The fact families for each school grade: what BC expects at that grade, never above it. */
export const FACTS_BY_GRADE: Record<Grade, readonly FactFamilyId[]> = {
  0: ["add5", "sub5"],
  1: ["add10", "sub10"],
  2: ["add20", "sub20"],
  3: ["add20", "sub20"],
  4: ["add20", "sub20", "mul2510"],
  5: ["add20", "sub20", "mul234510"],
  6: ["mul100", "div100"],
  7: ["mul100", "div100"],
  // D-156: BC grades 8 and 9 list no new facts; 7.1 is the last fact standard, so they keep grade 7's facts.
  8: ["mul100", "div100"],
  9: ["mul100", "div100"],
  // Reuse the existing facts round for internal upper-grade assessments.
  10: ["mul100", "div100"],
  11: ["mul100", "div100"],
  12: ["mul100", "div100"],
};

/**
 * #245: what a facts section with these families asked (FactFamily.asks): each BC standard it tested, with the skill map
 * skills of that standard it asked, each once. factsStandards and factsSkills read it, so the two always agree.
 */
export function factsCoverage(families: readonly FactFamilyId[]): Record<string, string[]> {
  const coverage: Record<string, string[]> = {};
  for (const [code, skills] of families.flatMap((f) => Object.entries(FAMILIES[f].asks))) {
    coverage[code] = [...new Set([...(coverage[code] ?? []), ...skills])];
  }
  return coverage;
}
/** #242: the BC standards a facts section with these families tested, so the profile does not call them untested. */
export const factsStandards = (families: readonly FactFamilyId[]): string[] => Object.keys(factsCoverage(families));
/** #242: the skill map skills a facts section with these families asked, each once. */
export const factsSkills = (families: readonly FactFamilyId[]): string[] => [...new Set(Object.values(factsCoverage(families)).flat())];

/** How long the section lasts (spec: 60-90 seconds; DESIGN.md: 60). */
export const FACTS_SECONDS = 60;
/** An answer sent just before the end may reach the server this much later and still count. */
export const FACTS_LATE_MS = 3000;

/** Facts drawn for one section: more than any child answers in the time, so the section never runs out. */
export const FACTS_DRAWN = 90;
/** The same fact never comes back within this many facts. */
const NO_REPEAT_WITHIN = 8;

const key = (f: Pick<Fact, "a" | "op" | "b">) => `${f.a}${f.op}${f.b}`;

/** What the server stores when the section starts. Plain data. */
export interface FactsTest {
  grade: Grade;
  facts: Fact[];
}

export interface FactSubmission {
  factId: string;
  /** The typed answer. Empty means the child skipped the fact. */
  response: string;
  /** Milliseconds from the start of the section to when the server received the answer, measured by the server. */
  atMs: number;
  /**
   * #185: the time on this fact as the browser measured it, from when the fact appeared to when the child pressed
   * Enter. It leaves out the time the answer waited to be saved (#122). Absent or null when the screen sent none.
   */
  browserMs?: number | null;
}

export interface FactAnswer extends FactSubmission {
  correct: boolean;
  /** #185: the server's time on this fact: from the answer before it (or the start of the section) to this one's arrival. */
  serverMs: number;
  /** The browser's time on this fact, whole milliseconds, never more than `atMs`; null when there is none. */
  browserMs: number | null;
}

/**
 * The browser's time on a fact as the section keeps it: whole milliseconds, and never more than the time the section
 * had run when the answer arrived (the fact appeared after the start and was answered before its arrival). Null when
 * the browser sent no time, or something that is not a time.
 */
function browserTime(ms: number | null | undefined, atMs: number): number | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  return Math.min(Math.round(ms), atMs);
}

/** The time on a fact for its speed: the browser's when there is one, else the server's (#185). */
const factTime = (a: FactAnswer) => a.browserMs ?? a.serverMs;

/** Plain data, so the server can store it and pick it up again. */
export interface FactsSession extends FactsTest {
  answers: FactAnswer[];
}

/** A fact as the browser receives it: no answer. */
export type PublicFact = Pick<Fact, "id" | "a" | "op" | "b">;

/**
 * The browser's facts screen. "ready" before the section starts; "running" with the facts still to come
 * (the browser shows them without a wait, so the time between answers is the child's, not the network's);
 * "done" when the time is up or every fact is answered. `answered` counts facts with an answer, not skips.
 */
export type FactsStep =
  | { status: "ready"; seconds: number }
  | { status: "running"; seconds: number; remainingMs: number; answered: number; facts: PublicFact[] }
  | { status: "done"; answered: number };

/** Draws the facts for a section. The same grade and seed always give the same facts; every province gets BC's facts. */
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

/** Marks the answer to the current fact. Throws when the time is up or the answer is for another fact. */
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

/** What the browser gets: the facts still to come and the time left, or "done". `elapsedMs` comes from the server. */
export function factsStep(session: FactsSession, elapsedMs: number): FactsStep {
  const answered = session.answers.filter((a) => !isSkip(a.response)).length;
  const remainingMs = SECTION_MS - elapsedMs;
  if (remainingMs <= 0 || !nextFact(session)) return { status: "done", answered };
  const facts = session.facts.slice(session.answers.length).map(({ id, a, op, b }) => ({ id, a, op, b }));
  return { status: "running", seconds: FACTS_SECONDS, remainingMs, answered, facts };
}

/** The part of a section the server stores when it starts. The answers are stored one row at a time. */
export function storedFacts(session: FactsSession): FactsTest {
  return { grade: session.grade, facts: session.facts };
}

// Starting values, tuned from the first real results (spec #54). Speed never says "behind": slow facts need practice.
/** A median time per answered fact at or under this is "quick". */
export const FACTS_QUICK_MS = 3000;
/** Percent of answered facts right for accuracy to be "secure". */
export const FACTS_SECURE_PERCENT = 90;
/**
 * The parent's report shows fact speed from this school grade (spec #181 story 8, D-120): BC does not expect memorized
 * facts in grades 1-4, so their report shows accuracy only. The admin sees the speed at every grade.
 */
export const FACT_SPEED_FROM_GRADE = 5;

export type FactsAccuracy = "secure" | "needs-practice";
export type FactsSpeed = "quick" | "needs-practice";

/** The facts section in the placement. Every number is measured; a status is null when nothing was answered. */
export interface FactsResult {
  /** The fact families the section asked. */
  families: FactFamilyId[];
  /** The length of the section. */
  seconds: number;
  /** Facts with an answer (skips not counted). */
  answered: number;
  correct: number;
  skipped: number;
  /** Median time per answered fact: each fact's browser time, or its server time when it has none (#185); null when nothing was answered. */
  medianMs: number | null;
  accuracy: FactsAccuracy | null;
  speed: FactsSpeed | null;
  /** Per-family results, derived from the seeded facts. Absent in older schema-1 profiles. */
  byFamily?: Partial<Record<FactFamilyId, Pick<FactsResult, "answered" | "correct" | "skipped" | "medianMs" | "accuracy" | "speed">>>;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Scores the section. The time of a fact is the browser's, from when it appeared to Enter; without one, the server's,
 * from the answer before it (or the start) to its own answer (#185). The browser's time leaves out the save queue, so a
 * fast child's speed is their typing speed, not the network's (#122).
 */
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

/** The facts row of the report: accuracy beside speed, never speed alone. */
export interface ReportFacts {
  /** What the section asked, in plain words: "Addition and subtraction facts to 20, and multiplication facts for 2, 5 and 10". */
  scope: string;
  seconds: number;
  answered: number;
  correct: number;
  /** Median seconds per answered fact, to one decimal; null when nothing was answered. */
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

/** Rebuilds a section from the stored facts and the answers in order, marking each one again. */
export function restoreFacts(stored: FactsTest, submissions: readonly FactSubmission[]): FactsSession {
  const start: FactsSession = { grade: stored.grade, facts: stored.facts, answers: [] };
  return submissions.reduce((session, { factId, response, atMs, browserMs }) => submitFact(session, { factId, response, atMs, browserMs }), start);
}
