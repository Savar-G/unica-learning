import { SHAPES, shapeLibrary } from "./index";
import { checkShapes } from "../testing/shape-harness";
import { fingerprintProblem, readShapeFingerprints } from "../testing/shape-fingerprints";
import { divMentalBracketRegistration } from "../testing/registrations/div-mental-bracket";
import { divTwoDigitRegistration } from "../testing/registrations/div-two-digit-bracket";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateSnapshot, type SnapshotSheet } from "../bank/snapshot";
import { repeatNotices, sheetItems } from "../build/items";
import { answerLine, DIVISION_REVIEW, type Answer, type BookItem, type Face } from "../contract";
import { pick, seedFrom } from "../hash";
import { fitProblem, LAYOUTS, needsOf } from "../layout/templates";
import { divisionProblem } from "../testing/division-steps";
import { divisionBook, factsBook } from "../testing/sample";
import { solveDivision } from "./division-rows";
import { divisionAnswer } from "./whole-arithmetic";
import { divLong, type DivLongLimits } from "./div-long";
import { divMentalBracket } from "./div-mental-bracket";
import { divRemainder, type DivRemainderLimits } from "./div-remainder";
import { divFact } from "./div-fact";
import type { DivisionForm, DivisionQuestion } from "./division";

const r = (min: number, max: number) => ({ min, max });
const LONG: DivLongLimits = {
  dividendDigits: r(2, 3), dividend: r(10, 999), divisor: r(2, 9), quotient: r(1, 499), quotientDigits: r(1, 3), remainder: "any", start: "either",
  bringDownZero: "allowed", zeroInside: "allowed", zeroAtEnd: "allowed", leftOver: r(0, 2), form: "line",
};
const REMAINDER: DivRemainderLimits = { dividend: r(1, 89), divisors: [2, 3, 4, 5, 6, 7, 8, 9], quotient: r(0, 9), remainder: "any", form: "line" };
const ask = (dividend: number, divisor: number, parts: 1 | 2 = 2, form: "line" | "bracket" = "line"): DivisionQuestion => ({ dividend, divisor, form, parts });
const valuesOf = ({ parts }: Answer) => parts.map((p) => `${p.name} ${p.value}`).join(", ");
const rowsOf = ({ dividend, divisor, form, parts }: DivisionQuestion): string[] => {
  const blanks = parts === 2 ? "□R□" : "□";
  return form === "line" ? [`${dividend}÷${divisor}=${blanks}`] : [blanks, `${divisor})${dividend}`];
};

const EVERY = Array.from({ length: 8 }, (_, d) => Array.from({ length: 990 }, (_, n) => [n + 10, d + 2] as const)).flat();

