import { describe, expect, it } from "vitest";
import { heldReason } from "@/lib/maya";
import { teachingPackage } from "@/lib/maya-teaching";
import { checkQuestionPackage, equivalent, QUESTION_PACKAGE_VERSION, type AnswerValue, type QuestionPackage } from "@/lib/question-package";
import { storedContent } from "@/lib/workbook-content";
import type { BookItem } from "@/lib/workbook-v2/contract";
import { fractionAdd, fractionAddCarryOrReduce } from "@/lib/workbook-v2/shapes/fraction-add";
import { fractionSubtract } from "@/lib/workbook-v2/shapes/fraction-subtract";
import { addLargestDenominatorLast } from "@/lib/workbook-v2/shapes/add-largest-denominator-last";
import { fractionAddSubReview } from "@/lib/workbook-v2/shapes/fraction-add-sub-review";
import type { Shape } from "@/lib/workbook-v2/shapes/shape";
import { upgradedFractionPackage } from "./fraction-copy";
import { copiedPackage } from "./package-copy";

const WORKBOOK = "55555555-5555-4555-8555-555555555555";
const ref = { source: "workbook" as const, workbookId: WORKBOOK, page: 30, question: 1 };

function itemOf<L>(shape: Shape<L, unknown>, raw: Record<string, unknown>, index: number): BookItem {
  const read = shape.readLimits(raw);
  if (!read.ok) throw new Error(read.problem);
  const listed = shape.space ? null : shape.list!(read.limits);
  const space = shape.space?.(read.limits);
  const question = space ? space.at(index % space.count, "fraction-copy").question : listed![index % listed!.length];
  const answer = shape.answer(question);
  return {
    id: `item-${shape.id}-${index}`, sheetId: "s", side: "front", rowId: "r", number: 1,
    shape: shape.id, shapeVersion: shape.version, question, face: shape.face(question), answer, steps: [], difficulty: 0,
  } as BookItem;
}

const count = <L>(shape: Shape<L, unknown>, raw: Record<string, unknown>) => {
  const read = shape.readLimits(raw);
  if (!read.ok) throw new Error(read.problem);
  return shape.space ? shape.space(read.limits).count : shape.count(read.limits);
};

const ADD = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 }, common: { min: 2, max: 380 }, relation: "any", regroup: "any", reduction: "any", pairs: "any" };
const SUB = { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 }, common: { min: 2, max: 380 }, relation: "any", borrow: "allowed", reduces: "allowed", equalWholes: "allowed", zero: "never" };

const indexes = (total: number, most: number) => Array.from({ length: Math.min(total, most) }, (_, i) => Math.floor((i * total) / Math.min(total, most)));

const regionAnswer = (pkg: QuestionPackage) => {
  const region = pkg.item?.regions[0];
  return region && "answer" in region ? region.answer as AnswerValue : null;
};

function smallest(item: BookItem): boolean {
  const q = item.question as { operands?: { top: number; bottom: number }[]; left?: { top: number; bottom: number }; right?: { top: number; bottom: number } };
  const [a, b] = q.operands ?? [q.left!, q.right!];
  if (a.bottom !== b.bottom || a.bottom > 9) return false;
  const top = item.shape === "frac.sub" ? a.top - b.top : a.top + b.top;
  const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));
  return top > 0 && top < a.bottom && gcd(top, a.bottom) === 1;
}

function teachable(pkg: QuestionPackage) {
  expect(checkQuestionPackage(pkg).ok).toBe(true);
  expect(heldReason(teachingPackage(pkg))).toBeNull();
  expect(equivalent(pkg.easierExample!.answer, pkg.answer!.value)).toBe(false);
  for (const w of pkg.wrongAnswers) expect(equivalent(w.value, pkg.answer!.value)).toBe(false);
}

