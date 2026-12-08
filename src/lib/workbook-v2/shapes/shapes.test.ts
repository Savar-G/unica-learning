import { readdirSync } from "node:fs";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { ANSWER_RULES, matchAnswer } from "../answer-kinds";
import { buildBook, PART_OF_BOOK } from "../build/build-book";
import { ANSWER_KINDS, FACE_KINDS, faceTokenText, REGION_ROLES, type Rect } from "../contract";
import divisionSnapshot from "../fixtures/snapshot-division.json";
import factsSnapshot from "../fixtures/snapshot-facts.json";
import placesSnapshot from "../fixtures/snapshot-place-value.json";
import inventedSnapshot from "../fixtures/snapshot-invented-topic.json";
import rawSnapshot from "../fixtures/snapshot.json";
import { canonicalJson, pick, seedFrom } from "../hash";
import { fitProblem, TEMPLATES, type PageTemplate, type TokenPlace } from "../layout/templates";
import { oversizedEquationAnswer } from "../layout/template-needs";
import { openRenderer } from "../render/typst";
import { FINGERPRINTS_DIR, readShapeFingerprints } from "../testing/shape-fingerprints";
import { checkShape, checkShapes, SAMPLE_SEED, SEEDS } from "../testing/shape-harness";
import { SHAPE_REGISTRATIONS } from "../testing/shape-registrations";
import { commonBracketStepProblem } from "../testing/polynomial-steps";
import { skipTypstTests, testAssets } from "../testing/typst";
import { SHAPES } from "./index";
import { figureBar, type FigureBarLimits } from "./figure-bar";
import { placeValue, type PlaceValueLimits } from "./place-value";

// Exhaust each registered limit space when there are fewer than 60.
const finiteLimitCounts = new Map([
  ["geometry.intersection-distance", 4],
  ["geometry.intersection-area", 50],
  ["poly.factor-completely", 15], // All nonempty subsets of four registered polynomials.
  ["eq.fraction", 28], // All nonempty ranges of seven right sides.
]);
const expansionId = "poly.expand-forms";
const rewriteId = "frac.rewrite";
const diagnosticIds = new Set([expansionId, rewriteId]);

