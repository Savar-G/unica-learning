import { expect, it } from "vitest";
import { itemResult, matchAnswer } from "../answer-kinds";
import { planBook } from "../build/build-book";
import book from "../fixtures/book.json";
import snapshot from "../fixtures/snapshot.json";
import { questionRows } from "../checks/printed-answers";
import { itemRegions } from "../layout/build-pages";
import { fitProblem, TEMPLATES } from "../layout/templates";
import { missingAddend, missingFactor } from "./missing";
import { mulColumn } from "./mul-column";
import { questionKey, wholeNumber, type Item, type Shape } from "./shape";

const range = (min: number, max = min) => ({ min, max });
const column = {
  digits: range(2), a: range(24), b: range(2), carries: range(0), product: range(48),
  carryIntoTens: range(0), carryIntoHundreds: range(0), carryIntoThousands: range(0),
  zeroInProduct: "never", wholeTens: "never",
};
const factor = { tables: [5], missing: range(7), result: range(35), blank: "first" };

function limitsOf<L>(shape: Shape<L>, raw: unknown) {
  const read = shape.readLimits(raw);
  if (!read.ok) throw Error(read.problem);
  return read.limits;
}

function checkPrint<L, Q>(shape: Shape<L, Q>, item: Item<Q>, id: string, expected: string) {
  const template = TEMPLATES.get(id);
  if (!template) throw Error(id);
  const face = shape.face(item.question);
  expect(fitProblem(template, face, item.answer)).toBeNull();
  const regions = itemRegions(template.sides.front.places[0], { id: "q", number: 1, face, answer: item.answer }, name => name);
  expect(regions.filter(region => region.role === "answer").map(r => r.part)).toEqual(item.answer.parts.map(p => p.name));
  const rows = questionRows(regions, face, id);
  expect(rows).toEqual([expected]);
  expect(shape.solveAgain(rows)).toEqual(item);
}

it("prints a row of two-digit products inline without changing the column work", () => {
  const limits = limitsOf(mulColumn, { ...column, form: "line" });
  const original = limitsOf(mulColumn, column);
  const item = mulColumn.generate(limits, "row");
  expect(item.answer).toEqual(wholeNumber(48));
  checkPrint(mulColumn, item, "facts-2x10", "24×2=□");
  expect(mulColumn.space!(limits).at(0, "row")).toEqual(item);
  expect(mulColumn.worstCase(limits)).toEqual(item);
  expect(mulColumn.contains!(item.question, limits)).toBe(true);
  expect(mulColumn.contains!(item.question, original)).toBe(false);
  expect(mulColumn.space!(limits).containsIdentity!({ a: 24, b: 2 })).toBe(true);
  expect(mulColumn.space!(limits).containsIdentity!({ a: 25, b: 2 })).toBe(false);
  expect(mulColumn.difficultyRange(limits)).toEqual(mulColumn.difficultyRange(original));
  expect(mulColumn.steps(item.question)).toEqual(mulColumn.steps({ a: 24, b: 2 }));
  expect(mulColumn.readLimits({ ...column, form: "line", carries: range(1) }).ok).toBe(false);
  expect(mulColumn.readLimits({ ...column, form: "line", digits: range(2, 3) }).ok).toBe(false);
  expect(mulColumn.solveAgain(["124×2=□"])).toBeNull();
});

it("keeps the same indexed order, identity, rank and carry marks across all 720 products", () => {
  const rows = { ...column, a: range(10, 99), b: range(2, 9), carries: range(0, 1), product: range(20, 891),
    carryIntoTens: range(0, 8), zeroInProduct: "allowed", wholeTens: "allowed" };
  const plain = limitsOf(mulColumn, rows);
  const line = limitsOf(mulColumn, { ...rows, form: "line" });
  const columns = mulColumn.space!(plain), lines = mulColumn.space!(line);
  expect(lines.count).toBe(720);
  for (let i = 0; i < lines.count; i++) {
    const original = columns.at(i, "row"), inline = lines.at(i, "row");
    expect(inline).toEqual({ ...original, question: { ...original.question, form: "line" } });
    expect(questionKey(mulColumn, inline.question)).toBe(questionKey(mulColumn, original.question));
    expect(mulColumn.difficulty(inline.question)).toBe(mulColumn.difficulty(original.question));
    expect(mulColumn.steps(inline.question)).toEqual(mulColumn.steps(original.question));
  }
  checkPrint(mulColumn, mulColumn.worstCase(line), "example-facts-2x7", "99×9=□");
});

