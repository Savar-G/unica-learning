import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { QuestionAnswer } from "@/lib/workbook-v2-bank/ladder-reader";
import { markAnswerV2 } from "./marking";

const BIG = BigInt(10) ** BigInt(12);
const key = (form: QuestionAnswer["form"], boxes: string[], lowestTerms = false): QuestionAnswer => ({ levelId: "l", topicId: "3-1", form, boxes, lowestTerms });

describe("markAnswerV2: number", () => {
  it.each([
    ["5", "5", true, "5"],
    ["05", "5", true, "5"],
    [" 5 ", "5", true, "5"],
    ["+5", "5", true, "5"],
    ["2.50", "2.5", true, "2.5"],
    [".5", "0.5", true, "0.5"],
    ["5.", "5", true, "5"],
    ["-0", "0", true, "0"],
    ["-0.0", "0", true, "0"],
    ["-3.10", "-3.1", true, "-3.1"],
    ["0.1", "0.10000000000000001", false, "0.1"],
    ["6", "5", false, "6"],
    ["-5", "5", false, "-5"],
    ["123456789012345678901234567890", "123456789012345678901234567890", true, "123456789012345678901234567890"],
  ])("%j against %j is right=%s", (given, expected, right, normalized) => {
    expect(markAnswerV2([given], key("number", [expected]))).toEqual({ ok: true, right, normalized: [normalized] });
  });

  it.each([[""], ["   "], ["abc"], ["1,000"], ["1e3"], ["+"], ["."], ["--1"], ["1.2.3"], ["½"]])("refuses %j", (given) => {
    expect(markAnswerV2([given], key("number", ["5"])).ok).toBe(false);
  });

  it("refuses the wrong count of boxes", () => {
    expect(markAnswerV2([], key("number", ["5"])).ok).toBe(false);
    expect(markAnswerV2(["5", "5"], key("number", ["5"])).ok).toBe(false);
  });

  it("is right exactly when the decimals are equal, whatever leading or trailing zeros (property)", () => {
    fc.assert(fc.property(fc.bigInt({ min: -BIG, max: BIG }), fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 3 }), (digits, scale, lead, trail) => {
      const negative = digits < BigInt(0);
      const raw = (negative ? -digits : digits).toString().padStart(scale + 1, "0");
      const plain = scale > 0 ? `${raw.slice(0, -scale)}.${raw.slice(-scale)}` : raw;
      const padded = `${"0".repeat(lead)}${plain}${scale > 0 ? "0".repeat(trail) : ""}`;
      const sign = negative ? "-" : "";
      expect(markAnswerV2([`${sign}${padded}`], key("number", [`${sign}${plain}`]))).toMatchObject({ ok: true, right: true });
      expect(markAnswerV2([`${sign}${padded}`], key("number", [`${(digits + BigInt(1)).toString()}`])).ok).toBe(true);
    }));
  });
});