describe("v2 fraction items Maya teaches (two proper fractions)", () => {
  const cases: [string, Shape<unknown, unknown>, Record<string, unknown>][] = [
    ["frac.add, like denominators", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "fraction", right: "fraction", relation: "equal" }],
    ["frac.add, unlike denominators", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "fraction", right: "fraction", relation: "unlike" }],
    ["frac.add-carry-or-reduce, any denominators", fractionAddCarryOrReduce as Shape<unknown, unknown>, { ...ADD, left: "fraction", right: "fraction" }],
    ["frac.sub, like denominators", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "fraction", right: "fraction", relation: "equal" }],
    ["frac.sub, unlike denominators", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "fraction", right: "fraction", relation: "unlike" }],
  ];
  it.each(cases)("%s: every sampled item copies as a checked package Maya teaches", (_, shape, raw) => {
    const total = count(shape, raw);
    expect(total).toBeGreaterThan(0);
    for (const i of indexes(total, 400)) {
      const item = itemOf(shape, raw, i);
      const pkg = copiedPackage(item, ref, 5);
      if (pkg.operation === null && smallest(item)) continue;
      expect(pkg.operation?.kind, `${pkg.text}`).toBe(shape.id === "frac.sub" ? "fraction-subtract" : "fraction-add");
      expect(pkg.skill.standard).toBe("8.5");
      teachable(pkg);
    }
  });

  const sameFace: [string, Shape<unknown, unknown>, Record<string, unknown>][] = [
    ["frac.add-sub-review", fractionAddSubReview as Shape<unknown, unknown>, { bottom: { min: 2, max: 12 }, common: { min: 2, max: 132 } }],
    ["frac.add-largest-denominator-last", addLargestDenominatorLast as Shape<unknown, unknown>, { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 } }],
  ];
  it.each(sameFace)("%s: every proper pair, and each mixed one Maya can teach, copies as checked, as on the read path", (_, shape, raw) => {
    let taught = 0;
    for (const i of indexes(count(shape, raw), 300)) {
      const item = itemOf(shape, raw, i);
      const pkg = copiedPackage(item, ref, 5);
      const m = /^(\d+)⁄(\d+) ([+−]) (\d+)⁄(\d+) = □$/.exec(pkg.text);
      if (pkg.operation === null) {
        expect(pkg.answer, pkg.text).toBeNull();
        continue;
      }
      if (m) taught++;
      expect(pkg.operation.kind, pkg.text).toBe(pkg.text.includes("+") ? "fraction-add" : "fraction-subtract");
      teachable(pkg);
      const stored = { ...pkg, item: { ...pkg.item!, scorable: false, checks: [] }, answer: null, operation: null, steps: [], wrongAnswers: [], easierExample: null } as QuestionPackage;
      expect(upgradedFractionPackage(stored)).toEqual(pkg);
    }
    expect(taught).toBeGreaterThan(0);
  });

  it("keeps the printed answer: 5/9 + 1/9 is 2/3, in lowest terms as the book prints it", () => {
    const raw = { ...ADD, left: "fraction", right: "fraction", relation: "equal", pairs: [[9, 9]] };
    const total = count(fractionAdd as Shape<unknown, unknown>, raw);
    const items = indexes(total, total).map((i) => itemOf(fractionAdd as Shape<unknown, unknown>, raw, i));
    const item = items.find((it) => JSON.stringify(it.question) === JSON.stringify({ operands: [{ top: 5, bottom: 9, whole: 0 }, { top: 1, bottom: 9, whole: 0 }] }))!;
    const pkg = copiedPackage(item, ref, 5);
    expect(pkg.answer?.value).toEqual({ type: "fraction", numerator: 2, denominator: 3 });
    expect(regionAnswer(pkg)).toEqual({ type: "fraction", numerator: 2, denominator: 3 });
  });
});

