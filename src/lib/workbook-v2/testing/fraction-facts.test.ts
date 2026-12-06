import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { sheetItems } from "../build/items";
import rawSnapshot from "../fixtures/snapshot.json";
import { fractionAdd } from "../shapes/fraction-add";
import { gcd, lcm } from "../shapes/fraction";
import { valueOf } from "../shapes/fraction-read";
import { evaluate, fractionLinesProblem, fractionStepProblem, lowest, said, simplest } from "./fraction-facts";

const answer = (value: string) => ({ parts: [{ name: "answer", kind: "fraction" as const, value }] });

describe("fraction steps", () => {
  it("evaluates mixed numbers, fractions, decimals and brackets in the order of operations", () => {
    for (const [text, value] of [["1 1/2 + 3/4", "2 1/4"], ["1/2 + 1/3 × 3/4", "3/4"], ["(1/2 + 1/3) × 3/4", "5/8"], ["2 - 1/4 ÷ 1/2", "1 1/2"],
      ["0.25 + 3/4", "1"], ["3⁄4 − 1⁄4", "1/2"], ["12 ÷ 4", "3"]] as const) expect([text, simplest(evaluate(text)!)]).toEqual([text, value]);
    for (const text of ["", "1 +", "(1/2", "1/0", "1/2 ÷ 0", "01/2", "1  1/2", "1/2 x 3", "1/2)"]) expect([text, evaluate(text)]).toEqual([text, null]);
  });

  it("requires each root to be substituted into the printed quadratic", () => {
    const key = { parts: [{ name: "answer", kind: "quadratic-solutions" as const, value: "1, 2" }] };
    const rows = ["x^2-3x+2=0, x=□"];
    const work = ["(1) × (1) - (3) × (1) + (2) = 0", "(2) × (2) - (3) × (2) + (2) = 0", "1, 2"].map(said);
    expect(fractionLinesProblem(work, key, rows)).toBeNull();
    expect(fractionLinesProblem([said("(1) × (1) - 1 = 0"), ...work.slice(1)], key, rows)).toBeTruthy();
  });

  it("accepts a true chain and names a false or unreadable one", () => {
    expect(fractionStepProblem("11/4 = 8/4 + 3/4 = 2 3/4")).toBeNull();
    expect(fractionStepProblem("24 ÷ 12 = 2")).toBeNull();
    expect(fractionStepProblem("11/4 = 2 1/4")).toEqual({ wrong: "11/4 = 2 1/4" });
    expect(fractionStepProblem("11/4")).toEqual({ unread: "11/4" });
    expect(fractionStepProblem("11/4 = two")).toEqual({ unread: "two" });
  });

  it("wants steps that draw nothing and a step that ends in each part", () => {
    expect(fractionLinesProblem(["10/4 = 5/2", "5/2 = 2 1/2", "2 1/2"].map(said), answer("2 1/2"))).toBeNull();
    expect(fractionLinesProblem(["10/4 = 5/2", "5/2"].map(said), answer("2 1/2"))).toBe('no step ends in "2 1/2", the value of the part "answer"');
    expect(fractionLinesProblem([{ text: "1/2 = 2/4", marks: [{ mark: "write", place: 0, digit: "1" }] }, said("1/2")], answer("1/2"))).toBe('the step "1/2 = 2/4" draws something');
  });

  it("gives the value of the second computation of the shapes, which shares no code with it", () => {
    const number = fc.oneof(
      fc.tuple(fc.integer({ min: 0, max: 40 }), fc.integer({ min: 1, max: 30 })).map(([t, b]) => `${t}/${b}`),
      fc.tuple(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 0, max: 20 }), fc.integer({ min: 1, max: 20 })).map(([w, t, b]) => `${w} ${t}/${b}`),
      fc.integer({ min: 0, max: 99 }).map(String),
    );
    const expression = fc.letrec<{ e: string }>((tie) => ({
      e: fc.oneof({ depthSize: "small", withCrossShrink: true }, number, fc.tuple(tie("e"), fc.constantFrom("+", "-", "×", "÷"), tie("e")).map(([a, s, b]) => `${a} ${s} ${b}`), tie("e").map((e) => `(${e})`)),
    })).e;
    fc.assert(fc.property(expression, (text) => {
      const [mine, theirs] = [evaluate(text), valueOf(text)];
      expect(mine === null).toBe(theirs === null);
      if (mine && theirs) {
        const [top, bottom] = lowest(mine);
        expect(bottom < BigInt(0) ? [-top, -bottom] : [top, bottom]).toEqual([theirs.top, theirs.bottom]);
      }
    }), { seed: 274, numRuns: 300 });
  });
});