it("links the missing factor to the exact inverse with two separately marked answers", () => {
  const limits = limitsOf(missingFactor, { ...factor, form: "linked" });
  const item = missingFactor.generate(limits, "row");
  const { parts } = item.answer;
  expect(parts).toEqual([
    { name: "blank-1", kind: "whole-number", value: "7" },
    { name: "blank-2", kind: "whole-number", value: "7" },
  ]);
  const mark = (...values: string[]) => itemResult(parts, values.map((value, i) => matchAnswer(value, parts[i])?.result ?? null));
  expect(mark("7", "7")).toBe("right");
  expect(mark("7", "8")).toBe("wrong");
  expect(mark("8", "7")).toBe("wrong");
  expect(mark("7")).toBeNull();
  const plain = limitsOf(missingFactor, factor);
  expect(missingFactor.count(limits)).toEqual(missingFactor.count(plain));
  expect(missingFactor.difficultyRange(limits)).toEqual(missingFactor.difficultyRange(plain));
  checkPrint(missingFactor, item, "blanks-1x10", "□×5=35→35÷5=□");
  const largest = limitsOf(missingFactor, { ...factor, tables: [10], missing: range(10), result: range(100), form: "linked" });
  checkPrint(missingFactor, missingFactor.worstCase(largest), "blanks-1x10", "□×10=100→100÷10=□");
  const small = limitsOf(missingFactor, { ...factor, tables: [2], missing: range(4), result: range(8), form: "linked" });
  checkPrint(missingFactor, missingFactor.worstCase(small), "example-blanks-1x7", "□×2=8→8÷2=□");
  expect(missingFactor.readLimits({ ...factor, blank: "second", form: "linked" }).ok).toBe(false);
  checkPrint(missingFactor, missingFactor.generate(limitsOf(missingFactor, factor), "row"), "blanks-1x10", "□×5=35");
  for (const text of ["□×5=35→30÷5=□", "□×5=35→35÷7=□", "□×5=35→35÷5", "□×5=36→36÷5=□"]) {
    expect(missingFactor.solveAgain([text])).toBeNull();
  }
  expect(missingAddend.readLimits({ ...factor, result: range(12), form: "linked" }).ok).toBe(false);
});

it("keeps two answer columns when review stacks and inline products share a page", () => {
  const sample = structuredClone(snapshot);
  const { front, back } = sample.sheets[0];
  for (const side of [front, back]) {
    side.template = "mixed-products-2x4";
    Object.assign(side.rows[1].limits, { form: "line" });
  }
  const plan = planBook({ snapshot: sample, book });
  if (!plan.ok) throw Error(plan.problems.join("\n"));
  for (const page of plan.pages) {
    const items = plan.items.filter(item => item.side === page.side);
    expect(items.filter(item => item.face.kind === "equation")).toHaveLength(4);
    expect(items.filter(item => item.face.kind === "column")).toHaveLength(4);
    const answers = page.regions.filter(region => region.role === "answer");
    expect(answers).toHaveLength(8);
    expect(new Set(answers.map(answer => answer.rect.x)).size).toBe(2);
  }
});

it.each(["mixed-products-2x4", "example-mixed-products-2x3", "mixed-products-2x4-open", "example-mixed-products-2x3-open"])(
  "rejects a division fact or addition stack on %s", id => {
    const template = TEMPLATES.get(id)!;
    const tokens = [{ text: "24" }, { text: "÷" }, { text: "2" }, { text: "=" }, { blank: "answer" }];
    expect(fitProblem(template, { kind: "equation", tokens }, wholeNumber(12))).toMatch(/multiplication/);
    expect(fitProblem(template, { kind: "column", top: "24", sign: "+", bottom: "2" }, wholeNumber(26))).toMatch(/multiplication/);
  },
);
