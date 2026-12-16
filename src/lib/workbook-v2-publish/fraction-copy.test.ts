// v2 fraction sums and differences as checked packages Maya can teach (fraction-copy.ts), at publish and on read.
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
  // A small shape lists its questions rather than indexing a space.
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

/** Every index of a space, or an even sample of `most` of them. */
const indexes = (total: number, most: number) => Array.from({ length: Math.min(total, most) }, (_, i) => Math.floor((i * total) / Math.min(total, most)));

/** The answer a package's one region holds (what the parent key and the stored copy both show). */
const regionAnswer = (pkg: QuestionPackage) => {
  const region = pkg.item?.regions[0];
  return region && "answer" in region ? region.answer as AnswerValue : null;
};

/** One-digit operands over one denominator whose result needs no simplifying or carrying: nothing is smaller. */
function smallest(item: BookItem): boolean {
  const q = item.question as { operands?: { top: number; bottom: number }[]; left?: { top: number; bottom: number }; right?: { top: number; bottom: number } };
  const [a, b] = q.operands ?? [q.left!, q.right!];
  if (a.bottom !== b.bottom || a.bottom > 9) return false;
  const top = item.shape === "frac.sub" ? a.top - b.top : a.top + b.top;
  const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));
  return top > 0 && top < a.bottom && gcd(top, a.bottom) === 1;
}

/** Maya teaches this package: it checks, and the session takes it without a hold. */
function teachable(pkg: QuestionPackage) {
  expect(checkQuestionPackage(pkg).ok).toBe(true);
  expect(heldReason(teachingPackage(pkg))).toBeNull();
  // The easier example never gives the answer away, and no wrong answer is a right one.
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
      // The smallest questions (one-digit, one denominator, no simplifying or carrying: 1/5 + 1/5, 2/3 − 1/3) have no
      // smaller question of their kind to show first, which the package check requires, so they stay held.
      if (pkg.operation === null && smallest(item)) continue;
      expect(pkg.operation?.kind, `${pkg.text}`).toBe(shape.id === "frac.sub" ? "fraction-subtract" : "fraction-add");
      expect(pkg.skill.standard).toBe("8.5");
      teachable(pkg);
    }
  });

  // Shapes that print the same face: publish checks them by their printed prompt, as the read path does (review of #1765).
  const sameFace: [string, Shape<unknown, unknown>, Record<string, unknown>][] = [
    ["frac.add-sub-review", fractionAddSubReview as Shape<unknown, unknown>, { bottom: { min: 2, max: 12 }, common: { min: 2, max: 132 } }],
    ["frac.add-largest-denominator-last", addLargestDenominatorLast as Shape<unknown, unknown>, { bottom: { min: 2, max: 20 }, whole: { min: 1, max: 12 } }],
  ];
  it.each(sameFace)("%s: every proper pair copies as checked, and publish gives the package the read path gives", (_, shape, raw) => {
    let taught = 0;
    for (const i of indexes(count(shape, raw), 300)) {
      const item = itemOf(shape, raw, i);
      const pkg = copiedPackage(item, ref, 5);
      const m = /^(\d+)⁄(\d+) ([+−]) (\d+)⁄(\d+) = □$/.exec(pkg.text);
      if (!m || pkg.operation === null) {
        expect(pkg.answer, pkg.text).toBeNull();
        continue;
      }
      taught++;
      expect(pkg.operation.kind, pkg.text).toBe(m[3] === "+" ? "fraction-add" : "fraction-subtract");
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

describe("v2 fraction items Maya still holds", () => {
  const held: [string, Shape<unknown, unknown>, Record<string, unknown>][] = [
    ["a mixed number plus a fraction", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "mixed", right: "fraction" }],
    ["two mixed numbers", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "mixed", right: "mixed" }],
    ["a whole number plus a fraction", fractionAdd as Shape<unknown, unknown>, { ...ADD, left: "whole", right: "fraction" }],
    ["a mixed number minus a fraction", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "mixed", right: "fraction" }],
    ["a whole number minus a fraction", fractionSubtract as Shape<unknown, unknown>, { ...SUB, left: "whole", right: "fraction" }],
  ];
  it.each(held)("%s stays not-checked, with no answer or operation for Maya to give away", (_, shape, raw) => {
    for (const i of indexes(count(shape, raw), 60)) {
      const pkg = copiedPackage(itemOf(shape, raw, i), ref, 5);
      expect(checkQuestionPackage(pkg).status).toBe("not-checked");
      expect(pkg.operation).toBeNull();
      expect(pkg.answer).toBeNull();
      expect(pkg.easierExample).toBeNull();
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
  ])("%s is read as a checked %s package Maya teaches", (text, answer, kind) => {
    const found = read(notChecked(text, answer));
    expect(found.status).toBe("found");
    if (found.status !== "found") return;
    expect(found.package.operation?.kind).toBe(kind);
    expect(found.package.text).toBe(text);
    expect(regionAnswer(found.package)).toEqual(answer);
    teachable(found.package);
  });

  it.each([
    ["a stored answer that is not the result", "4⁄11 + 1⁄11 = □", frac(6, 11)],
    ["two mixed numbers", "7 12⁄17 + 9 14⁄17 = □", { type: "mixed", whole: 17, numerator: 9, denominator: 17 } as AnswerValue],
    ["a mixed number and a whole", "2 7⁄17 + 2 10⁄17 = □", { type: "number", value: 5 } as AnswerValue],
    ["an improper operand", "5⁄4 + 1⁄4 = □", { type: "mixed", whole: 1, numerator: 1, denominator: 2 } as AnswerValue],
    ["a product", "2⁄3 × 3⁄4 = □", frac(1, 2)],
    ["a quotient", "1⁄2 ÷ 1⁄4 = □", { type: "number", value: 2 } as AnswerValue],
    ["an equivalent fraction", "1/2 = □ / 6", { type: "number", value: 3 } as AnswerValue],
    ["a lowest common multiple", "LCM(4,8) = □", { type: "number", value: 8 } as AnswerValue],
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
