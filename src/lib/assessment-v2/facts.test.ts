import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FACTS_RULES,
  drawFacts,
  endFacts,
  factOperations,
  factsClock,
  factsResult,
  factsView,
  scoreFacts,
  startFacts,
  submitFact,
  type FactAnswerV2,
  type FactOperation,
  type FactsRules,
  type FactsSession,
} from "@/lib/assessment-v2";

const SECOND = 1000;
const LIMIT = DEFAULT_FACTS_RULES.seconds * SECOND;
const GRADES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const SEEDS = Array.from({ length: 30 }, (_, i) => i * 7919 + 3);

/** The fact the step is on, as the screen shows it. */
function shown(session: FactsSession, atMs: number) {
  const view = factsView(session, atMs);
  if (view.status !== "running") throw new Error(`the step ended at ${atMs} ms`);
  return view.facts[0];
}

/** Answers the fact the step is on at `atMs`: right, wrong ("999") or skipped (""). */
function answerAt(session: FactsSession, atMs: number, how: "right" | "wrong" | "skip" = "right", browserMs?: number): FactsSession {
  const fact = drawFacts(session.grade, session.seed, session.answers.length + 1, session.rules).at(-1)!;
  expect(shown(session, atMs).id).toBe(fact.id);
  const response = how === "right" ? String(fact.answer) : how === "wrong" ? "999" : "";
  const done = submitFact(session, { factId: fact.id, response, atMs, browserMs });
  if (!done.ok) throw new Error(done.reason);
  return done.session;
}

describe("R1: the step runs for the configured 2 minutes", () => {
  it("runs to 120 s on the injected clock and ends there, not at today's 60 s", () => {
    expect(DEFAULT_FACTS_RULES.seconds).toBe(120);
    const session = startFacts({ grade: 4, seed: 1 });
    expect(factsView(session, 60 * SECOND)).toMatchObject({ status: "running", seconds: 120, elapsedMs: 60 * SECOND, remainingMs: 60 * SECOND });
    expect(factsView(session, LIMIT - 1)).toMatchObject({ status: "running", remainingMs: 1 });
    expect(factsView(session, LIMIT)).toEqual({ status: "ended", seconds: 120, elapsedMs: LIMIT, answered: 0, endedBy: "time" });
  });

  it("runs as long as the rules say", () => {
    const rules: FactsRules = { ...DEFAULT_FACTS_RULES, version: "test", seconds: 30 };
    const session = startFacts({ grade: 4, seed: 1, rules });
    expect(factsView(session, 29 * SECOND).status).toBe("running");
    expect(factsView(session, 30 * SECOND)).toMatchObject({ status: "ended", seconds: 30, elapsedMs: 30 * SECOND });
  });
});