describe("every dividend of 2 and 3 digits", () => {
  it("has the answer of plain division, the second computation finds it, and its steps hold on the paper, in both forms", () => {
    const wrong = EVERY.flatMap(([dividend, divisor], i) => {
      const [quotient, remainder] = [Math.floor(dividend / divisor), dividend % divisor];
      const form = i % 2 === 0 ? "line" as const : "bracket" as const;
      return ([1, 2] as const).filter((parts) => parts === 2 || remainder === 0).flatMap((parts) => {
        const question = ask(dividend, divisor, parts, form);
        const answer = divLong.answer(question);
        const said = valuesOf(answer) === (parts === 1 ? `answer ${quotient}` : `quotient ${quotient}, remainder ${remainder}`);
        const second = divLong.solveAgain(rowsOf(question));
        const same = second !== null && valuesOf(second.answer) === valuesOf(answer) && second.question.dividend === dividend && second.question.divisor === divisor && second.question.form === form && second.question.parts === parts;
        const steps = divLong.steps(question);
        const face = divLong.face(question);
        const rows = Math.max(...steps.flatMap((s) => s.marks.map((m) => ("row" in m ? Number(m.row) : 0))));
        const hasRoom = face.kind !== "bracket" || rows <= face.workLines;
        return said && same && hasRoom && divisionProblem(steps, answer, rowsOf(question)) === null && steps[steps.length - 1].text === answerLine(answer) ? [] : [`${dividend} ÷ ${divisor}`];
      });
    });
    expect(EVERY).toHaveLength(7920);
    expect(wrong).toEqual([]);
  });

  it("with a rest has no answer of one part", () => {
    for (const rows of [["37÷4=□"], ["□", "4)37"], ["433÷6=□"]]) for (const shape of [divFact, divRemainder, divLong]) expect(shape.solveAgain(rows)).toBeNull();
    expect(valuesOf(divLong.solveAgain(["□R□", "6)438"])!.answer)).toBe("quotient 73, remainder 0");
  });

  const kindOf = ([dividend, divisor]: readonly [number, number]) => {
    const text = String(dividend);
    const prefixes = [...text].map((_, i) => Number(text.slice(0, i + 1)));
    const start = prefixes.findIndex((n) => n >= divisor);
    const quotient = String(Math.floor(dividend / divisor));
    return {
      dividend, divisor, digits: text.length, quotient: Math.floor(dividend / divisor), quotientDigits: quotient.length, remainder: dividend % divisor, start: start === 0 ? "one" : "two",
      bringDownZero: text.slice(start + 1).includes("0"), zeroInside: quotient.slice(1, -1).includes("0"), zeroAtEnd: quotient.length > 1 && quotient.endsWith("0"),
      leftOver: prefixes.slice(start, -1).filter((n) => n % divisor > 0).length,
    };
  };
  const kinds = EVERY.map(kindOf);
  type Kind = (typeof kinds)[number];
  it.each<[string, Partial<DivLongLimits>, (k: Kind) => boolean]>([
    ["all", {}, () => true], ["nothing left", { remainder: "none" }, (k) => k.remainder === 0], ["something left", { remainder: "some" }, (k) => k.remainder > 0], ["5 to 8 left", { remainder: r(5, 8) }, (k) => k.remainder > 4],
    ["2 digits", { dividendDigits: r(2, 2) }, (k) => k.digits === 2], ["3 digits", { dividendDigits: r(3, 3) }, (k) => k.digits === 3], ["dividends from 95 to 105", { dividend: r(95, 105) }, (k) => k.dividend > 94 && k.dividend < 106],
    ["divisors 6 to 9", { divisor: r(6, 9) }, (k) => k.divisor > 5], ["quotients from 30 to 120", { quotient: r(30, 120) }, (k) => k.quotient > 29 && k.quotient < 121], ["2 digits of the quotient", { quotientDigits: r(2, 2) }, (k) => k.quotientDigits === 2],
    ["the first digit is enough", { start: "one" }, (k) => k.start === "one"], ["the first two digits", { start: "two" }, (k) => k.start === "two"], ["never brings down a zero", { bringDownZero: "never" }, (k) => !k.bringDownZero], ["always brings down a zero", { bringDownZero: "only" }, (k) => k.bringDownZero],
    ["no zero inside", { zeroInside: "never" }, (k) => !k.zeroInside], ["a zero inside", { zeroInside: "only" }, (k) => k.zeroInside], ["no zero at the end", { zeroAtEnd: "never" }, (k) => !k.zeroAtEnd], ["a zero at the end", { zeroAtEnd: "only" }, (k) => k.zeroAtEnd],
    ["nothing is carried on", { leftOver: r(0, 0) }, (k) => k.leftOver === 0], ["something is carried on two times", { leftOver: r(2, 2) }, (k) => k.leftOver === 2],
    ["many together", { dividendDigits: r(3, 3), remainder: "some", start: "two", zeroInside: "never", zeroAtEnd: "never", leftOver: r(1, 1), bringDownZero: "never" }, (k) => k.digits === 3 && k.remainder > 0 && k.start === "two" && !k.zeroInside && !k.zeroAtEnd && k.leftOver === 1 && !k.bringDownZero],
  ])("is counted one time by the limits, and the question at each place of the order is another one: %s", (_name, change, isInside) => {
    const limits = { ...LONG, ...change };
    const inside = kinds.filter(isInside);
    expect(divLong.count(limits)).toBe(inside.length);
    const seeds = Array.from({ length: 40 }, (_, i) => seedFrom("place", i));
    const found = seeds.map((seed) => divLong.generate(limits, seed).question);
    expect(found.map((q) => [q.dividend, q.divisor])).toEqual(seeds.map((seed) => inside[pick(seed, inside.length)]).map((k) => [k.dividend, k.divisor]));
    expect(new Set(found.map((q) => `${q.form} ${q.parts}`))).toEqual(new Set([limits.remainder === "none" ? "line 1" : "line 2"]));
    const scores = inside.map((k) => divLong.difficulty(ask(k.dividend, k.divisor)));
    expect(divLong.difficultyRange(limits)).toEqual({ easiest: Math.min(...scores), hardest: Math.max(...scores) });
  });

  it.each<[string, object, (k: Kind) => boolean]>([
    ["legacy limits", {}, () => true],
    ["any brought-down digit", { bringDownZero: "allowed" }, () => true],
    ["brings down a zero", { bringDownZero: "only" }, (k) => k.bringDownZero],
    ["no zero brought down or in the exact two-digit quotient", { remainder: "none", quotientDigits: r(2, 2), bringDownZero: "never", zeroAtEnd: "never" },
      (k) => k.remainder === 0 && k.quotientDigits === 2 && !k.bringDownZero && !k.zeroAtEnd],
    ["three quotient places", { quotientDigits: r(3, 3) }, (k) => k.quotientDigits === 3],
    ["no intermediate remainder", { leftOver: r(0, 0) }, (k) => k.leftOver === 0],
    ["no inner zero", { zeroInside: "never" }, (k) => !k.zeroInside],
    ["no final zero", { zeroAtEnd: "never" }, (k) => !k.zeroAtEnd],
    ["an inner zero and any ending", { zeroInside: "only", zeroAtEnd: "allowed" }, (k) => k.zeroInside],
    ["a final zero", { zeroAtEnd: "only" }, (k) => k.zeroAtEnd],
    ["exact per-place division", { remainder: "none", quotientDigits: r(3, 3), leftOver: r(0, 0), zeroInside: "never", zeroAtEnd: "never" },
      (k) => k.remainder === 0 && k.quotientDigits === 3 && k.leftOver === 0 && !k.zeroInside && !k.zeroAtEnd],
  ])("agrees with independent mental-bracket membership and seeded order: %s", (_name, change, allows) => {
    const raw = { dividend: r(14, 873), divisor: r(2, 7), remainder: "any", ...change };
    const read = divMentalBracket.readLimits(raw);
    if (!read.ok) throw new Error(read.problem);
    expect(read.limits).toEqual(raw);
    const parts = read.limits.remainder === "none" ? 1 : 2;
    const domain = kinds.filter(({ dividend, divisor }) => dividend >= 14 && dividend <= 873 && divisor <= 7);
    const candidates = domain.sort((a, b) => a.dividend - b.dividend || a.divisor - b.divisor);
    const question = ({ dividend, divisor }: Kind) => ask(dividend, divisor, parts, "bracket");
    const expected = candidates.filter(allows).map(question);
    const space = divMentalBracket.space!(read.limits);
    expect(space.count).toBe(expected.length);
    expect(Array.from({ length: space.count }, (_, i) => space.at(i, "").question)).toEqual(expected);
    expect(candidates.map(question).filter((q) => divMentalBracket.contains!(q, read.limits))).toEqual(expected);
    for (let i = 0; i < 40; i++) {
      const seed = seedFrom("mental-bracket", i);
      const item = divMentalBracket.generate(read.limits, seed);
      expect(item.question).toEqual(expected[pick(seed, expected.length)]);
      expect(divMentalBracket.solveAgain(rowsOf(item.question))).toEqual(item);
    }
  });

  it.each([
    [{ quotientDigits: r(0, 2) }, /quotientDigits must be from 1 to 3/],
    [{ leftOver: r(0, 3) }, /leftOver must be from 0 to 2/],
    [{ zeroInside: undefined }, /zeroInside must be/],
    [{ bringDownZero: false }, /bringDownZero must be/],
    [{ zeroAtEnd: true }, /zeroAtEnd must be/],
    [{ quotientDigits: r(3, 3) }, /no question meets these limits/],
    [{ unrecognized: 1 }, /unknown limit/],
  ])("refuses invalid or impossible optional mental-bracket limits: %j", (change, problem) => {
    expect(divMentalBracket.readLimits({ dividend: r(18, 27), divisor: r(3, 3), remainder: "none", ...change })).toEqual({
      ok: false, problem: expect.stringMatching(problem),
    });
  });

  it("retains the committed fingerprint for existing mental-bracket rows", () => {
    const shape = SHAPES.get(divMentalBracket.id)!;
    expect(fingerprintProblem(shape, divMentalBracketRegistration, readShapeFingerprints())).toBeNull();
  });

  it("is counted by div.remainder, with the divisors of the set only", () => {
    const all = Array.from({ length: 89 }, (_, n) => n + 1).flatMap((n) => [2, 3, 4, 5, 6, 7, 8, 9].filter((d) => Math.floor(n / d) <= 9).map((d) => [n, d]));
    expect(divRemainder.count(REMAINDER)).toBe(all.length);
    expect(divRemainder.count({ ...REMAINDER, quotient: r(1, 9) })).toBe(all.filter(([n, d]) => n >= d).length);
    expect(divRemainder.count({ ...REMAINDER, divisors: [3, 8], remainder: "some" })).toBe(all.filter(([n, d]) => (d === 3 || d === 8) && n % d > 0).length);
  });
});