describe("registered shapes", () => {
  const fingerprints = readShapeFingerprints();
  const { problems, reports } = checkShapes(
    new Map([...SHAPES].filter(([id]) => !diagnosticIds.has(id))),
    SHAPE_REGISTRATIONS.filter(({ id }) => !diagnosticIds.has(id)),
    { fingerprints },
  );
  const expansion = SHAPES.get(expansionId)!;
  const registration = SHAPE_REGISTRATIONS.find(({ id }) => id === expansionId)!;
  const wide = TEMPLATES.get("expressions-wide-1x10")!;
  const diagnosticReadback = { ...wide, id: "diagnostic-expansion-readback", holds: { ...wide.holds, "characters in an answer": 64 } };
  reports.push(checkShape(expansion, registration, { fingerprints, diagnosticReadback }));
  const rewrite = SHAPES.get(rewriteId)!;
  const rewriteRegistration = SHAPE_REGISTRATIONS.find(({ id }) => id === rewriteId)!;
  const blanks = TEMPLATES.get("blanks-1x10")! as PageTemplate<TokenPlace>;
  // Read two equations in one item before the production pair layout lands.
  const rewriteSide = ({ frame, places }: PageTemplate<TokenPlace>["sides"]["front"]) => {
    const base = places[0];
    const one = base.forms[1];
    const down = (rect: Rect): Rect => ({ ...rect, y: rect.y + base.slot.h });
    const two = one.map(({ text, area }) => ({
      text: text && down(text),
      area: area && { answer: down(area.answer), reach: down(area.reach) },
    }));
    return { frame, places: [{ ...base, forms: [one, [...one, ...two]],
      question: { ...base.question, h: base.question.h * 2 } }] };
  };
  const rewriteReadback = { ...blanks, id: "diagnostic-rewrite-readback",
    holds: { "places in its line": 10, "characters in a number": 5, "characters in an answer": 3 },
    sides: { front: rewriteSide(blanks.sides.front), back: rewriteSide(blanks.sides.back) } };
  reports.push(checkShape(rewrite, rewriteRegistration, { fingerprints, diagnosticReadback: rewriteReadback }));

  it("marks collected expansions exactly and keeps oversized answers out of the production slot", () => {
    const limits = { form: "cube", n: { min: 6, max: 6 } };
    const { question, answer } = expansion.worstCase(limits);
    const part = answer.parts[0];
    expect(matchAnswer("108xy²-216y³+x³-18x²y", part)?.result).toBe("right");
    expect(matchAnswer("108xy²-215y³+x³-18x²y", part)?.result).toBe("wrong");
    expect(matchAnswer("(x-6y)^3", part)?.result).not.toBe("right");
    expect(fitProblem(wide, expansion.face(question), answer)).toContain("characters in an answer");
  });
  afterAll(() => console.info(`[shape-harness] ${reports.map((r) => `${r.shape} v${r.version}: ${Math.round(r.durationMs)} ms, ${r.evidence.seeds} seeds, ${r.evidence.spaces} of ${r.evidence.limits} limits, ${r.evidence.questions} questions`).join("; ")} (fast-check seed ${SAMPLE_SEED})`));

  it("are registered, each one time", () => expect(problems).toEqual([]));

  it("have one registration file and one fingerprint file each, with the name of the shape", () => {
    const regFiles = readdirSync("src/lib/workbook-v2/testing/registrations").sort();
    const fpFiles = readdirSync(FINGERPRINTS_DIR).sort();
    expect(regFiles).toEqual([...SHAPES.keys()].map((id) => `${id.replaceAll(".", "-")}.ts`).sort());
    expect(fpFiles).toEqual([...SHAPES.keys()].map((id) => `${id}.json`).sort());
    expect(SHAPE_REGISTRATIONS.map((r) => r.id).sort()).toEqual([...SHAPES.keys()].sort());
  });

  it.each([...SHAPES.keys()])("%s passes every check on at least 1,000 seeds", (id) => {
    const report = reports.find((r) => r.shape === id);
    expect(report?.failures.map((f) => f.message)).toEqual([]);
    expect(report?.evidence.seeds).toBeGreaterThanOrEqual(1000);
    const finite = finiteLimitCounts.get(id);
    if (finite === undefined) expect(report?.evidence.spaces).toBeGreaterThanOrEqual(60);
    else expect(report?.evidence.spaces).toBe(finite);
    expect(SEEDS).toBe(1000);
  });

  // Product rule: a child writes every answer. A true or false, tick or circle question would need another face, kind or rectangle.
  it("ask for a written answer: no face, answer kind or rectangle is a choice to tick, circle or call true", () => {
    expect([FACE_KINDS, ANSWER_KINDS]).toEqual([["column", "equation", "sequence", "bracket", "fields", "figure", "story"], ["whole-number", "digit", "quantity", "fraction", "improper-fraction", "decimal", "place-name", "signed-number", "simplified-expression", "solution-pair", "solution-kind", "quadratic-solutions", "complex-number", "linear-inequality", "radical", "simplest-radical", "square-and-roots"]]);
    // A capture is writing that is never scored, such as the time of a day: no answer and no choice. A graph is a grid the child draws a line on.
    // An example and a note are printed teaching, with no place to write. A carry place is a place for a carry that is never scored.
    expect(REGION_ROLES.filter((role) => !["heading", "instruction", "footer", "qr", "scan-mark", "slot", "label", "question", "capture"].includes(role))).toEqual(["answer", "reach", "work", "graph", "example", "note", "carry"]);
    for (const { id, cases } of SHAPE_REGISTRATIONS) {
      const shape = SHAPES.get(id);
      if (!shape) throw new Error("no shape");
      for (const { limits } of cases) {
        const { question, answer } = shape.worstCase(limits);
        const face = shape.face(question);
        expect(FACE_KINDS).toContain(face.kind);
        // Every registered shape has a written answer in the form its marking rule accepts.
        expect(answer.parts.every((part) => ANSWER_KINDS.includes(part.kind) && ANSWER_RULES[part.kind].isValue(part.value) && ANSWER_RULES[part.kind].region === "box")).toBe(true);
      }
    }
  });

  it("are checked with the limits of every row of the example books", () => {
    // A row of word problems is no registered shape: its limits are the defined questions of its snapshot (shapes/story.ts).
    const rows = [...rawSnapshot.sheets, ...factsSnapshot.sheets, ...divisionSnapshot.sheets, ...placesSnapshot.sheets, ...inventedSnapshot.sheets].flatMap((s) => [...s.front.rows, ...s.back.rows]).filter((row) => row.shape !== "story");
    const registered = SHAPE_REGISTRATIONS.flatMap(({ id, cases }) => cases.map((c) => `${id} ${canonicalJson(c.limits)}`));
    for (const { shape, limits } of rows) expect(registered).toContain(`${shape} ${canonicalJson(limits)}`);
  });
});