describe("R2: the operations and facts of each grade, 3 to 12", () => {
  const within20 = (f: { op: FactOperation; a: number; b: number; answer: number }) =>
    f.op === "+" ? f.a + f.b === f.answer && f.answer <= 20 : f.a - f.b === f.answer && f.a <= 20 && f.answer >= 0;
  const tableFact = (f: { op: FactOperation; a: number; b: number; answer: number }) =>
    f.op === "×" ? f.a * f.b === f.answer && f.a <= 9 && f.b <= 9 : f.b * f.answer === f.a && f.b <= 9 && f.answer <= 9;
  const factorsOf = (grade: number) =>
    new Set(SEEDS.flatMap((seed) => drawFacts(grade, seed, 120)).flatMap((f) => (f.op === "×" ? [f.a, f.b] : f.op === "÷" ? [f.b, f.answer] : [])));

  it.each(GRADES)("grade %i: the right operations, every fact in range, tables to 9 x 9 with no grade limit", (grade) => {
    const ops = grade === 3 ? ["+", "-"] : ["+", "-", "×", "÷"];
    expect(factOperations(grade)).toEqual(ops);
    const facts = SEEDS.flatMap((seed) => drawFacts(grade, seed, 120));
    expect([...new Set(facts.map((f) => f.op))].sort()).toEqual([...ops].sort());
    expect(facts.filter((f) => !(f.op === "+" || f.op === "-" ? within20(f) : tableFact(f)))).toEqual([]);
    if (grade >= 4) expect([...factorsOf(grade)].sort((x, y) => x - y)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("starts a step for every grade from 3 to 12", () => {
    for (const grade of GRADES) expect(startFacts({ grade, seed: 5 }).grade).toBe(grade);
  });
});

describe("R3 and R4: operations drawn in turn, and the facts never run out", () => {
  it("gives every operation the same number of facts, give or take one, at any point of the step", () => {
    fc.assert(
      fc.property(fc.constantFrom(...GRADES), fc.integer(), fc.integer({ min: 0, max: 450 }), (grade, seed, count) => {
        const facts = drawFacts(grade, seed, count);
        const counts = factOperations(grade).map((op) => facts.filter((f) => f.op === op).length);
        return Math.max(...counts) - Math.min(...counts) <= 1;
      }),
    );
  });

  it("draws as far as asked, and a longer draw starts with the shorter one", () => {
    fc.assert(
      fc.property(fc.constantFrom(...GRADES), fc.integer(), fc.integer({ min: 0, max: 300 }), fc.integer({ min: 0, max: 300 }), (grade, seed, count, more) => {
        const short = drawFacts(grade, seed, count);
        const long = drawFacts(grade, seed, count + more);
        return short.length === count && long.length === count + more && JSON.stringify(long.slice(0, count)) === JSON.stringify(short);
      }),
    );
  });

  it.each([3, 4, 12])("grade %i: a child answering every 0.3 s for 120 s always has a next fact", (grade) => {
    let session = startFacts({ grade, seed: 42 });
    for (let at = 300; at < LIMIT; at += 300) {
      const view = factsView(session, at);
      expect(view.status === "running" && view.facts.length).toBe(DEFAULT_FACTS_RULES.ahead);
      session = answerAt(session, at);
    }
    expect(session.answers).toHaveLength(LIMIT / 300 - 1);
    expect(factsView(session, LIMIT)).toMatchObject({ status: "ended", answered: LIMIT / 300 - 1 });
  });
});

describe("R5: a fact with no answer when the time ends is not counted", () => {
  it("leaves out the fact on screen at the end, and refuses an answer after the late margin", () => {
    let session = startFacts({ grade: 3, seed: 9 });
    for (let i = 1; i <= 10; i++) session = answerAt(session, i * 10 * SECOND);
    const onScreen = shown(session, LIMIT - 1);
    expect(factsView(session, LIMIT).status).toBe("ended");
    const late = submitFact(session, { factId: onScreen.id, response: "1", atMs: LIMIT + DEFAULT_FACTS_RULES.lateMs + 1 });
    expect(late).toEqual({ ok: false, reason: "ended" });
    const result = factsResult(session, LIMIT + 10 * SECOND);
    expect(result.answers.map((a) => a.factId)).not.toContain(onScreen.id);
    expect(result.operations).toEqual([
      { op: "+", line: "slow", answered: 5, correct: 5, skipped: 0, medianMs: 10 * SECOND },
      { op: "-", line: "slow", answered: 5, correct: 5, skipped: 0, medianMs: 10 * SECOND },
    ]);
  });

  it("counts an answer that reaches the server inside the late margin after a time out", () => {
    let session = startFacts({ grade: 3, seed: 9 });
    session = answerAt(session, LIMIT - SECOND);
    const fact = drawFacts(3, 9, 2)[1];
    const late = submitFact(session, { factId: fact.id, response: String(fact.answer), atMs: LIMIT + DEFAULT_FACTS_RULES.lateMs });
    expect(late.ok && late.session.answers).toHaveLength(2);
  });

  it("refuses an answer to another fact, to a fact already answered, and after an early end", () => {
    let session = startFacts({ grade: 4, seed: 3 });
    session = answerAt(session, SECOND);
    expect(submitFact(session, { factId: "f0", response: "1", atMs: 2 * SECOND })).toEqual({ ok: false, reason: "answered" });
    expect(submitFact(session, { factId: "f5", response: "1", atMs: 2 * SECOND })).toEqual({ ok: false, reason: "wrong-fact" });
    expect(submitFact(session, { factId: "f1", response: "1", atMs: SECOND / 2 })).toEqual({ ok: false, reason: "bad-time" });
    const ended = endFacts(session, 3 * SECOND);
    expect(submitFact(ended, { factId: "f1", response: "1", atMs: 3 * SECOND })).toEqual({ ok: false, reason: "ended" });
  });
});

/** `n` answers on one operation, the first `right` correct, each taking `ms` in the browser. */
function answers(op: FactOperation, n: number, right: number, ms: number, wrongFacts: Array<[number, number]> = [[7, 8]]): FactAnswerV2[] {
  return Array.from({ length: n }, (_, i): FactAnswerV2 => {
    const [a, b] = i < right ? [2, 3] : wrongFacts[(i - right) % wrongFacts.length];
    const fact = op === "÷" ? { a: a * b, b: a, answer: b } : op === "×" ? { a, b, answer: a * b } : op === "+" ? { a, b, answer: a + b } : { a: a + b, b, answer: a };
    return { id: `f${i}`, factId: `f${i}`, op, ...fact, response: i < right ? String(fact.answer) : "999", correct: i < right, atMs: (i + 1) * ms, serverMs: ms, browserMs: ms };
  });
}
const lineFor = (op: FactOperation, list: FactAnswerV2[], rules = DEFAULT_FACTS_RULES) => scoreFacts(4, list, rules).find((r) => r.op === op)!;

describe("R6: one line per operation, at each configured boundary", () => {
  it.each([
    ["90% right, median 3 s: secure", 100, 90, 3000, "secure"],
    ["89% right: gaps", 100, 89, 3000, "gaps"],
    ["90% right, median 3.01 s: slow", 100, 90, 3010, "slow"],
    ["4 answers: not enough answers", 4, 4, 1000, "not-enough-answers"],
    ["5 answers: a line", 5, 5, 1000, "secure"],
    ["4 answers all wrong: not enough answers", 4, 0, 1000, "not-enough-answers"],
  ] as const)("%s", (_, n, right, ms, line) => {
    for (const op of ["+", "-", "×", "÷"] as const) expect(lineFor(op, answers(op, n, right, ms)).line).toBe(line);
  });

  it("takes every boundary from the rules, not from fixed numbers", () => {
    const rules: FactsRules = { ...DEFAULT_FACTS_RULES, version: "test", securePercent: 80, quickMs: 5000, minAnswers: 3 };
    expect(lineFor("+", answers("+", 10, 8, 3000), rules).line).toBe("secure");
    expect(lineFor("+", answers("+", 10, 7, 3000), rules).line).toBe("gaps");
    expect(lineFor("+", answers("+", 10, 9, 5000), rules).line).toBe("secure");
    expect(lineFor("+", answers("+", 10, 9, 5001), rules).line).toBe("slow");
    expect(lineFor("+", answers("+", 3, 3, 1000), rules).line).toBe("secure");
    expect(lineFor("+", answers("+", 2, 2, 1000), rules).line).toBe("not-enough-answers");
  });

  it("lists the tables missed on a gaps line for multiplication and division only", () => {
    const missed: Array<[number, number]> = [[7, 8], [6, 9]];
    expect(lineFor("×", answers("×", 10, 5, 2000, missed))).toMatchObject({ line: "gaps", tablesMissed: [6, 7, 8, 9] });
    expect(lineFor("÷", answers("÷", 10, 5, 2000, missed))).toMatchObject({ line: "gaps", tablesMissed: [6, 7, 8, 9] });
    expect(lineFor("+", answers("+", 10, 5, 2000, missed))).not.toHaveProperty("tablesMissed");
    expect(lineFor("×", answers("×", 10, 9, 2000, missed))).not.toHaveProperty("tablesMissed");
  });

  it("does not count a skip as an answer, and uses the server's time when the screen sent none", () => {
    let session = startFacts({ grade: 3, seed: 2 });
    for (let i = 1; i <= 12; i++) session = answerAt(session, i * 2 * SECOND, i <= 2 ? "skip" : "right");
    expect(scoreFacts(3, session.answers)).toEqual([
      { op: "+", line: "secure", answered: 5, correct: 5, skipped: 1, medianMs: 2 * SECOND },
      { op: "-", line: "secure", answered: 5, correct: 5, skipped: 1, medianMs: 2 * SECOND },
    ]);
  });

  it("gives every operation of the grade a line, in order", () => {
    expect(factsResult(startFacts({ grade: 7, seed: 1 }), LIMIT).operations.map((r) => [r.op, r.line])).toEqual([
      ["+", "not-enough-answers"], ["-", "not-enough-answers"], ["×", "not-enough-answers"], ["÷", "not-enough-answers"],
    ]);
  });
});

describe("R8: the clock stops when the step ends", () => {
  it("stays at 120 s after a time out", () => {
    const session = answerAt(startFacts({ grade: 4, seed: 8 }), 5 * SECOND);
    for (const at of [LIMIT, LIMIT + 5 * SECOND, LIMIT + 60 * SECOND]) {
      expect(factsClock(session, at)).toEqual({ running: false, elapsedMs: LIMIT, remainingMs: 0, endedBy: "time" });
    }
    expect(factsResult(session, LIMIT + 5 * SECOND)).toMatchObject({ elapsedMs: LIMIT, endedBy: "time" });
  });

  it("stays where an early end stopped it", () => {
    const ended = endFacts(answerAt(startFacts({ grade: 4, seed: 8 }), 5 * SECOND), 47 * SECOND);
    expect(factsView(ended, 47 * SECOND)).toEqual({ status: "ended", seconds: 120, elapsedMs: 47 * SECOND, answered: 1, endedBy: "early" });
    expect(factsView(ended, 52 * SECOND)).toEqual(factsView(ended, 47 * SECOND));
    expect(endFacts(ended, 90 * SECOND)).toBe(ended);
    expect(factsResult(ended, LIMIT * 3)).toMatchObject({ elapsedMs: 47 * SECOND, endedBy: "early" });
  });
});