describe("the form of a row", () => {
  it.each([["none", 1], ["any", 2], ["some", 2], [r(0, 3), 2], [r(2, 2), 2]] as const)("has the parts that the limits say, for each of its questions: remainder %j", (remainder, parts) => {
    for (const form of ["line", "bracket"] as const) {
      const long = Array.from({ length: 60 }, (_, i) => divLong.generate({ ...LONG, form, remainder }, seedFrom("form", i)).question);
      const small = divRemainder.list!({ ...REMAINDER, form, remainder });
      for (const q of [...long, ...small]) expect([q.form, q.parts]).toEqual([form, parts]);
      for (const shape of [divLong, divRemainder]) for (const q of [long[0], small[0]]) expect(shape.answer(q).parts.map((p) => p.name)).toEqual(parts === 2 ? ["quotient", "remainder"] : ["answer"]);
    }
  });

  it("with a remainder area prints it for a question that leaves nothing too, and its answer is 0", () => {
    expect(divRemainder.list!({ ...REMAINDER, dividend: r(36, 36), divisors: [4] })).toEqual([ask(36, 4)]);
    expect(valuesOf(divRemainder.answer(ask(36, 4)))).toBe("quotient 9, remainder 0");
  });

  it.each([
    [divFact, ask(35, 5, 1), [{ text: "35" }, { text: "÷" }, { text: "5" }, { text: "=" }, { blank: "answer" }]],
    [divLong, ask(437, 6), [{ text: "437" }, { text: "÷" }, { text: "6" }, { text: "=" }, { blank: "quotient" }, { text: "R" }, { blank: "remainder" }]],
  ] as const)("is a line of tokens: %#", (shape, question, tokens) => expect(shape.face(question)).toEqual({ kind: "equation", tokens }));

  it.each([
    [divFact, ask(100, 10, 1, "bracket"), { kind: "bracket", above: [{ blank: "answer" }], outside: "10", inside: "100", workLines: 0 }],
    [divRemainder, ask(37, 4, 2, "bracket"), { kind: "bracket", above: [{ blank: "quotient" }, { text: "R" }, { blank: "remainder" }], outside: "4", inside: "37", workLines: 2 }],
    [divRemainder, ask(3, 4, 2, "bracket"), { kind: "bracket", above: [{ blank: "quotient" }, { text: "R" }, { blank: "remainder" }], outside: "4", inside: "3", workLines: 2 }],
    [divLong, ask(438, 6, 1, "bracket"), { kind: "bracket", above: [{ blank: "answer" }], outside: "6", inside: "438", workLines: 4 }],
    [divLong, ask(614, 6, 2, "bracket"), { kind: "bracket", above: [{ blank: "quotient" }, { text: "R" }, { blank: "remainder" }], outside: "6", inside: "614", workLines: 6 }],
  ] as const)("is a bracket with room for two lines of work for each digit of the quotient: %#", (shape, question, face) => expect(shape.face(question)).toEqual(face));

  it("is not part of what a question is: one question in two forms is the same question", () => {
    for (const shape of [divFact, divRemainder, divLong]) {
      const forms = [ask(36, 4), ask(36, 4, 1), ask(36, 4, 2, "bracket"), ask(36, 4, 1, "bracket")].map((q) => shape.identity?.(q));
      expect(new Set(forms.map((f) => JSON.stringify(f)))).toEqual(new Set(['{"dividend":36,"divisor":4}']));
    }
  });
});

