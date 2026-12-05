import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FACTS_RULES,
  FACT_OPERATIONS,
  drawFacts,
  endFacts,
  factAnswers,
  factOperations,
  factsClock,
  factsResult,
  factsRulesProblem,
  factsView,
  parseFactResponse,
  parseFactsSession,
  scoreFacts,
  startFacts,
  submitFact,
  validateFactsRules,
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
    const facts = drawFacts(4, 3, 6);
    session = answerAt(session, SECOND);
    expect(submitFact(session, { factId: facts[0].id, response: "1", atMs: 2 * SECOND })).toEqual({ ok: false, reason: "answered" });
    expect(submitFact(session, { factId: facts[5].id, response: "1", atMs: 2 * SECOND })).toEqual({ ok: false, reason: "wrong-fact" });
    expect(submitFact(session, { factId: facts[1].id, response: "1", atMs: Number.NaN })).toEqual({ ok: false, reason: "bad-time" });
    const ended = endFacts(session, 3 * SECOND);
    expect(submitFact(ended, { factId: facts[1].id, response: "1", atMs: 3 * SECOND })).toEqual({ ok: false, reason: "ended" });
    expect(submitFact(ended, { factId: facts[0].id, response: "1", atMs: 3 * SECOND })).toEqual({ ok: false, reason: "ended" });
  });

  it("F12: refuses the next fact before the one before it is stored, and stores nothing", () => {
    const session = startFacts({ grade: 4, seed: 3 });
    const [, second] = drawFacts(4, 3, 2);
    expect(submitFact(session, { factId: second.id, response: String(second.answer), atMs: SECOND })).toEqual({ ok: false, reason: "wrong-fact" });
    expect(session.answers).toEqual([]);
  });

  it("keeps the answers in time order: a time before the last answer counts as the last answer's time", () => {
    const session = answerAt(startFacts({ grade: 4, seed: 3 }), 5 * SECOND);
    const next = drawFacts(4, 3, 2)[1];
    const done = submitFact(session, { factId: next.id, response: "", atMs: 4 * SECOND });
    expect(done.ok && done.session.answers.map((a) => a.atMs)).toEqual([5 * SECOND, 5 * SECOND]);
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

  it("does not count a skip as an answer, and times every answer by the server", () => {
    let session = startFacts({ grade: 3, seed: 2 });
    for (let i = 1; i <= 12; i++) session = answerAt(session, i * 2 * SECOND, i <= 2 ? "skip" : "right");
    expect(scoreFacts(3, factAnswers(session))).toEqual([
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

describe("F2: only the server's time scores the step", () => {
  /** One answer every `gapMs` on the server, right, each with a browser time from `browser`. */
  function timed(gapMs: number, browser: (i: number) => number | null, n = 24): FactsSession {
    let session = startFacts({ grade: 4, seed: 11 });
    for (let i = 0; i < n; i++) {
      const fact = drawFacts(4, 11, i + 1)[i];
      const done = submitFact(session, { factId: fact.id, response: String(fact.answer), atMs: (i + 1) * gapMs, browserMs: browser(i) });
      if (!done.ok) throw new Error(done.reason);
      session = done.session;
    }
    return session;
  }
  const scored = (session: FactsSession) => factsResult(session, LIMIT).operations;

  it("gives the same lines and medians whatever the browser sent", () => {
    const baseline = scored(timed(4 * SECOND, () => null));
    expect(baseline.map((op) => [op.line, op.medianMs])).toEqual(Array(4).fill(["slow", 4 * SECOND]));
    fc.assert(
      fc.property(fc.array(fc.option(fc.oneof(fc.constant(0), fc.nat({ max: 10_000_000 }), fc.double({ min: 0, max: 1e50, noNaN: true })), { nil: null }), { minLength: 24, maxLength: 24 }), (browser) => {
        expect(scored(timed(4 * SECOND, (i) => browser[i]))).toEqual(baseline);
      }),
    );
  });

  it("keeps the browser time as information only, never above the server's", () => {
    const answers = factsResult(timed(2 * SECOND, (i) => (i === 0 ? 1e50 : 500), 2), LIMIT).answers;
    expect(answers.map((a) => [a.serverMs, a.browserMs])).toEqual([[2 * SECOND, 2 * SECOND], [2 * SECOND, 500]]);
  });
});

describe("F4: a stored stop never reopens", () => {
  it("stores the time out on an end after the limit, and a lower time later still reads ended", () => {
    const session = startFacts({ grade: 4, seed: 7 });
    expect(factsView(session, LIMIT).status).toBe("ended");
    const timedOut = endFacts(session, LIMIT + SECOND);
    expect(timedOut.endedMs).toBe(LIMIT);
    for (const at of [LIMIT - 1, 0, LIMIT + 60 * SECOND]) expect(factsView(timedOut, at)).toEqual({ status: "ended", seconds: 120, elapsedMs: LIMIT, answered: 0, endedBy: "time" });
  });

  it("stores the time out on a late answer, and still takes another answer inside the late margin", () => {
    const facts = drawFacts(4, 7, 3);
    const first = submitFact(startFacts({ grade: 4, seed: 7 }), { factId: facts[0].id, response: String(facts[0].answer), atMs: LIMIT + SECOND });
    if (!first.ok) throw new Error(first.reason);
    expect(first.session.endedMs).toBe(LIMIT);
    expect(factsView(first.session, LIMIT - 10 * SECOND)).toMatchObject({ status: "ended", elapsedMs: LIMIT, endedBy: "time" });
    const second = submitFact(first.session, { factId: facts[1].id, response: "", atMs: LIMIT + DEFAULT_FACTS_RULES.lateMs });
    expect(second.ok && second.session.answers).toHaveLength(2);
  });

  it("never stops an early end before the last answer, and never turns the clock back", () => {
    const session = answerAt(startFacts({ grade: 4, seed: 7 }), 21 * SECOND);
    expect(endFacts(session, 20 * SECOND).endedMs).toBe(21 * SECOND);
    expect(factsClock(session, 20 * SECOND)).toMatchObject({ running: true, elapsedMs: 21 * SECOND });
  });
});

describe("F5: a fact id names the attempt's fact, not only its position", () => {
  /** A second seed whose first facts all differ from seed 7's, and one whose first fact is the same. */
  const first = drawFacts(4, 7, 4);
  const otherSeed = SEEDS.find((seed) => drawFacts(4, seed, 4).every((f, i) => f.a !== first[i].a || f.b !== first[i].b))!;
  const sameFirst = Array.from({ length: 5000 }, (_, i) => i + 100).find((seed) => drawFacts(4, seed, 1)[0].id === first[0].id)!;

  it.each(FACT_OPERATIONS.map((op, i) => [op, i] as const))("refuses another attempt's %s fact at the same position", (op, position) => {
    let session = startFacts({ grade: 4, seed: otherSeed });
    const own = drawFacts(4, otherSeed, position + 1);
    for (let i = 0; i < position; i++) session = answerAt(session, (i + 1) * SECOND);
    expect(own[position].op).toBe(op);
    expect(first[position].op).toBe(op);
    const foreign = submitFact(session, { factId: first[position].id, response: String(first[position].answer), atMs: 10 * SECOND });
    expect(foreign).toEqual({ ok: false, reason: "wrong-fact" });
    expect(submitFact(session, { factId: own[position].id, response: String(own[position].answer), atMs: 10 * SECOND }).ok).toBe(true);
  });

  it("takes an id from another attempt only when it is the same fact, and never one ahead", () => {
    expect(sameFirst).toBeDefined();
    const session = startFacts({ grade: 4, seed: sameFirst });
    expect(submitFact(session, { factId: first[0].id, response: String(first[0].answer), atMs: SECOND }).ok).toBe(true);
    expect(submitFact(session, { factId: drawFacts(4, sameFirst, 2)[1].id, response: "1", atMs: SECOND })).toEqual({ ok: false, reason: "wrong-fact" });
    expect(first.map((f) => f.id)).toEqual(first.map((f, i) => `f${i}-${f.a}${({ "+": "p", "-": "m", "×": "x", "÷": "d" } as const)[f.op]}${f.b}`));
  });
});

describe("F8: the rules a step can run on match the generator", () => {
  const rules = (over: Partial<FactsRules>): FactsRules => ({ ...DEFAULT_FACTS_RULES, version: "test", ...over });

  it.each([
    ["the defaults", rules({}), true],
    ["tables from 0: a division by 0", rules({ tables: { min: 0, max: 9 } }), false],
    ["tables 1 to 1, window 4: one fact, one in the window", rules({ tables: { min: 1, max: 1 }, noRepeatWithin: 4 }), false],
    ["tables 1 to 1, window 3: one fact, none in the window", rules({ tables: { min: 1, max: 1 }, noRepeatWithin: 3 }), true],
    ["no repeat window", rules({ noRepeatWithin: 0 }), false],
    ["addends 2 to 2, window 2: one fact, one in the window", rules({ addends: { min: 2, max: 2 }, noRepeatWithin: 2 }), false],
    ["addends 2 to 3, window 6: four facts, three in the window", rules({ addends: { min: 2, max: 3 }, noRepeatWithin: 6 }), true],
    ["addends 2 to 3, window 8: four facts, four in the window", rules({ addends: { min: 2, max: 3 }, noRepeatWithin: 8 }), false],
    ["an answer of four digits", rules({ tables: { min: 2, max: 40 } }), false],
    ["no answers allowed", rules({ maxAnswers: 0 }), false],
    ["no version", rules({ version: "" }), false],
    ["a time limit past safe milliseconds", rules({ seconds: Number.MAX_SAFE_INTEGER }), false],
    ["the writer's bounds: 600 seconds, a 10 s margin, 600 answers", rules({ seconds: 600, lateMs: 10_000, maxAnswers: 600 }), true],
    ["a step of 601 seconds", rules({ seconds: 601 }), false],
    ["a late margin of 10,001 ms", rules({ lateMs: 10_001 }), false],
    ["601 answers", rules({ maxAnswers: 601 }), false],
    ["a repeat window of 601", rules({ noRepeatWithin: 601 }), false],
    ["a version with a quote", rules({ version: 'a"b' }), false],
    ["a version of 33 characters", rules({ version: "v".repeat(33) }), false],
  ] as const)("%s", (_, candidate, valid) => {
    expect(factsRulesProblem(candidate) === null).toBe(valid);
    if (valid) expect(() => drawFacts(4, 1, 50, candidate)).not.toThrow();
    else expect(() => validateFactsRules(candidate)).toThrow(/not valid/);
    if (!valid) expect(() => drawFacts(4, 1, 1, candidate)).toThrow(/not valid/);
  });

  it("never repeats a fact inside the window on any rules it accepts", () => {
    const range = (least: number) => fc.tuple(fc.integer({ min: least, max: 5 }), fc.integer({ min: 0, max: 4 })).map(([min, span]) => ({ min, max: min + span }));
    fc.assert(
      fc.property(range(0), range(1), fc.integer({ min: 1, max: 12 }), fc.constantFrom(3, 4), fc.integer(), (addends, tables, noRepeatWithin, grade, seed) => {
        const candidate = rules({ addends, tables, noRepeatWithin });
        fc.pre(factsRulesProblem(candidate) === null);
        const keys = drawFacts(grade, seed, 120, candidate).map((f) => `${f.a}${f.op}${f.b}`);
        return keys.every((k, i) => !keys.slice(Math.max(0, i - noRepeatWithin), i).includes(k));
      }),
    );
  });
});

describe("F10: one answer grammar", () => {
  it.each([
    ["7", true], ["07", true], ["007", true], ["999", true], ["", true],
    [" 7", false], ["7 ", false], [" ", false], ["+7", false], ["-7", false], ["7.0", false], ["1e2", false], ["1000", false], ["7\n", false], ["٧", false],
  ])("%j: an answer is %s", (response, valid) => {
    expect(parseFactResponse(response) !== null).toBe(valid);
    const fact = drawFacts(4, 5, 1)[0];
    const done = submitFact(startFacts({ grade: 4, seed: 5 }), { factId: fact.id, response, atMs: SECOND });
    expect(done.ok ? true : done.reason === "bad-answer" ? false : done.reason).toBe(valid);
  });

  it("reads leading zeros as the number and an empty answer as a skip", () => {
    expect(parseFactResponse("07")).toEqual({ skip: false, value: 7 });
    expect(parseFactResponse("")).toEqual({ skip: true });
    const session = startFacts({ grade: 3, seed: 5 });
    const fact = drawFacts(3, 5, 1)[0];
    const done = submitFact(session, { factId: fact.id, response: String(fact.answer).padStart(3, "0"), atMs: SECOND });
    expect(done.ok && factAnswers(done.session)[0].correct).toBe(true);
  });
});

describe("F11: a step stores at most maxAnswers answers", () => {
  it("stores 600, ends the step with the last, refuses the 601st, and keeps the stored JSON small", () => {
    expect(DEFAULT_FACTS_RULES.maxAnswers).toBe(600);
    let session = startFacts({ grade: 12, seed: 4 });
    const facts = drawFacts(12, 4, 601);
    for (let i = 0; i < 600; i++) {
      const done = submitFact(session, { factId: facts[i].id, response: String(facts[i].answer), atMs: (i + 1) * 199, browserMs: 150 });
      if (!done.ok) throw new Error(`${i}: ${done.reason}`);
      session = done.session;
    }
    expect(session.answers).toHaveLength(600);
    expect(session.endedMs).toBe(600 * 199);
    expect(factsView(session, 600 * 199)).toMatchObject({ status: "ended", answered: 600, endedBy: "early" });
    expect(submitFact(session, { factId: facts[600].id, response: "1", atMs: 600 * 200 })).toEqual({ ok: false, reason: "full" });
    expect(JSON.stringify(session).length).toBeLessThan(30_000);
    expect(factsResult(session, LIMIT).answers).toHaveLength(600);
  });
});

describe("F9: a stored session is decoded by replay through the writer", () => {
  const OWNER = { grade: 4, seed: 6 };
  const session = answerAt(startFacts(OWNER), SECOND);
  it.each([
    ["a valid session", session, true],
    ["a copy through JSON", JSON.parse(JSON.stringify(session)), true],
    ["an empty object", {}, false],
    ["a number", 42, false],
    ["null", null, false],
    ["an answer that is a number", { ...session, answers: [{ ...session.answers[0], response: 7 }] }, false],
    ["an answer with spaces", { ...session, answers: [{ ...session.answers[0], response: " 7" }] }, false],
    ["an answer before the one before", { ...session, answers: [{ response: "", atMs: 5, browserMs: null }, { response: "", atMs: 4, browserMs: null }] }, false],
    ["an answer with no time", { ...session, answers: [{ response: "1", browserMs: null }] }, false],
    ["rules with no tables", { ...session, rules: { ...session.rules, tables: undefined } }, false],
    ["rules dividing by 0", { ...session, rules: { ...session.rules, tables: { min: 0, max: 9 } } }, false],
    ["a stop past the limit", { ...session, endedMs: LIMIT + 1 }, false],
    ["more answers than maxAnswers", { ...session, rules: { ...session.rules, maxAnswers: 1 }, answers: [...session.answers, ...session.answers] }, false],
    ["a full session with no stop", { ...session, rules: { ...session.rules, maxAnswers: 1 } }, false],
    ["a stop before its last answer", { ...session, endedMs: SECOND - 1 }, false],
    ["a stop at 0 after an answer", { ...session, endedMs: 0 }, false],
    ["an answer at 120100 ms with no stop (the writer stores the stop with it)", { ...session, answers: [{ response: "", atMs: LIMIT + 100, browserMs: null }], endedMs: null }, false],
    ["a browser time of 100.5 ms on an answer received at 100 ms", { ...session, answers: [{ response: "", atMs: 100, browserMs: 100.5 }] }, false],
    ["another seed than the attempt's (its answers would be marked on other facts)", { ...session, seed: 7 }, false],
    ["another grade than the attempt's (a Grade 3 step loses the x and / facts)", { ...session, grade: 3 }, false],
    ["an extra key on the session", { ...session, note: 1 }, false],
    ["an extra key on an answer", { ...session, answers: [{ ...session.answers[0], factId: "f0" }] }, false],
    ["an extra key on the rules", { ...session, rules: { ...session.rules, extra: 1 } }, false],
    ["an answer with no browser time key", { ...session, answers: [{ response: session.answers[0].response, atMs: SECOND }] }, false],
  ])("%s", (_, value, valid) => {
    const parsed = parseFactsSession(value, OWNER);
    expect(parsed !== null).toBe(valid);
    if (valid) expect(parsed).toEqual(session);
  });

  it("takes every stop the writer stores: a full step's, an early end at the last answer, and a time out before a late answer", () => {
    const full = answerAt(startFacts({ grade: 4, seed: 6, rules: { ...DEFAULT_FACTS_RULES, maxAnswers: 1 } }), SECOND);
    const early = endFacts(session, SECOND);
    const second = drawFacts(4, 6, 2)[1];
    const lateDone = submitFact(answerAt(startFacts({ grade: 4, seed: 6 }), LIMIT - SECOND), { factId: second.id, response: String(second.answer), atMs: LIMIT + 2 * SECOND });
    if (!lateDone.ok) throw new Error(lateDone.reason);
    const late = lateDone.session;
    expect(late.answers.at(-1)!.atMs).toBe(LIMIT + 2 * SECOND);
    expect([full.endedMs, early.endedMs, late.endedMs]).toEqual([SECOND, SECOND, LIMIT]);
    for (const stored of [full, early, late]) expect(parseFactsSession(JSON.parse(JSON.stringify(stored)), OWNER)).toEqual(stored);
  });

  // The class: the decoder takes exactly the sessions the writer (startFacts, submitFact, endFacts) can make.
  type WriterOp = { kind: "answer"; how: "right" | "wrong" | "skip"; atMs: number; browserMs: number | null } | { kind: "end"; atMs: number };
  const late = DEFAULT_FACTS_RULES.lateMs;
  const anyTime = fc.oneof(fc.integer({ min: -2 * SECOND, max: LIMIT + 5 * SECOND }), fc.constantFrom(0, 1, LIMIT - 1, LIMIT, LIMIT + 1, LIMIT + late, LIMIT + late + 1));
  const writerOp: fc.Arbitrary<WriterOp> = fc.oneof(
    { weight: 6, arbitrary: fc.record({ kind: fc.constant("answer" as const), how: fc.constantFrom("right" as const, "wrong" as const, "skip" as const), atMs: anyTime, browserMs: fc.option(fc.oneof(fc.nat({ max: 200_000 }), fc.double({ min: 0, max: 1e12, noNaN: true })), { nil: null }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("end" as const), atMs: anyTime }) },
  );
  /** The session the writer leaves after `ops` (a refused answer stores nothing), on rules holding at most `maxAnswers`. */
  const writtenSession = fc.tuple(fc.constantFrom(3, 4, 12), fc.integer(), fc.integer({ min: 1, max: 6 }), fc.array(writerOp, { maxLength: 10 })).map(([grade, seed, maxAnswers, ops]) => {
    let written = startFacts({ grade, seed, rules: { ...DEFAULT_FACTS_RULES, maxAnswers } });
    for (const op of ops) {
      if (op.kind === "end") {
        written = endFacts(written, op.atMs);
        continue;
      }
      const fact = drawFacts(grade, seed, written.answers.length + 1, written.rules).at(-1)!;
      const response = op.how === "right" ? String(fact.answer) : op.how === "wrong" ? "999" : "";
      const done = submitFact(written, { factId: fact.id, response, atMs: op.atMs, browserMs: op.browserMs });
      if (done.ok) written = done.session;
    }
    return written;
  });
  const throughJson = (value: unknown) => JSON.parse(JSON.stringify(value));

  it("takes every session the writer makes, as it was stored", () => {
    fc.assert(fc.property(writtenSession, (written) => {
      expect(parseFactsSession(throughJson(written), written)).toEqual(written);
    }), { numRuns: 300 });
  });

  it("starts a step only on a grade and seed the decoder takes: one rule, in startFacts", () => {
    for (const bad of [2 ** 53, -(2 ** 53), 1.5, NaN]) {
      expect(() => startFacts({ grade: 4, seed: bad }), String(bad)).toThrow(/safe whole/);
      expect(() => startFacts({ grade: bad, seed: 6 }), String(bad)).toThrow(/safe whole/);
    }
    const big = startFacts({ grade: 4, seed: Number.MAX_SAFE_INTEGER });
    expect(parseFactsSession(JSON.parse(JSON.stringify(big)), big)).toEqual(big);
  });

  it("replays a full step of maxAnswers answers quickly enough to decode on every read", () => {
    const facts = drawFacts(12, 4, 600);
    let full = startFacts({ grade: 12, seed: 4 });
    for (const [i, fact] of facts.entries()) {
      const done = submitFact(full, { factId: fact.id, response: String(fact.answer), atMs: (i + 1) * 199, browserMs: 150 });
      if (!done.ok) throw new Error(done.reason);
      full = done.session;
    }
    const startedAt = performance.now();
    expect(parseFactsSession(JSON.parse(JSON.stringify(full)), full)).toEqual(full);
    expect(performance.now() - startedAt).toBeLessThan(250);
  });

  it("takes only whole server times: a fractional time is refused by the writer, never stored", () => {
    const [f0] = drawFacts(4, 6, 1);
    expect(submitFact(startFacts({ grade: 4, seed: 6 }), { factId: f0.id, response: "1", atMs: 100.5 })).toEqual({ ok: false, reason: "bad-time" });
    expect(() => endFacts(startFacts({ grade: 4, seed: 6 }), 100.5)).toThrow(/whole/);
  });

  const lastIndex = (s: FactsSession) => s.answers.length - 1;
  const withAnswer = (s: FactsSession, i: number, over: Record<string, unknown>) => ({ ...s, answers: s.answers.map((a, j) => (j === i ? { ...a, ...over } : a)) });
  const firstTimed = (s: FactsSession) => s.answers.findIndex((a) => a.atMs >= 1);
  /** Each rule of the writer, broken on a session that can break it: [rule, can break it, broken copy]. */
  const BROKEN: [string, (s: FactsSession) => boolean, (s: FactsSession) => unknown][] = [
    ["an answer time is whole", (s) => s.answers.length > 0, (s) => withAnswer(s, 0, { atMs: s.answers[0].atMs + 0.5 })],
    ["an answer time is 0 or more", (s) => s.answers.length > 0, (s) => withAnswer(s, 0, { atMs: -1 })],
    ["an answer time never goes back", (s) => s.answers.length >= 2 && s.answers[lastIndex(s) - 1].atMs >= 1, (s) => withAnswer(s, lastIndex(s), { atMs: s.answers[lastIndex(s) - 1].atMs - 1 })],
    ["an answer comes inside the late margin", (s) => s.answers.length > 0, (s) => withAnswer(s, lastIndex(s), { atMs: LIMIT + late + 1 })],
    ["a browser time is whole", (s) => firstTimed(s) >= 0, (s) => withAnswer(s, firstTimed(s), { browserMs: 0.5 })],
    ["a browser time is never more than the answer's time", (s) => s.answers.length > 0, (s) => withAnswer(s, 0, { browserMs: s.answers[0].atMs + 1 })],
    ["a browser time is 0 or more", (s) => s.answers.length > 0, (s) => withAnswer(s, 0, { browserMs: -1 })],
    ["an answer at or after the limit stores the stop", (s) => s.answers.length > 0 && s.answers[lastIndex(s)].atMs >= LIMIT, (s) => ({ ...s, endedMs: null })],
    ["the answer that fills the step stores the stop", (s) => s.answers.length === s.rules.maxAnswers, (s) => ({ ...s, endedMs: null })],
    ["a stop is whole", (s) => s.endedMs !== null, (s) => ({ ...s, endedMs: s.endedMs === LIMIT ? LIMIT - 0.5 : s.endedMs! + 0.5 })],
    ["a stop is never before the last answer or the limit", (s) => s.answers.length > 0 && s.answers[lastIndex(s)].atMs >= 1, (s) => ({ ...s, endedMs: Math.min(s.answers[lastIndex(s)].atMs, LIMIT) - 1 })],
    ["a stop is never past the limit", () => true, (s) => ({ ...s, endedMs: LIMIT + 1 })],
    ["a step holds at most maxAnswers answers", () => true, (s) => ({ ...s, answers: Array.from({ length: s.rules.maxAnswers + 1 }, () => ({ response: "", atMs: 0, browserMs: null })) })],
    ["the seed is a safe whole number", () => true, (s) => ({ ...s, seed: 2 ** 53 })],
    ["the seed is the attempt's", () => true, (s) => ({ ...s, seed: s.seed + 1 })],
    ["the grade is the attempt's", () => true, (s) => ({ ...s, grade: s.grade === 3 ? 4 : 3 })],
    ["an answer is 1 to 3 digits or empty", (s) => s.answers.length > 0, (s) => withAnswer(s, 0, { response: "1234" })],
    ["an answer is text", (s) => s.answers.length > 0, (s) => withAnswer(s, 0, { response: 7 })],
    ["the session holds only the writer's keys", () => true, (s) => ({ ...s, extra: null })],
  ];

  it.each(BROKEN)("refuses a session that breaks the rule: %s", (_, canBreak, broken) => {
    fc.assert(fc.property(writtenSession, (written) => {
      fc.pre(canBreak(written));
      expect(parseFactsSession(throughJson(broken(written)), written)).toBeNull();
    }), { numRuns: 150 });
  });
});