describe.skipIf(skipTypstTests())("one book with a sheet for each shape, with the real Typst", () => {
  // Keep explicit examples for shapes that use a particular template. Their real drawing is part of this check.
  it("is built with examples of division, place values and exponential equations", async () => {
    const placeSheet = { id: "places-both", firstPage: 1, front: placesSnapshot.sheets[0].front, back: placesSnapshot.sheets[1].back };
    const commonBaseSide = (form: "power" | "root") => ({
      instruction: "Write both sides as powers of one base. Solve.", template: "expressions-wide-1x10",
      rows: [{ id: form, shape: "eq.common-base", items: 4, limits: { form, solution: "fraction", rightExponent: { min: 2, max: 5 } } }],
    });
    const commonBaseSheet = { id: "common-base", firstPage: 1, front: commonBaseSide("power"), back: commonBaseSide("root") };
    const examples = [...divisionSnapshot.sheets, placeSheet, commonBaseSheet];
    const drawn = new Set(examples.flatMap((s) => [...s.front.rows, ...s.back.rows].map((row) => row.shape)));
    const side = (name: string, shape: string, limits: unknown) => {
      const found = SHAPES.get(shape);
      if (!found) throw new Error("no shape");
      const worst = found.worstCase(limits);
      const face = found.face(worst.question);
      // Use the wide expression sample for the integral sign with its bounds and for stacked quotient and limit notation.
      const templates = shape === "limit.quotient-substitution" || shape === "limit.polynomial-substitution" ? [TEMPLATES.get("expressions-wide-1x10")!] : [...TEMPLATES.values()];
      const template = shape === "integral.linear-definite"
        ? TEMPLATES.get("expressions-wide-1x10")
        : templates.find((t) =>
          fitProblem(t, face, worst.answer) === null && oversizedEquationAnswer(t, found, limits) === null,
        );
      return { instruction: "Work it out.", template: template?.id, rows: [{ id: name, shape, limits, items: Math.min(template?.sides.front.places.length ?? 0, found.count(limits)) }] };
    };
    const sides = SHAPE_REGISTRATIONS.filter(({ id }) => !drawn.has(id)).flatMap(({ id, cases }) => {
      const examples = id === rewriteId ? [cases[0]] : [cases[0], cases[cases.length - 1]];
      return examples.map(({ limits }, i) => side(`${id.replaceAll(".", "-")}-${i}`, id, limits));
    })
      .filter(({ template, rows: [{ shape }] }, i, all) => all.findIndex((s) => s.rows[0].shape === shape) === i || all.findIndex((s) => s.template === template) === i);
    const own = sides.flatMap((front, i) => (i % 2 === 0 ? [{ id: `sheet-${i}`, front, back: sides[i + 1] ?? { ...front, rows: front.rows.map((row) => ({ ...row, id: "again" })) } }] : []));
    const sheets = [...own, ...examples].map((sheet, i) => ({ ...sheet, firstPage: 2 * i + 1 }));
    const ids = sheets.map((sheet) => sheet.id);
    const snapshot = { format: 1, id: "all-shapes", level: { id: "level", name: "1" }, topics: [{ id: "topic", code: "1-1", title: "All shapes", sheets: ids }], sheets };
    const book = { bookId: "all-shapes", childId: "child", sheets: ids.map((sheetId) => ({ sheetId, attempt: 1, qr: { front: `${sheetId}-front`, back: `${sheetId}-back` } })) };
    const result = await buildBook({ snapshot, book }, await openRenderer(testAssets()), PART_OF_BOOK);
    expect(result, result.status === "failed" ? result.problems.join("\n") : undefined).toMatchObject({ status: "built" });
    if (result.status !== "built") return;
    expect(new Set(result.items.map((item) => item.shape))).toEqual(new Set(SHAPES.keys()));
    expect(result.notices.filter((notice) => examples.some(({ id }) => notice.includes(`"${id}"`)))).toEqual([]);
  });
});