describe("v2 sums and differences with a mixed or whole number", () => {
  const cases: [string, Shape<unknown, unknown>, Record<string, unknown>, number][] = [
    ["a mixed number plus a fraction", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "mixed", right: "fraction" }, 0.9],
    ["a fraction plus a mixed number", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "fraction", right: "mixed" }, 0.9],
    ["two mixed numbers", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "mixed", right: "mixed" }, 0.9],
    ["a whole number plus a mixed number", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "whole", right: "mixed" }, 0.8],
    ["a mixed number minus a fraction", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "mixed", right: "fraction" }, 0.9],
    ["a whole number minus a fraction", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "whole", right: "fraction" }, 0.9],
    ["two mixed numbers, subtracted", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "mixed", right: "mixed" }, 0.8],
  ];
  it.each(cases)("%s: copies as a checked package Maya teaches, or stays held with nothing to give away", (_, shape, raw, share) => {
    let taught = 0, total = 0;
    for (const i of indexes(count(shape, raw), 120)) {
      const pkg = copiedPackage(itemOf(shape, raw, i), ref, 5);
      total++;
      if (pkg.operation === null) {
        expect(checkQuestionPackage(pkg).status).toBe("not-checked");
        expect(pkg.answer).toBeNull();
        expect(pkg.easierExample).toBeNull();
        expect(heldReason(pkg)).not.toBeNull();
        continue;
      }
      taught++;
      expect(pkg.operation.kind, pkg.text).toBe(shape.id === "frac.sub" ? "fraction-subtract" : "fraction-add");
      teachable(pkg);
      const stored = { ...pkg, item: { ...pkg.item!, scorable: false, checks: [] }, answer: null, operation: null, steps: [], wrongAnswers: [], easierExample: null } as QuestionPackage;
      expect(upgradedFractionPackage(stored)).toEqual(pkg);
    }
    expect(taught / total).toBeGreaterThanOrEqual(share);
  });

  it("still holds a whole number plus a fraction: there is no step to teach", () => {
    const raw = { ...ADD, left: "whole", right: "fraction" };
    for (const i of indexes(count(fractionAdd as Shape<unknown, unknown>, raw), 40)) {
      const pkg = copiedPackage(itemOf(fractionAdd as Shape<unknown, unknown>, raw, i), ref, 5);
      expect(pkg.operation).toBeNull();
      expect(heldReason(pkg)).not.toBeNull();
    }
  });
});

