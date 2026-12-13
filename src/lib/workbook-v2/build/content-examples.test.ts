import { expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { printedExerciseKeys } from "../checks/content-rules";
import { TEMPLATES } from "../layout/templates";
import { fakeRenderer } from "../testing/fake-renderer";
import { buildBook, PART_OF_BOOK, planBook } from "./build-book";
import { uniqueWorkedExamples } from "./content-examples";
import { sheetItems } from "./items";

const plain = "book-guided-fractions";
const worked = "example-book-fractions-1x8";
const childId = "practice-child";
const qr = { front: "front", back: "back" };

function recallBook() {
  const side = (id: string, denominator: number) => ({
    template: plain, instruction: "Add the fractions.", rowOrder: "authored",
    rows: [{ id, shape: "frac.add", items: 1, limits: {
      left: "fraction", right: "fraction", relation: "equal", regroup: "below", reduction: "any", pairs: "any",
      bottom: { min: denominator, max: denominator }, common: { min: denominator, max: denominator },
      whole: { min: 1, max: 1 },
    } }],
  });
  return {
    snapshot: { format: 1, id: "recall", level: { id: "test-level", name: "7" },
      topics: [{ id: "fractions", code: "7-1", title: "Add fractions", sheets: ["recall-one"] }],
      sheets: [{ id: "recall-one", firstPage: 1, front: side("practice", 11), back: side("recall", 3) }],
    },
    book: { bookId: "recall-book", childId, sheets: [{ sheetId: "recall-one", attempt: 1, qr }] },
  };
}

it("leaves a plain side untouched and reserves a distinct example on a worked side", () => {
  const read = validateSnapshot(recallBook().snapshot);
  if (!read.ok) throw Error(read.problems.join("\n"));
  const plainSheet = read.snapshot.sheets.get("recall-one")!;
  const sheet = { ...plainSheet, front: { ...plainSheet.front, template: TEMPLATES.get(worked)! } };
  const items = sheetItems(sheet, childId, 1, null, undefined, new Set());
  const practice = items.flatMap(item => printedExerciseKeys(item.face, item.shape, item.question));
  const seen = new Set(practice);
  const [result] = uniqueWorkedExamples([{ sheet, items, qr, attempt: 1, levelName: "7" }], seen);

  expect(result.sheet.back).toBe(sheet.back);
  const { shape, limits } = result.sheet.front.rows[0];
  const sample = shape.generate(limits, "example");
  const [key] = printedExerciseKeys(shape.face(sample.question), shape.id, sample.question);
  expect(practice).not.toContain(key);
  expect(seen.has(key)).toBe(true);
  expect(shape.generate(limits, "example")).toBe(sample);
});

it("builds a book of plain recall rows with an exhausted practice pool on its back", async () => {
  const input = recallBook();
  const plan = planBook(input);
  if (!plan.ok) throw Error(plan.problems.join("\n"));
  const { shape, limits } = plan.source.sheets[0].sheet.back.rows[0];
  expect(plan.pages[1].regions.some(region => region.role === "example")).toBe(false);
  expect(() => shape.generate(limits, "recall")).not.toThrow();
  expect(await buildBook(input, fakeRenderer(), PART_OF_BOOK)).toMatchObject({ status: "built" });
});