describe("markAnswerV2: fraction", () => {
  it.each([
    [["3", "4"], ["3", "4"], false, true],
    [["6", "8"], ["3", "4"], false, true],
    [["6", "8"], ["3", "4"], true, false],
    [["3", "4"], ["3", "4"], true, true],
    [["-3", "-4"], ["3", "4"], false, true],
    [["-3", "-4"], ["3", "4"], true, false],
    [["0", "1"], ["0", "5"], true, true],
    [["0", "5"], ["0", "1"], true, false],
    [[" 07 ", "2"], ["7", "2"], false, true],
    [["4", "3"], ["3", "4"], false, false],
  ])("%j against %j (lowest terms %s) is right=%s", (given, expected, lowestTerms, right) => {
    expect(markAnswerV2(given, key("fraction", expected, lowestTerms))).toMatchObject({ ok: true, right });
  });

  it.each([[["3", "0"]], [["3"]], [["3", "4", "5"]], [["3.5", "4"]], [["", "4"]], [["a", "b"]]])("refuses %j", (given) => {
    expect(markAnswerV2(given, key("fraction", ["3", "4"])).ok).toBe(false);
  });

  // Independent trial division, including zero. Do not share the production Euclidean algorithm.
  function simplest(n: number, d: number) {
    if (d <= 0) return false;
    for (let factor = 2; factor <= d; factor++) if (n % factor === 0 && d % factor === 0) return false;
    return true;
  }

  it("distinguishes equivalent values, incorrect forms, near misses and invalid denominators on every draw", () => {
    const reduced = fc.tuple(fc.integer({ min: -60, max: 60 }), fc.integer({ min: 1, max: 60 }))
      .filter(([n, d]) => simplest(n, d));
    fc.assert(fc.property(reduced, fc.integer({ min: 2, max: 10 }), ([n, d], k) => {
      for (const lowest of [false, true]) {
        const expected = key("fraction", [String(n), String(d)], lowest);
        for (const [top, bottom] of [[n, d], [n * k, d * k], [-n, -d], [-n * k, -d * k], [n * k + 1, d * k]]) {
          const valueRight = top * d === bottom * n;
          const formRight = simplest(top, bottom);
          const normalized = [String(top), String(bottom)];
          expect(markAnswerV2(normalized.map(s => " " + s + " "), expected)).toEqual({
            ok: true, valueRight, formRight, right: valueRight && (!lowest || formRight), normalized,
          });
        }
        expect(markAnswerV2([String(n), "0"], expected).ok).toBe(false);
      }
    }), { seed: 311, examples: [[[0, 1], 5], [[-3, 4], 2], [[1, 3], 3]] });
  });

  it("is right exactly when the cross products are equal, and in lowest terms only for gcd 1 over a positive bottom (property)", () => {
    fc.assert(fc.property(fc.integer({ min: -500, max: 500 }), fc.integer({ min: -500, max: 500 }).filter((d) => d !== 0), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 1, max: 200 }), (n, d, kn, kd) => {
      const equal = BigInt(n) * BigInt(kd) === BigInt(kn) * BigInt(d);
      expect(markAnswerV2([`${n}`, `${d}`], key("fraction", [`${kn}`, `${kd}`]))).toMatchObject({ ok: true, right: equal });
      const lowest = simplest(n, d);
      expect(markAnswerV2([`${n}`, `${d}`], key("fraction", [`${kn}`, `${kd}`], true))).toMatchObject({ ok: true, right: equal && lowest });
    }));
  });
});

describe("markAnswerV2: quotient and remainder", () => {
  it.each([
    [["7", "2"], ["7", "2"], true],
    [["07", "02"], ["7", "2"], true],
    [["7", "3"], ["7", "2"], false],
    [["6", "2"], ["7", "2"], false],
    [["7", "0"], ["7", "0"], true],
    [["7", ""], ["7", "0"], true],
    [["6", ""], ["7", "0"], false],
    [["7", ""], ["7", "2"], false],
  ])("%j against %j is right=%s", (given, expected, right) => {
    expect(markAnswerV2(given, key("quotient_remainder", expected))).toMatchObject({ ok: true, right });
  });

  it.each([[["7", "-1"]], [["7"]], [["7", "2.0"]], [["x", "2"]], [["", ""]], [["", "2"]]])("refuses %j", (given) => {
    expect(markAnswerV2(given, key("quotient_remainder", ["7", "2"])).ok).toBe(false);
  });

  it("is right only when both boxes are the same whole numbers (property)", () => {
    fc.assert(fc.property(fc.nat(10_000), fc.nat(100), fc.nat(10_000), fc.nat(100), (q, r, kq, kr) => {
      expect(markAnswerV2([`${q}`, `${r}`], key("quotient_remainder", [`${kq}`, `${kr}`]))).toMatchObject({ ok: true, right: q === kq && r === kr });
    }));
  });
});

describe("markAnswerV2: mixed number", () => {
  const boxes = ["2", "1", "4"];
  it.each([
    [["02", "01", "04"], true, true, true, ["2", "1", "4"]],
    [["2", "2", "8"], true, true, false, ["2", "2", "8"]],
    [["2", "2", "8"], false, true, false, ["2", "2", "8"]],
    [["3", "1", "4"], false, false, true, ["3", "1", "4"]],
    [["2", "3", "8"], true, false, true, ["2", "3", "8"]],
  ])("tracks value and form for %j with lowest terms %s", (answer, lowestTerms, valueRight, formRight, normalized) => {
    expect(markAnswerV2(answer, key("mixed_number", boxes, lowestTerms))).toEqual({
      ok: true, right: valueRight && (!lowestTerms || formRight), valueRight, formRight, normalized,
    });
  });

  it.each([["2", "1"], ["2", "1", "0"], ["2", "0", "4"], ["2", "4", "4"], ["2", "5", "4"], ["-2", "1", "4"], ["2", "1.0", "4"]].map((answer) => [answer]))("refuses invalid boxes %j", (answer) => {
    expect(markAnswerV2(answer, key("mixed_number", boxes)).ok).toBe(false);
  });
});

