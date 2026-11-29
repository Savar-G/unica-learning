import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { makeExample, makeItem, makePage } from "@/lib/reference-method/test-records";
import type { ArithExpr, ArithOp, Expr, ItemForm, PageItem, Scaffold } from "@/lib/reference-record";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { buildShapeMap, checkShapeMap } from "./shape-map";
import { SHAPE_PRINTS } from "./shape-prints";
import { DEMO } from "./test-level";
import type { ShapeMap } from "./types";

const arith = (op: ArithOp, ...operands: number[]): ArithExpr => ({ kind: "arith", op, operands });
const mapOf = (items: PageItem[], extra: Parameters<typeof makePage>[1] = {}): ShapeMap => buildShapeMap(DEMO, [makePage("1a", { items, ...extra })]);
const one = (expr: Expr, form: ItemForm = "horizontal") => mapOf([makeItem(1, expr, form)]).forms[0];

describe("buildShapeMap", () => {
  // Each row is one question form and what the real B2 shapes do with it.
  const ROWS: Array<[string, Expr, ItemForm, string, string | null]> = [
    ["column addition", arith("add", 23, 4), "vertical", "mapped", "add.column"],
    ["an addition fact", arith("add", 3, 4), "horizontal", "mapped", "fact.add"],
    ["repeated addition", arith("add", 3, 3, 3), "horizontal", "mapped", "add.repeated"],
    ["three different numbers added", arith("add", 3, 4, 2), "horizontal", "capability_gap", null],
    ["column subtraction", arith("sub", 134, 13), "vertical", "mapped", "sub.column"],
    ["a times fact", arith("mul", 5, 7), "horizontal", "mapped", "fact.mul"],
    ["two digits by one in columns", arith("mul", 43, 2), "vertical", "mapped", "mul.column"],
    ["four digits by one in columns", arith("mul", 2465, 5), "vertical", "mapped", "mul.column"],
    ["two digits by one on one line", arith("mul", 41, 2), "horizontal", "capability_gap", null],
    ["five digits by one in columns", arith("mul", 12345, 2), "vertical", "capability_gap", null],
    ["a multiplier of one in columns", arith("mul", 43, 1), "vertical", "capability_gap", null],
    ["a division fact", arith("div", 35, 5), "horizontal", "mapped", "div.fact"],
    ["a quotient of two digits on one line", arith("div", 96, 4), "horizontal", "mapped", "div.long"],
    ["a bracket division", arith("div", 76, 4), "bracket", "mapped", "div.long"],
    ["a dividend of four digits", arith("div", 1000, 4), "bracket", "capability_gap", null],
    ["a division by ten in a bracket", arith("div", 70, 10), "bracket", "mapped", "div.fact"],
    ["a missing factor", { kind: "missing", op: "mul", operands: [2, null], result: 6 }, "horizontal", "mapped", "missing.factor"],
    ["a missing factor with a known factor over ten", { kind: "missing", op: "mul", operands: [12, null], result: 36 }, "horizontal", "capability_gap", null],
    ["a missing number in a subtraction", { kind: "missing", op: "sub", operands: [9, null], result: 4 }, "horizontal", "missing_shape", null],
    ["a chain of six terms", { kind: "chain", terms: [24, 30, 36, null, null, null] }, "horizontal", "mapped", "count.skip"],
    ["a chain of four terms", { kind: "chain", terms: [24, 30, null, null] }, "horizontal", "capability_gap", null],
    ["a linked pair", { kind: "linked", pair: [{ kind: "missing", op: "mul", operands: [2, null], result: 6 }, arith("div", 6, 2)] }, "horizontal", "missing_shape", null],
    ["a word problem", { kind: "word", text: "Each box holds some eggs.", expr: arith("mul", 21, 8) }, "horizontal", "mapped", STORY_SHAPE_ID],
    ["a word problem over the story bounds", { kind: "word", text: "A big sum.", expr: arith("mul", 2000, 3) }, "horizontal", "capability_gap", null],
    ["a notation", { kind: "notation", latex: "\\frac{1}{2}" }, "horizontal", "missing_shape", null],
  ];

  it.each(ROWS)("classifies %s", (_name, expr, form, status, shape) => {
    const form0 = one(expr, form);
    expect({ status: form0.status, shape: form0.shape }).toEqual({ status, shape });
    expect(form0.reason.trim()).not.toBe("");
  });

  it("says which shape prints a question in another layout, and why each shape refused", () => {
    expect(one(arith("mul", 41, 2)).reason).toMatch(/^Only mul\.column prints these numbers, and it prints them in another layout; the reference prints them on one line/);
    expect(one(arith("mul", 12345, 2), "vertical").reason).toMatch(/mul\.column prints a first number of 2 to 4 digits times 2 to 9/);
    expect(one(arith("mul", 12345, 2), "vertical").tried).toEqual([{ shape: "mul.column", result: "refuses" }, { shape: "fact.mul", result: "refuses" }]);
    expect(one({ kind: "linked", pair: [{ kind: "missing", op: "mul", operands: [2, null], result: 6 }, arith("div", 6, 2)] }).reason).toMatch(/Alone, the parts are: missing\.factor and div\.fact/);
  });

  it("asks for a remainder when another division of the section leaves one", () => {
    const map = mapOf([makeItem(1, arith("div", 8, 2)), makeItem(2, arith("div", 9, 2))]);
    expect(map.forms.map((f) => [f.form, f.shape])).toEqual([
      ["arith div 1x1 horizontal remainder=no", "div.remainder"],
      ["arith div 1x1 horizontal remainder=yes", "div.remainder"],
    ]);
  });

  it("lists the scaffolds and the worked examples that no B2 face prints", () => {
    const scaffolds: Scaffold[] = [{ kind: "number_strip", applies_to: "all", values: [1, 2] }, { kind: "answer_boxes", applies_to: "all" }];
    const map = mapOf([makeItem(1, arith("add", 3, 4))], { scaffolds, examples: [makeExample(arith("add", 2, 2), "horizontal", { relation: "compare" })] });
    expect(map.pageFeatures.map((f) => [f.kind, f.what, f.pages])).toEqual([
      ["number_strip", "scaffold", ["demo:Z:1a"]],
      ["answer_boxes", "scaffold", ["demo:Z:1a"]],
      ["example_compare", "worked_example", ["demo:Z:1a"]],
    ]);
    expect(map.pageFeatures[1].reason).toMatch(/no box for each digit/);
  });

  it("maps a column product exactly when mul.column allows it: 2 to 4 digits times 2 to 9", () => {
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 99_999 }), fc.integer({ min: 1, max: 12 }), (a, b) => {
        const form0 = one(arith("mul", a, b), "vertical");
        expect(form0.shape === "mul.column").toBe(a <= 9999 && b >= 2 && b <= 9);
      }),
    );
  });

  it("maps a times fact on one line exactly when fact.mul allows it: each number up to 10", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 15 }), fc.integer({ min: 0, max: 15 }), (a, b) => {
        expect(one(arith("mul", a, b)).shape === "fact.mul").toBe(a <= 10 && b <= 10);
      }),
    );
  });

  it("maps a line division with a remainder exactly when div.remainder or div.long allow it", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1200 }), fc.integer({ min: 2, max: 11 }), (dividend, divisor) => {
        fc.pre(dividend % divisor > 0);
        const shape = one(arith("div", dividend, divisor)).shape;
        const quotient = Math.floor(dividend / divisor);
        const short = dividend <= 89 && divisor <= 9 && quotient <= 9;
        const long = dividend >= 10 && dividend <= 999 && divisor <= 9;
        expect(shape).toBe(short ? "div.remainder" : long ? "div.long" : null);
      }),
    );
  });

  it("accounts for every question in one form, whatever the page holds", () => {
    const expr = fc.oneof(
      fc.record({ kind: fc.constant("arith" as const), op: fc.constantFrom<ArithOp>("add", "sub", "mul", "div"), operands: fc.array(fc.integer({ min: 0, max: 2000 }), { minLength: 1, maxLength: 4 }) }),
      fc.record({ kind: fc.constant("chain" as const), terms: fc.array(fc.option(fc.integer({ min: 0, max: 120 }), { nil: null }), { minLength: 2, maxLength: 11 }) }),
      fc.constant(null),
    );
    const item = fc.tuple(expr, fc.constantFrom<ItemForm>("horizontal", "vertical", "bracket"));
    fc.assert(
      fc.property(fc.array(fc.array(item, { maxLength: 6 }), { minLength: 1, maxLength: 4 }), (pages) => {
        const records = pages.map((items, i) => makePage(`${i + 1}a`, { items: items.map(([e, f], n) => makeItem(n + 1, e as Expr | null, f)) }));
        const map = buildShapeMap(DEMO, records);
        const total = pages.flat().filter(([e]) => e !== null).length;
        expect(map.totalItems).toBe(total);
        expect(map.mappedItems + map.missingItems).toBe(total);
        expect(checkShapeMap(map)).toEqual([]);
      }),
    );
  });
});