describe("decimal conversion", () => {
  it("solves and marks a mixed answer wider than the temporary fraction template", () => {
    const shape = SHAPES.get("decimal.to-fraction")!;
    const limits = { expressions: ["302.009"] };
    const item = shape.generate(limits, "thousandths");
    expect(shape.solveAgain(["302.009=□"])).toEqual(item);
    const [part] = item.answer.parts;
    expect(part.value).toBe("302 9/1000");
    expect(matchAnswer("302 18/2000", part)).toMatchObject({ result: "right", note: "reduce" });
  });
});

describe("Level 8 polynomial and systems shapes", () => {
  it("round-trips an exact system whose printed arithmetic exceeds safe-number intermediates", () => {
    const shape = SHAPES.get("sys2.two-variable")!;
    const system = "0.001(0.001(0.001(x-1)))=0; y=0";
    const limits = shape.readLimits({ systems: [system] });
    expect(limits.ok).toBe(true);
    if (!limits.ok) return;
    const item = shape.generate(limits.limits, "nested-decimals");
    expect(item.answer.parts[0].value).toBe("(1, 0)");
    expect(shape.solveAgain([`${system}:□`])).toStrictEqual(item);
  });

  it.each(["x^2x+2x^2+x", "xyx+2xy+y"])("refuses uncollected powers in %s", polynomial => {
    const shape = SHAPES.get("poly.factor-quadratic")!;
    expect(shape.readLimits({ polynomials: [polynomial] }).ok).toBe(false);
    expect(shape.solveAgain([`${polynomial}=□`])).toBeNull();
  });

  it("checks the cubic worked equality after extracting a shared bracket", () => {
    const shape = SHAPES.get("poly.factor-common-bracket")!;
    const expression = "(x+1)^2+x(x+1)^2";
    const item = shape.generate({ expressions: [expression] }, "shared-square");
    expect(item.answer.parts[0].value).toBe("(x+1)^3");
    const [equality] = shape.steps(item.question);
    expect(commonBracketStepProblem(equality.text)).toBeNull();
    expect(commonBracketStepProblem(`${expression} = (x+2)^3`)).toMatchObject({ wrong: expect.any(String) });
  });

  it("declines a quartic equality that agrees at all four cubic sample points", () => {
    const text = "(x+1)^2+x(x+1)^2 = (x+1)^3+x(x-1)(x-2)(x+1)";
    expect(commonBracketStepProblem(text)).toEqual({ unread: text });
  });
});

describe("monic trinomial factoring", () => {
  it.each([
    ["x^2+11x+24", "(x+8)(x+3)"],
    ["x^2-11x+28", "(x−4)(x−7)"],
    ["x^2-3x-28", "(x+4)(x-7)"],
  ])("reads and marks the complete factorization of %s", (polynomial, factored) => {
    const shape = SHAPES.get("poly.factor-quadratic");
    if (!shape) throw new Error("Quadratic factoring shape is missing");
    const item = shape.generate({ polynomials: [polynomial] }, "factor");
    expect(shape.solveAgain([`${polynomial}=□`])).toStrictEqual(item);
    const [answer] = item.answer.parts;
    expect(matchAnswer(factored, answer)).toMatchObject({ result: "right" });
    expect(matchAnswer(polynomial, answer)).toMatchObject({ result: "wrong" });
  });
});

describe("linear polynomial remainders", () => {
  it.each([
    { slope: 0, constant: 3, printed: "(x-1)(x-2);R(1)=3,R(2)=3=□" },
    { slope: -2, constant: 0, printed: "(x-1)(x-2);R(1)=-2,R(2)=-4=□" },
  ])("round-trips a remainder with slope $slope and constant $constant", ({ slope, constant, printed }) => {
    const shape = SHAPES.get("poly.remainder-linear")!;
    const generated = shape.generate({
      roots: { min: 1, max: 2 },
      slope: { min: slope, max: slope },
      constant: { min: constant, max: constant },
      remainderMagnitude: { min: 1, max: 20 },
    }, "remainder");
    expect(shape.solveAgain([printed])).toStrictEqual(generated);
  });
});