describe("books published before the mapping (read-time upgrade, no write)", () => {
  const notChecked = (text: string, answer: AnswerValue, id = "v2:old-item"): QuestionPackage => ({
    id, ref, templateId: null, textSource: "code", text,
    item: { format: "write-number", scorable: false, parentChecked: false, regions: [{ id: "answer", kind: "box", label: null, answer }], checks: [], error: null },
    answer: null, operation: null, steps: [], skill: { standard: "3.5", skills: [] }, level: 5, difficulty: 2, wrongAnswers: [], easierExample: null,
  });
  const frac = (numerator: number, denominator: number): AnswerValue => ({ type: "fraction", numerator, denominator });
  const read = (pkg: QuestionPackage) => storedContent({ number: 1, box: { x: 0, y: 0, width: 1, height: 1 }, schemaVersion: QUESTION_PACKAGE_VERSION, package: pkg }, ref);

  it.each([
    ["4⁄11 + 1⁄11 = □", frac(5, 11), "fraction-add"],
    ["5⁄9 + 1⁄9 = □", frac(2, 3), "fraction-add"],
    ["5⁄14 + 1⁄2 = □", frac(6, 7), "fraction-add"],
    ["17⁄20 + 3⁄10 = □", { type: "mixed", whole: 1, numerator: 3, denominator: 20 } as AnswerValue, "fraction-add"],
    ["1/2 + 1/2 = □", { type: "number", value: 1 } as AnswerValue, "fraction-add"],
    ["7⁄8 − 1⁄4 = □", frac(5, 8), "fraction-subtract"],
    ["7 12⁄17 + 9 14⁄17 = □", { type: "mixed", whole: 17, numerator: 9, denominator: 17 } as AnswerValue, "fraction-add"],
    ["2 7⁄17 + 2 10⁄17 = □", { type: "number", value: 5 } as AnswerValue, "fraction-add"],
    ["4 6⁄13 + 5⁄13 = □", { type: "mixed", whole: 4, numerator: 11, denominator: 13 } as AnswerValue, "fraction-add"],
    ["3 + 4 5⁄12 = □", { type: "mixed", whole: 7, numerator: 5, denominator: 12 } as AnswerValue, "fraction-add"],
    ["6 − 3⁄11 = □", { type: "mixed", whole: 5, numerator: 8, denominator: 11 } as AnswerValue, "fraction-subtract"],
    ["5 3⁄14 − 2 9⁄14 = □", { type: "mixed", whole: 2, numerator: 4, denominator: 7 } as AnswerValue, "fraction-subtract"],
  ])("%s is read as a checked %s package Maya teaches", (text, answer, kind) => {
    const found = read(notChecked(text, answer));
    expect(found.status).toBe("found");
    if (found.status !== "found") return;
    expect(found.package.operation?.kind).toBe(kind);
    expect(found.package.text).toBe(text);
    expect(regionAnswer(found.package)).toEqual(answer);
    teachable(found.package);
  });

  it("teaches the easiest like-denominator sums with a smaller example, and holds 1/3 + 1/3, which has none", () => {
    const easiest = upgradedFractionPackage(notChecked("1⁄7 + 1⁄7 = □", frac(2, 7)));
    expect(easiest?.easierExample?.operation).toEqual({ kind: "fraction-add", operands: [frac(1, 3), frac(1, 3)] });
    if (easiest) teachable(easiest);
    expect(upgradedFractionPackage(notChecked("1⁄3 + 1⁄3 = □", frac(2, 3)))).toBeNull();
  });

  it("gives every like-denominator sum and difference up to twentieths an example that is smaller and never has its answer", () => {
    let upgraded = 0;
    for (let d = 3; d <= 20; d++) for (let a = 1; a < d; a++) for (let b = 1; b < d; b++) for (const op of ["+", "−"] as const) {
      const top = op === "+" ? a + b : a - b;
      if (top <= 0) continue;
      const g = (x: number, y: number): number => (y === 0 ? x : g(y, x % y));
      const whole = top % d === 0;
      const answer: AnswerValue = whole ? { type: "number", value: top / d } : top > d
        ? { type: "mixed", whole: Math.floor(top / d), numerator: (top % d) / g(top % d, d), denominator: d / g(top % d, d) }
        : frac(top / g(top, d), d / g(top, d));
      const pkg = upgradedFractionPackage(notChecked(`${a}⁄${d} ${op} ${b}⁄${d} = □`, answer));
      if (!pkg) continue;
      upgraded++;
      expect(checkQuestionPackage(pkg).ok).toBe(true);
      expect(equivalent(pkg.easierExample!.answer, answer)).toBe(false);
      const nums = (o: unknown) => ((o as { operands: { numerator: number; denominator: number }[] }).operands).flatMap((f) => [f.numerator, f.denominator]).sort((x, y) => x - y);
      const ex = nums(pkg.easierExample!.operation);
      const target = nums(pkg.operation);
      expect(ex.every((x, i) => x <= target[i]) && ex.some((x, i) => x < target[i])).toBe(true);
    }
    expect(upgraded).toBeGreaterThan(1000);
  });

  it.each([
    ["a stored answer that is not the result", "4⁄11 + 1⁄11 = □", frac(6, 11)],
    ["a stored mixed answer that is not the sum", "7 12⁄17 + 9 14⁄17 = □", { type: "mixed", whole: 16, numerator: 9, denominator: 17 } as AnswerValue],
    ["a whole number plus a fraction, with no step to teach", "13 + 2⁄5 = □", { type: "mixed", whole: 13, numerator: 2, denominator: 5 } as AnswerValue],
    ["a difference below zero", "2⁄5 − 1 1⁄5 = □", frac(1, 5)],
    ["two whole numbers", "3 + 4 = □", { type: "number", value: 7 } as AnswerValue],
    ["an improper operand", "5⁄4 + 1⁄4 = □", { type: "mixed", whole: 1, numerator: 1, denominator: 2 } as AnswerValue],
    ["a product", "2⁄3 × 3⁄4 = □", frac(1, 2)],
    ["a quotient", "1⁄2 ÷ 1⁄4 = □", { type: "number", value: 2 } as AnswerValue],
    ["an equivalent fraction", "1/2 = □ / 6", { type: "number", value: 3 } as AnswerValue],
    ["a lowest common multiple with another number stored", "LCM(4,8) = □", { type: "number", value: 16 } as AnswerValue],
    ["a four-operation expression", "1⁄2 + 1⁄4 × 2⁄3 = □", frac(2, 3)],
  ])("%s stays as stored (not-checked)", (_, text, answer) => {
    const pkg = notChecked(text, answer);
    expect(upgradedFractionPackage(pkg)).toBeNull();
    const found = read(pkg);
    expect(found.status).toBe("found");
    if (found.status === "found") {
      expect(found.package).toEqual(pkg);
      expect(heldReason(found.package)).not.toBeNull();
    }
  });

  it("never upgrades a v1 package or one that names another question", () => {
    expect(upgradedFractionPackage(notChecked("4⁄11 + 1⁄11 = □", frac(5, 11), "v1-item"))).toBeNull();
    const other = { ...notChecked("4⁄11 + 1⁄11 = □", frac(5, 11)), ref: { ...ref, question: 2 } };
    expect(read(other).status).toBe("unavailable");
  });
});