it("can author separate divisor-pair and reducing common-denominator practice", () => {
  const limits = {
    bottom: { min: 4, max: 18 }, whole: { min: 1, max: 4 }, common: { min: 4, max: 72 },
    left: "fraction", right: "fraction", regroup: "any",
  };
  const divisorPairs = fractionAdd.readLimits({ ...limits, relation: "multiple", reduction: "any", pairs: [[4, 16], [5, 15]] });
  const reducingPairs = fractionAdd.readLimits({ ...limits, relation: "unlike", reduction: "required", pairs: [[6, 14], [9, 15]] });
  const coprimePairs = fractionAdd.readLimits({ ...limits, relation: "coprime", reduction: "required", pairs: [[5, 7], [7, 9]] });
  if (!divisorPairs.ok || !reducingPairs.ok) throw new Error("Expected two nonempty practice pools");
  expect(coprimePairs).toMatchObject({ ok: false });
  for (const seed of Array.from({ length: 32 }, (_, index) => "practice-" + index)) {
    const { operands: [first, second] } = fractionAdd.generate(divisorPairs.limits, seed).question;
    expect(Math.max(first.bottom, second.bottom) % Math.min(first.bottom, second.bottom)).toBe(0);
    const { operands: [left, right] } = fractionAdd.generate(reducingPairs.limits, seed).question;
    const bottom = lcm(left.bottom, right.bottom);
    const top = left.top * (bottom / left.bottom) + right.top * (bottom / right.bottom);
    expect(gcd(top, bottom)).toBeGreaterThan(1);
  }
});

describe("a topic review of sums over the lowest common multiple", () => {
  const range = (min: number, max: number) => ({ min, max });
  const sum = (id: string, relation: string, common: { min: number; max: number }, shape = "frac.add") => ({
    id, shape, items: 1,
    limits: {
      bottom: range(2, 20), whole: range(1, 12), common, left: "fraction", right: "fraction", relation, pairs: "any",
      regroup: shape === "frac.add" ? "below" : "above", reduction: shape === "frac.add" ? "none" : "any",
    },
  });
  const rows = (side: string) => [
    sum(side + "-divides", "multiple", range(6, 40)), sum(side + "-coprime", "coprime", range(6, 60)),
    sum(side + "-shared", "shared", range(12, 90)), sum(side + "-last", "unlike", range(92, 380), "frac.add-carry-or-reduce"),
  ];
  const recap = { ...sum("recap", "unlike", range(6, 20)), items: 2 };
  const sheetWith = (back: object[]) => {
    const snapshot = structuredClone(rawSnapshot);
    Object.assign(snapshot.sheets[0], {
      front: { instruction: "Calculate. Write your answer.", template: "expressions-wide-1x10", rows: rows("front") },
      back: { instruction: "Calculate. Write your answer.", template: "expressions-wide-1x10", rows: back },
    });
    return validateSnapshot(snapshot);
  };

  it("keeps each denominator relationship below one whole and ends each side on sums that pass one whole, at 32 seeds", () => {
    const checked = sheetWith([recap, ...rows("back")]);
    if (!checked.ok) throw new Error(checked.problems.join("\n"));
    const sheet = checked.snapshot.sheets.get("column-multiplication-1")!;
    for (let seed = 0; seed < 32; seed++) {
      const items = sheetItems(sheet, "lcm-review-" + seed, 1);
      const front = items.slice(0, 4), back = items.slice(4);
      expect(front.map((item) => String(item.rowId)).sort()).toEqual(["front-coprime", "front-divides", "front-last", "front-shared"]);
      expect(back.map((item) => String(item.rowId)).sort()).toEqual(["back-coprime", "back-divides", "back-last", "back-shared", "recap", "recap"]);
      expect([front, back].map((side) => String(side[side.length - 1].rowId))).toEqual(["front-last", "back-last"]);
      for (const item of items) {
        const [left, right] = (item.question as { operands: { top: number; bottom: number }[] }).operands;
        const bottom = lcm(left.bottom, right.bottom);
        const top = left.top * (bottom / left.bottom) + right.top * (bottom / right.bottom);
        const id = String(item.rowId);
        expect(top > bottom).toBe(id.endsWith("last"));
        if (id.endsWith("divides")) expect(bottom).toBe(Math.max(left.bottom, right.bottom));
        if (id.endsWith("coprime")) expect(gcd(left.bottom, right.bottom)).toBe(1);
        if (id.endsWith("shared")) expect(gcd(left.bottom, right.bottom) > 1 && bottom > Math.max(left.bottom, right.bottom)).toBe(true);
      }
    }
  });

  it("refuses a recap that is harder than the first practice row above it", () => {
    const harder = { ...recap, limits: { ...recap.limits, common: range(6, 60) } };
    const checked = sheetWith([harder, ...rows("back")]);
    expect(checked.ok ? [] : checked.problems).toEqual([expect.stringContaining('row "back-divides": this row is easier than the row above it')]);
  });
});