describe("a sheet with both forms", () => {
  const sheetOf = (shape: string, front: object, back: object): SnapshotSheet => {
    const side = (id: string, template: string, limits: object) => ({ instruction: "Divide.", template, rows: [{ id, shape, items: 3, limits }] });
    const snapshot = { format: 1, id: "forms", level: { id: "level", name: "3" }, topics: [{ id: "topic", code: "3-1", title: "Forms", sheets: ["s"] }], sheets: [{ id: "s", firstPage: 1, front: side("f", "brackets-1x3", front), back: side("b", "remainders-1x10", back) }] };
    const read = validateSnapshot(snapshot);
    if (!read.ok) throw new Error(read.problems.join(" "));
    return read.snapshot.sheets.get("s")!;
  };
  const numbers = (items: readonly BookItem[]) => items.map(({ question }) => { const { dividend, divisor } = question as DivisionQuestion; return `${dividend}÷${divisor}`; });
  it.each<[string, object, (last: number) => object]>([
    ["div.remainder", REMAINDER, (last) => ({ dividend: r(30, last), divisors: [4] })],
    ["div.long", LONG, (last) => ({ dividend: r(30, last), divisor: r(4, 4) })],
  ])("has no question of %s in both forms while the row has others, and says so when it has none", (shape, wide, only) => {
    const sheet = sheetOf(shape, { ...wide, ...only(35), form: "bracket" }, { ...wide, ...only(35), form: "line" });
    for (let attempt = 1; attempt <= 20; attempt++) {
      const items = sheetItems(sheet, "child", attempt);
      expect(new Set(numbers(items)).size).toBe(6);
      expect(repeatNotices(sheet, items)).toEqual([]);
    }
    const few = sheetOf(shape, { ...wide, ...only(32), form: "bracket" }, { ...wide, ...only(32), form: "line" });
    expect(repeatNotices(few, sheetItems(few, "child", 1))).toEqual(['Sheet "s", back side, row "b": 3 questions are on the front side too.']);
  });
});