describe("checkShapeMap", () => {
  const pick = (m: ShapeMap, mappedForm: boolean) => m.forms.find((f) => (f.status === "mapped") === mappedForm) ?? m.forms[0];
  const mapped = (m: ShapeMap) => pick(m, true);
  const gap = (m: ShapeMap) => pick(m, false);
  it.each([
    ["a shape that does not exist", (m: ShapeMap) => void (mapped(m).shape = "mul.magic"), /"mul.magic" is not a B2 shape/],
    ["a question in no form", (m: ShapeMap) => void (mapped(m).items -= 1), /the forms hold 1 questions, and the pages have 2/],
    ["totals that do not add up", (m: ShapeMap) => void (m.missingItems += 1), /do not add up/],
    ["a gap that names a shape", (m: ShapeMap) => void (gap(m).shape = "fact.mul"), /a form that is not mapped names no shape/],
    ["an empty reason", (m: ShapeMap) => void (gap(m).reason = ""), /the reason is empty/],
  ])("finds %s", (_name, edit, problem) => {
    const map = mapOf([makeItem(1, arith("mul", 5, 7)), makeItem(2, arith("mul", 41, 2))]);
    expect(checkShapeMap(map)).toEqual([]);
    edit(map);
    expect(checkShapeMap(map).join("\n")).toMatch(problem);
  });

  it("describes every B2 shape, and nothing else", () => {
    expect(Object.keys(SHAPE_PRINTS).sort()).toEqual([...SHAPES.keys(), STORY_SHAPE_ID].sort());
  });
});