describe("linear equations with fractions", () => {
  it.each([
    ["x/6 + 4 = 9", "30"],
    ["(x + 5)/2 + (x - 2)/3 = 6", "5"],
    ["(x + 3)/3 = (2x - 5)/4", "13 1/2"],
    ["(1/3)x + 2 = (1/5)x + 5", "22 1/2"],
  ])("round-trips %s with solution %s", (equation, value) => {
    const shape = SHAPES.get("eq.linear-exact")!;
    const limits = shape.readLimits({ equations: [equation] });
    if (!limits.ok) throw new Error(limits.problem);
    const item = shape.generate(limits.limits, "clear-fractions");
    expect(item.answer.parts[0].value).toBe(value);
    expect(shape.solveAgain([`${equation}, x=□`])).toStrictEqual(item);
  });
});

describe("place.value", () => {
  const r = (min: number, max: number) => ({ min, max });
  const WIDE: PlaceValueLimits = { digits: r(2, 4), number: r(10, 9999), zeros: r(0, 3), zeroInOnes: "allowed", zeroInTens: "allowed", zeroInHundreds: "allowed" };
  const ALL = Array.from({ length: 9990 }, (_, i) => {
    const n = 10 + i;
    const text = String(n);
    const len = text.length;
    const zeros = (text[len - 1] === "0" ? 1 : 0) + (len > 2 && text[len - 2] === "0" ? 1 : 0) + (len > 3 && text[len - 3] === "0" ? 1 : 0);
    return { n, len, zeros, z0: text[len - 1] === "0", z1: len > 2 && text[len - 2] === "0", z2: len > 3 && text[len - 3] === "0" };
  });

  function inside(l: PlaceValueLimits): number[] {
    const word = (value: string, has: boolean) => value === "allowed" || (value === "only") === has;
    const out: number[] = [];
    for (const item of ALL) {
      if (item.len >= l.digits.min && item.len <= l.digits.max && item.n >= l.number.min && item.n <= l.number.max
        && item.zeros >= l.zeros.min && item.zeros <= l.zeros.max
        && word(l.zeroInOnes, item.z0) && word(l.zeroInTens, item.z1) && word(l.zeroInHundreds, item.z2)) out.push(item.n);
    }
    return out;
  }

  const range = (min: number, max: number) => fc.tuple(fc.integer({ min, max }), fc.integer({ min, max })).map(([a, b]) => r(Math.min(a, b), Math.max(a, b)));
  const word = fc.constantFrom("never", "allowed", "only") as fc.Arbitrary<PlaceValueLimits["zeroInOnes"]>;
  const limits: fc.Arbitrary<PlaceValueLimits> = fc.record({
    digits: fc.oneof(fc.constant(r(2, 4)), range(2, 4)), number: fc.oneof(fc.constant(r(10, 9999)), range(10, 9999)), zeros: fc.oneof(fc.constant(r(0, 3)), range(0, 3)),
    zeroInOnes: word, zeroInTens: word, zeroInHundreds: word,
  });

  it("counts each number of the limits, and the seed alone picks its place in the rising list", () => {
    let full = 0;
    fc.assert(fc.property(limits, fc.nat(), (l, n) => {
      const numbers = inside(l);
      expect(placeValue.count(l)).toBe(numbers.length);
      if (numbers.length === 0) return;
      full++;
      const seed = seedFrom("place", n);
      expect(placeValue.generate(l, seed).question).toEqual({ number: numbers[pick(seed, numbers.length)] });
    }), { numRuns: 150, seed: 237 });
    expect(full).toBeGreaterThan(40);
    expect(placeValue.count(WIDE)).toBe(9990);
  });

  it.each<[string, PlaceValueLimits, string]>([
    ["a zero in the tens of 2 digits", { ...WIDE, digits: r(2, 2), zeroInTens: "only" }, "a wider digits or zeroInTens has some"],
    ["a zero in the hundreds of 3 digits", { ...WIDE, digits: r(2, 3), zeroInHundreds: "only" }, "a wider digits or zeroInHundreds has some"],
    ["three zeros in a number of 3 digits", { ...WIDE, number: r(100, 999), zeros: r(3, 3) }, "a wider number or zeros has some"],
    ["no zero in a number that ends in one", { ...WIDE, zeros: r(0, 0), zeroInOnes: "only" }, "a wider zeros or zeroInOnes has some"],
    ["numbers of 4 digits and 2 digits", { ...WIDE, digits: r(4, 4), number: r(10, 99) }, "a wider digits or number has some"],
  ])("names the narrow limits when no number meets them: %s", (_name, l, named) => {
    expect(placeValue.readLimits(l)).toEqual({ ok: false, problem: `no question meets these limits (${named})` });
  });

  it("reads limits that some number meets", () => expect(placeValue.readLimits({ ...WIDE, zeroInHundreds: "only" })).toEqual({ ok: true, limits: { ...WIDE, zeroInHundreds: "only" } }));

  it("states the zero instruction on every fixture side that can print a zero digit", () => {
    for (const sheet of placesSnapshot.sheets) {
      for (const side of [sheet.front, sheet.back]) {
        const canZero = side.rows.some((row) => {
          const read = placeValue.readLimits(row.limits);
          return read.ok && inside(read.limits).some((n) => String(n).includes("0"));
        });
        if (canZero) expect(side.instruction).toContain("A zero is 0.");
      }
    }
  });
});