describe("the example book of divisions", () => {
  const FORMS = ["line", "bracket"] as const;
  const sizes = (form: DivisionForm) => [
    ...divFact.list!({ divisors: [2, 3, 4, 5, 6, 7, 8, 9, 10], quotient: r(0, 10), order: "mixed", form }).map((q) => ({ face: divFact.face(q), answer: divFact.answer(q) })),
    ...(["none", "any"] as const).flatMap((remainder) => [1, 2, 3].flatMap((n) => [2, 3].flatMap((digits) => {
      const limits = { ...LONG, form, remainder, quotientDigits: r(n, n), dividendDigits: r(digits, digits) };
      const small = n === 1 && digits === 2 ? [divRemainder.worstCase({ ...REMAINDER, form, remainder }).question].map((q) => ({ face: divRemainder.face(q), answer: divRemainder.answer(q) })) : [];
      return [...small, ...(divLong.count(limits) > 0 ? [divLong.worstCase(limits).question].map((q) => ({ face: divLong.face(q), answer: divLong.answer(q) })) : [])];
    }))),
  ];
  const every = FORMS.flatMap(sizes);
  const most = (questions: readonly { face: Face; answer: Answer }[]) => {
    const needs = questions.map((q) => needsOf(q.face, q.answer));
    return Object.fromEntries(Object.keys(needs[0] ?? {}).map((name) => [name, Math.max(...needs.map((n) => n[name]))]));
  };
  const old = new Set(factsBook().pages.map((p) => p.template));
  const taken = [...LAYOUTS.values()].filter((t) => !old.has(t.id) && t.id !== DIVISION_REVIEW.template).map((t) => [t.id, t, every.filter((q) => fitProblem(t, q.face, q.answer) === null)] as const).filter(([, , questions]) => questions.length > 0);

  it("has a sheet for each template that no other example book has and that takes a division", () => {
    expect(taken.map(([id]) => id)).toEqual(["facts-2x8", "remainders-1x10", "brackets-2x6", "brackets-2x4", "brackets-2x3", "brackets-1x4", "brackets-1x3"]);
    const shapesAndForms = new Set(divisionBook().items.map((i) => `${i.shape} ${(i.question as DivisionQuestion).form}`));
    expect(shapesAndForms).toEqual(new Set(["div.fact", "div.remainder", "div.long"].flatMap((id) => FORMS.map((form) => `${id} ${form}`))));
  });

  it.each(taken.flatMap(([id, , questions]) => (["front", "back"] as const).map((side) => [id, side, questions] as const)))("has the widest question that a template takes, in each way that it is wide: %s, %s side", (id, side, questions) => {
    const { pages, items } = divisionBook();
    const own = pages.filter((p) => p.template === id && p.side === side).flatMap((p) => items.filter((i) => i.id.startsWith(`${p.id}/`)));
    expect(most(own)).toEqual(most(questions));
  });
});