describe("markAnswerV2: systems of equations", () => {
  it("compares both coordinates exactly and in order", () => {
    const answer = key("solution_pair", ["-2", "1/2"]);
    expect(markAnswerV2(["-02", "0.5"], answer)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2(["1/2", "-2"], answer)).toMatchObject({ ok: true, right: false });
    expect(markAnswerV2(["-2", "1/0"], answer).ok).toBe(false);
  });

  it("normalizes signed bottoms and leading zeros, and refuses a zero bottom", () => {
    const answer = key("solution_pair", ["-1/3", "1"]);
    expect(markAnswerV2(["1/-3", "01/01"], answer)).toMatchObject({ ok: true, right: true, normalized: ["-1/3", "1"] });
    expect(markAnswerV2(["-1/-3", "003"], answer)).toMatchObject({ ok: true, right: false, normalized: ["1/3", "3"] });
    expect(markAnswerV2(["1/-0", "1"], answer).ok).toBe(false);
  });

  it("requires and marks all three coordinates", () => {
    const answer = key("solution_triple", ["1", "2", "3"]);
    expect(markAnswerV2(["1", "2", "3"], answer)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2(["1", "2", "4"], answer)).toMatchObject({ ok: true, right: false });
    expect(markAnswerV2(["1", "2"], answer).ok).toBe(false);
  });
});

describe("markAnswerV2: algebraic expressions", () => {
  it("checks that an equivalent polynomial is collected", () => {
    const answer = key("collected_polynomial", ["3x^2+2x"]);
    expect(markAnswerV2(["2x+3x^2"], answer)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2(["x^2+2x^2+2x"], answer)).toMatchObject({ ok: true, right: false });
  });

  it("credits a collected answer with decimal coefficients", () => {
    const answer = key("collected_polynomial", ["1/2x+1"]);
    expect(markAnswerV2(["0.5x+1"], answer)).toMatchObject({ ok: true, right: true, normalized: ["0.5x+1"] });
    expect(markAnswerV2(["0.25x+0.25x+1"], answer)).toMatchObject({ ok: true, right: false });
    expect(markAnswerV2(["1.2.3x+1"], answer)).toMatchObject({ ok: true, right: false });
  });

  it("refuses an expression with an unpaired surrogate", () => {
    expect(markAnswerV2(["0.5x+1\uD800"], key("collected_polynomial", ["1/2x+1"]))).toMatchObject({ ok: false });
    expect(markAnswerV2(["2(x+1)\uDC00"], key("complete_factorization", ["2(x+1)"]))).toMatchObject({ ok: false });
  });

  it("marks an unreduced factor wrong and keeps equivalent factor orders right", () => {
    const answer = key("complete_factorization", ["2(x+1)"]);
    expect(markAnswerV2(["2(x+2/2)"], answer)).toMatchObject({ ok: true, right: false });
    expect(markAnswerV2(["2(1+x)"], answer)).toMatchObject({ ok: true, right: true });
  });

  it("accepts reordered factors and requires a factorization", () => {
    const answer = key("complete_factorization", ["(x+2)(x+3)"]);
    expect(markAnswerV2(["(x+3)(x+2)"], answer)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2(["x^2+5x+6"], answer)).toMatchObject({ ok: true, right: false });
  });

  it("refuses reducible bracket keys and accepts primitive factors", () => {
    const bad = key("complete_factorization", ["2(x^2-1)"]);
    expect(markAnswerV2(["2(x-1)(x+1)"], bad)).toMatchObject({ ok: false });
    const complete = key("complete_factorization", ["2(x-1)(x+1)"]);
    expect(markAnswerV2(["2(x-1)(x+1)"], complete)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2(["2(x^2-1)"], complete)).toMatchObject({ ok: true, right: false });
    const irreducible = key("complete_factorization", ["2(x^2+1)"]);
    expect(markAnswerV2(["2(x^2+1)"], irreducible)).toMatchObject({ ok: true, right: true });
    const linear = key("complete_factorization", ["2(x+1)"]);
    expect(markAnswerV2(["2(x+1)"], linear)).toMatchObject({ ok: true, right: true });
  });
});