describe("figure.bar", () => {
  const r = (min: number, max: number) => ({ min, max });
  const WIDE: FigureBarLimits = { groups: r(2, 6), size: r(2, 99), product: r(4, 594) };
  /** Every question of some limits, by hand: the groups, then the size, rising. */
  const inside = (l: FigureBarLimits) => {
    const out: { groups: number; size: number }[] = [];
    for (let groups = l.groups.min; groups <= l.groups.max; groups++) for (let size = l.size.min; size <= l.size.max; size++) if (groups * size >= l.product.min && groups * size <= l.product.max) out.push({ groups, size });
    return out;
  };
  const range = (min: number, max: number) => fc.tuple(fc.integer({ min, max }), fc.integer({ min, max })).map(([a, b]) => r(Math.min(a, b), Math.max(a, b)));
  const limits: fc.Arbitrary<FigureBarLimits> = fc.record({ groups: range(2, 6), size: fc.oneof(fc.constant(r(2, 99)), range(2, 99)), product: fc.oneof(fc.constant(r(4, 594)), range(4, 594)) });

  it("counts each question of the limits, and the seed alone picks its place in the rising list", () => {
    let full = 0;
    fc.assert(fc.property(limits, fc.nat(), (l, n) => {
      const all = inside(l);
      expect(figureBar.count(l)).toBe(all.length);
      if (all.length === 0) return;
      full++;
      const seed = seedFrom("bar", n);
      expect(figureBar.generate(l, seed).question).toEqual(all[pick(seed, all.length)]);
    }), { numRuns: 150, seed: 140 });
    expect(full).toBeGreaterThan(40);
    expect(figureBar.count(WIDE)).toBe(490);
  });

  it("gives the widest question of each count of bars, and the question with most bars and the largest size as the worst case", () => {
    const l = { ...WIDE, product: r(4, 100) };
    expect(figureBar.forms?.(l).map((f) => f.question)).toEqual([{ groups: 2, size: 50 }, { groups: 3, size: 33 }, { groups: 4, size: 25 }, { groups: 5, size: 20 }, { groups: 6, size: 16 }]);
    expect(figureBar.worstCase(l).question).toEqual({ groups: 6, size: 16 });
    expect(figureBar.forms?.({ ...WIDE, groups: r(3, 4) }).map((f) => f.question)).toEqual([{ groups: 3, size: 99 }, { groups: 4, size: 99 }]);
  });

  it("prints a bar for each group with the size in it, a question mark for the total and the prompt, and adds the parts again", () => {
    const { question, answer } = figureBar.generate({ ...WIDE, groups: r(4, 4), size: r(15, 15) }, "one");
    expect(figureBar.face(question)).toEqual({ kind: "figure", figure: { kind: "bar-model", parts: ["15", "15", "15", "15"], totalLabel: "?" }, prompt: "Total =", blank: "answer" });
    expect(answer).toEqual({ parts: [{ name: "answer", kind: "whole-number", value: "60" }] });
    expect(figureBar.solveAgain(["15 | 15 | 15 | 15", "? | Total = | □"])).toEqual({ question: { groups: 4, size: 15 }, answer });
    expect(figureBar.steps(question)).toEqual(["15 + 15 + 15 + 15 = 60", "4 × 15 = 60", "60"].map((text) => ({ text, marks: [] })));
  });

  it.each<[string, string[]]>([
    ["parts that differ", ["15 | 15 | 16 | 15", "? | Total = | □"]],
    ["one bar", ["15", "? | Total = | □"]],
    ["seven bars", ["2 | 2 | 2 | 2 | 2 | 2 | 2", "? | Total = | □"]],
    ["a zero in front", ["05 | 05", "? | Total = | □"]],
    ["a part of 1", ["1 | 1 | 1", "? | Total = | □"]],
    ["a part of 100", ["100 | 100", "? | Total = | □"]],
    ["no question mark", ["15 | 15", "Total = | □"]],
    ["another label of the total", ["15 | 15", "30 | Total = | □"]],
    ["no prompt", ["15 | 15", "? | □"]],
    ["no blank", ["15 | 15", "? | Total ="]],
    ["a third row", ["15 | 15", "? | Total = | □", "15"]],
    ["parts with no separator", ["1515", "? | Total = | □"]],
    ["an empty part", ["15 |  | 15", "? | Total = | □"]],
  ])("reads no question from %s", (_name, rows) => expect(figureBar.solveAgain(rows)).toBeNull());

  it.each<[string, FigureBarLimits, string]>([
    ["bars of 99 with a small total", { ...WIDE, size: r(99, 99), product: r(4, 100) }, "a wider size or product has some"],
    ["6 bars with a total under 12", { ...WIDE, groups: r(6, 6), product: r(4, 11) }, "a wider groups or product has some"],
    ["6 bars of 2 to 3 with a total from 19", { groups: r(6, 6), size: r(2, 3), product: r(19, 594) }, "a wider size or product has some"],
  ])("names the narrow limits when no question meets them: %s", (_name, l, named) => {
    expect(figureBar.readLimits(l)).toEqual({ ok: false, problem: `no question meets these limits (${named})` });
  });

  it.each<[string, unknown, string]>([
    ["one bar", { ...WIDE, groups: r(1, 6) }, "groups must be from 2 to 6"],
    ["a size of 100", { ...WIDE, size: r(2, 100) }, "size must be from 2 to 99"],
    ["a total over 594", { ...WIDE, product: r(4, 600) }, "product must be from 4 to 594"],
    ["no product", { groups: WIDE.groups, size: WIDE.size }, "product must have min and max"],
    ["a limit it does not know", { ...WIDE, colour: "red" }, 'unknown limit "colour"'],
  ])("refuses limits with %s", (_name, raw, problem) => expect(figureBar.readLimits(raw)).toEqual({ ok: false, problem }));
});