describe("the question of a seed", () => {
  it("does not depend on what was asked before, and does not change the limits", () => {
    const limits = structuredClone(LONG);
    const one = divLong.generate(limits, "seed");
    limits.dividend.max = 20;
    expect(divLong.generate(limits, "seed").question.dividend).toBeLessThanOrEqual(20);
    limits.dividend.max = 999;
    expect(divLong.generate(limits, "seed")).toEqual(one);
    expect(limits).toEqual(LONG);
  });
  it("is in a list only where the space is small", () => expect([divFact, divRemainder, divLong].map((s) => s.list !== undefined)).toEqual([true, true, false]));
});

describe("printed division products", () => {
  it("puts the quotient before the divisor in facts and both estimates", () => {
    expect(divFact.steps(ask(35, 5, 1))[0].text).toBe("7 × 5 = 35");
    expect(divRemainder.steps(ask(37, 4))[0].text).toBe("9 × 4 = 36, 10 × 4 = 40 is too much, write 9");
    expect(divLong.steps(ask(438, 6, 1, "bracket")).filter((s) => s.text.includes("×")).map((s) => s.text)).toEqual([
      "7 × 6 = 42, 8 × 6 = 48 is too much, write 7",
      "3 × 6 = 18, 4 × 6 = 24 is too much, write 3",
    ]);
  });
});

describe("the difficulty of a long division", () => {
  const range = (change: Partial<DivLongLimits>) => divLong.difficultyRange({ ...LONG, ...change });
  it("orders every valid group by quotient length, then start width, then quotient zeros", () => {
    const groups = [[1, "two"], [2, "one"], [2, "two"], [3, "one"]] as const;
    const kinds = groups.flatMap(([n, start]) => {
      const limits = { quotientDigits: r(n, n), start };
      const noZeros = range({ ...limits, zeroInside: "never", zeroAtEnd: "never" });
      return n === 1 ? [noZeros] : [noZeros, range({ ...limits, zeroAtEnd: "only" })];
    });
    kinds.slice(1).forEach((kind, i) => expect(kind.easiest).toBeGreaterThan(kinds[i].hardest));
  });

  it("ranks a two-digit start higher for equal-length quotients across tables and remainders", () => {
    const pairs = EVERY.filter(([n, d]) => Math.floor(n / d) >= 10 && Math.floor(n / d) < 100);
    const starts = (two: boolean) => fc.constantFrom(...pairs.filter(([n, d]) => (Number(String(n)[0]) < d) === two));
    fc.assert(fc.property(starts(false), starts(true), ([a, b], [c, d]) => {
      expect(divLong.difficulty(ask(c, d))).toBeGreaterThan(divLong.difficulty(ask(a, b)));
    }), { seed: 358, examples: [[[40, 2], [639, 9]]] });
  });
});

describe("long division answer keys for a two-digit divisor", () => {
  const divisor = fc.integer({ min: 10, max: 99 });
  it("recovers the quotient and remainder from each valid key in either notation", () => {
    fc.assert(fc.property(divisor, fc.integer({ min: 1, max: 9999 }), fc.nat(98), (by, quotient, extra) => {
      const remainder = extra % by;
      const dividend = by * quotient + remainder;
      const expected = { parts: [
        { name: "quotient", kind: "whole-number", value: String(quotient) },
        { name: "remainder", kind: "whole-number", value: String(remainder) },
      ] };
      expect(divisionAnswer(dividend, by, 2)).toEqual(expected);
      for (const form of ["line", "bracket"] as const) {
        const question = ask(dividend, by, 2, form);
        expect(solveDivision(rowsOf(question), () => true)).toEqual({ question, answer: expected });
        const single = ask(dividend, by, 1, form);
        const read = solveDivision(rowsOf(single), () => true);
        if (remainder === 0) {
          const exact = { parts: [{ name: "answer", kind: "whole-number", value: String(quotient) }] };
          expect(read).toEqual({ question: single, answer: exact });
          expect(divisionAnswer(dividend, by, 1)).toEqual(exact);
        } else expect(read).toBeNull();
      }
    }), { seed: 274, numRuns: 120, examples: [[99, 1001, 0], [99, 9999, 98], [10, 10, 0], [25, 4008, 1], [50, 2000, 0]] });
  });

  it("refuses a one-part key when a remainder is needed", () => {
    expect(() => divisionAnswer(100001, 25, 1)).toThrow(RangeError);
  });

  it.each([["1000000÷20=□"], ["100000÷100=□"], ["100000÷0=□"], ["□R□", "09)100000"]])(
    "rejects malformed or oversized division rows (%s)", (...rows) => expect(solveDivision(rows, () => true)).toBeNull(),
  );
});

describe("div.two-digit-bracket", () => {
  it("passes the independent shape checks, including counts, limits, steps and the fingerprint", () => {
    const shape = SHAPES.get(divTwoDigitRegistration.id);
    if (!shape) throw new Error("two-digit division is missing from the shape registry");
    const { problems, reports } = checkShapes(shapeLibrary([shape]), [divTwoDigitRegistration], { fingerprints: readShapeFingerprints() });
    expect(problems).toEqual([]);
    expect(reports[0].failures.map(({ message }) => message)).toEqual([]);
    expect(reports[0].evidence.seeds).toBeGreaterThanOrEqual(1000);
    expect(reports[0].evidence.spaces).toBeGreaterThanOrEqual(60);
  });

  it("preserves both remainder digits and the bring-down in their places", () => {
    const shape = SHAPES.get(divTwoDigitRegistration.id);
    const solved = shape?.solveAgain(["□R□", "53)993"]);
    expect(solved?.answer.parts.map(({ value }) => value)).toEqual(["18", "39"]);
    expect(solved && shape?.steps(solved.question)[2].marks).toEqual([
      { mark: "rest", row: 2, place: 2, digit: "4" },
      { mark: "rest", row: 2, place: 1, digit: "6" },
      { mark: "bring-down", row: 2, place: 0, digit: "3" },
    ]);
  });
});