describe("clearing denominators before collecting like terms", () => {
  it.each([
    ["12((3x+5)/3-(x-3)/4)", "9x+29"],
    ["15((2x-6)/3+(x+4)/5)", "13x-18"],
    ["2((3x+5)/3-(x-3)/4)", "3/2x+29/6"],
    ["-12((3x+5)/3-(x-3)/4)", "-9x-29"],
  ])("round-trips %s as %s", (expression, value) => {
    const shape = SHAPES.get("alg.collect-terms")!;
    const limits = shape.readLimits({ expressions: [expression] });
    if (!limits.ok) throw new Error(limits.problem);
    const item = shape.generate(limits.limits, "distribute-scalar");
    expect(item.answer.parts[0].value).toBe(value);
    expect(shape.solveAgain([`${expression}=□`])).toStrictEqual(item);
  });
});

describe("logarithm domains", () => {
  it("marks a strict boundary using either inequality order", () => {
    const shape = SHAPES.get("log.domain")!;
    const item = shape.generate({ base: { min: 5, max: 5 }, shift: { min: 6, max: 6 } }, "domain");
    const [part] = item.answer.parts;
    expect(matchAnswer("x > 6", part)).toMatchObject({ result: "right" });
    expect(matchAnswer("6 < x", part)).toMatchObject({ result: "right" });
    expect(matchAnswer("x ≥ 6", part)).toMatchObject({ result: "wrong" });
    expect(matchAnswer("x < 6", part)).toMatchObject({ result: "wrong" });
  });
});

describe("reciprocal and square-root logarithms", () => {
  it.each([
    { mode: "reciprocal-square", written: "−2", wrong: "2" },
    { mode: "square-root", written: "1/2", wrong: "2" },
  ])("marks the exponent for $mode", ({ mode, written, wrong }) => {
    const shape = SHAPES.get("log.evaluate")!;
    const item = shape.generate({ base: { min: 7, max: 7 }, mode }, "logarithm");
    expect(matchAnswer(written, item.answer.parts[0])).toMatchObject({ result: "right" });
    expect(matchAnswer(wrong, item.answer.parts[0])).toMatchObject({ result: "wrong" });
  });
});

describe("polynomial derivatives", () => {
  it("marks reordered derivatives and rejects a retained constant", () => {
    const shape = SHAPES.get("derivative.polynomial")!;
    const item = shape.generate({ polynomials: ["2x^4-3x^2+4x-7"] }, "differentiate");
    const [part] = item.answer.parts;
    expect(matchAnswer("4-6x+8x^3", part)).toMatchObject({ result: "right" });
    expect(matchAnswer("8x^3-6x+4-7", part)).toMatchObject({ result: "wrong" });
  });

  it("prints the derivative operator, so that a lone term never reads as an equation to solve", () => {
    const shape = SHAPES.get("derivative.polynomial")!;
    const printedFor = { "8": "d⁄(d x) (8)=□", x: "d⁄(d x) (x)=□", "x^4+2x^2+5x+4": "d⁄(d x) (x^4 + 2 x^2 + 5 x + 4)=□" };
    for (const [polynomial, expected] of Object.entries(printedFor)) {
      const face = shape.face(shape.generate({ polynomials: [polynomial] }, "operator").question);
      if (face.kind !== "equation") throw new Error("a derivative prints as an equation face");
      expect(face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join("")).toBe(expected);
    }
  });
});


describe("monomial and literal equation questions", () => {
  const rowsOf = (id: string, question: unknown) => {
    const face = SHAPES.get(id)!.face(question as never);
    if (face.kind !== "equation") throw new Error("these questions print as equations or expressions");
    return [face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join("")];
  };

  it("asks for x after a literal equation, as a linear equation does", () => {
    const shape = SHAPES.get("eq.literal")!;
    const rows = [["x+c=a", "x + c = a, x=□"], ["3x-c=b", "3x - c = b, x=□"], ["(x-b)/3=8", "(x - b)/3 = 8, x=□"], ["x/4=c", "x/4 = c, x=□"]] as const;
    for (const [equation, printed] of rows) {
      expect(rowsOf("eq.literal", { equation })).toEqual([printed]);
      expect(shape.solveAgain([printed])?.question).toEqual({ equation });
    }
    expect(shape.solveAgain(["x + c = a=□"])).toBeNull();
    expect(shape.solveAgain(["x + c = ax=□"])).toBeNull();
    expect(shape.solveAgain(["x + c = a, x□"])).toBeNull();
  });

  it("refuses an unbracketed negative factor after a times sign", () => {
    const shape = SHAPES.get("alg.multiply-monomials")!;
    expect(shape.readLimits({ products: ["2a×3b"] }).ok).toBe(true);
    expect(shape.readLimits({ products: ["-2a×3b"] }).ok).toBe(true);
    expect(shape.readLimits({ products: ["(2a)(-3b)"] }).ok).toBe(true);
    expect(shape.readLimits({ products: ["2a×-3b"] }).ok).toBe(false);
    expect(shape.readLimits({ products: ["2a×3b×-c"] }).ok).toBe(false);
    expect(shape.solveAgain(["2a × −3b=□"])).toBeNull();
    expect(shape.solveAgain(["2a × 3b=□"])?.answer.parts[0].value).toBe("6ab");
  });

  it("requires a fractional coefficient of a power to be in lowest terms", () => {
    const shape = SHAPES.get("alg.power-monomials")!;
    expect(shape.readLimits({ products: ["(1/2x)^2"] }).ok).toBe(true);
    expect(shape.readLimits({ products: ["(-3/5x)^2"] }).ok).toBe(true);
    expect(shape.readLimits({ products: ["(2/4x)^2"] }).ok).toBe(false);
    expect(shape.readLimits({ products: ["(-3/6x)^2"] }).ok).toBe(false);
  });
});
