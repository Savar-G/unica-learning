import { describe, expect, it, vi } from "vitest";
import { printedExerciseKeys } from "../checks/content-rules";
import { sharesWithSolution } from "../checks/solution-operands";
import { SHAPES } from "../shapes";
import { inventedNewRulesLevelFive } from "../testing/invented-level-five";
import { planBook, type BookPlan } from "./build-book";
import * as held from "./held-questions";

vi.mock("./held-questions", async original => {
  const real = await original<typeof held>();
  return { ...real, heldQuestions: vi.fn(real.heldQuestions) };
});
const asked = vi.mocked(held.heldQuestions);

const EARLIER = ["invented-6-4", "invented-6-5", "invented-6-6"];
const SHORT = "invented-6-7";

/** Earlier sheets that share 64 sums, and a last sheet whose `short` rows may ask only 32 of them, 8 at a time. */
function level(earlier = EARLIER, short: readonly ("front" | "back")[] = ["back"]) {
  const snapshot = inventedNewRulesLevelFive();
  const limit = (id: string, side: "front" | "back", limits: Record<string, unknown>) => {
    const own = snapshot.sheets.find(sheet => sheet.id === id)!;
    const [row] = own[side].rows;
    own[side].rows = [{ ...row, id: `${side}-1`, items: 8, limits: { ...row.limits, whole: { min: 1, max: 1 }, common: { min: 24, max: 24 }, ...limits } }];
  };
  for (const id of earlier) for (const side of ["front", "back"] as const) limit(id, side, {});
  for (const side of short) limit(SHORT, side, { bottom: { min: 3, max: 8 } });
  return snapshot;
}

const plan = (child: number, earlier = EARLIER, short?: readonly ("front" | "back")[], snapshot = level(earlier, short)) => {
  asked.mockClear();
  return planBook({ snapshot, book: {
    bookId: "book", childId: `child-${child}`, contentRules: "source-content-v1", pageLayout: "level-5-compact",
    sheets: [...earlier, SHORT].map((sheetId, i) => ({ sheetId, attempt: 1, qr: { front: `front-${i}`, back: `back-${i}` } })),
  } });
};
const planned = (result: ReturnType<typeof planBook>): BookPlan => {
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result;
};

describe("the questions kept for a row that ran out", () => {
  it.each([2, 3, 6])("plans the book of child %i one more time, the same way each time", child => {
    const book = planned(plan(child));
    expect(asked).toHaveBeenCalledTimes(1);
    const { keys, ...place } = asked.mock.results[0].value as held.HeldQuestions;
    expect(place).toEqual({ sheetId: SHORT, attempt: 1, side: "back", rowId: "back-1" });
    expect(keys.size).toBe(8);
    // Only the short row may print a kept question, and no exercise is printed twice.
    const printed = book.items.map(item => ({ item, keys: printedExerciseKeys(item.face, item.shape, item.question) }));
    for (const { item, keys: own } of printed) if (own.some(key => keys.has(key))) expect([item.sheetId, item.rowId]).toEqual([SHORT, "back-1"]);
    const all = printed.flatMap(one => one.keys);
    expect(new Set(all).size).toBe(all.length);
    expect(planned(plan(child)).items).toEqual(book.items);
  });

  it.each([0, 1])("does not look at a book that plans the first time (child %i)", child => {
    planned(plan(child));
    expect(asked).not.toHaveBeenCalled();
  });

  it.each([[0, "back", "front"], [2, "front", "back"]] as const)("gives both reasons when the second plan of child %i stops at another row", (child, first, second) => {
    // Both sides of the last sheet run short. Keeping questions for one side leaves the other too few.
    const result = plan(child, EARLIER, ["front", "back"]);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.results[0].value).toMatchObject({ sheetId: SHORT, side: first, rowId: `${first}-1` });
    expect(result).toMatchObject({ ok: false, problems: [
      `Sheet "${SHORT}": row "${first}-1": no eligible question in the indexed row.`,
      `The second plan, with questions kept for that row, also stopped: Sheet "${SHORT}": row "${second}-1": no eligible question in the indexed row.`,
    ] });
  });

  it.each([1, 2, 5, 6])("keeps no question that shares numbers with the Solution stored beside the short row, so the book of child %i is made", child => {
    const authoredExample = { equation: "1 1/8 + 5/6 = 1 3/24 + 20/24 = 1 23/24", explanation: "Rewrite both fractions over 24. Then add." };
    const snapshot = level(), { back } = snapshot.sheets.find(({ id }) => id === SHORT)!;
    Object.assign(back, { template: "example-book-fractions-1x8", authoredExample });
    const shape = SHAPES.get("frac.add")!, space = shape.space!(back.rows[0].limits)!;
    const shared = Array.from({ length: space.count }, (_, i) => space.at(i, "any").question)
      .filter(question => sharesWithSolution(authoredExample, { face: shape.face(question), answer: shape.answer(question) }))
      .flatMap(question => printedExerciseKeys(shape.face(question), shape.id, question));
    expect(shared).not.toEqual([]);
    const book = planned(plan(child, EARLIER, undefined, snapshot));
    expect(asked).toHaveBeenCalledTimes(1);
    const { keys } = asked.mock.results[0].value as held.HeldQuestions;
    expect(shared.filter(key => keys.has(key))).toEqual([]);
    expect(book.items.filter(({ sheetId, side }) => sheetId === SHORT && side === "back")).toHaveLength(8);
  });

  it("keeps the first reason when the earlier sheets have nothing to give", () => {
    // A fourth earlier sheet uses the last of the 64 sums.
    const result = plan(0, [...EARLIER, "invented-6-3"]);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(asked.mock.results[0].value).toBeNull();
    expect(result).toMatchObject({ ok: false, problems: [`Sheet "${SHORT}": row "back-1": no eligible question in the indexed row.`] });
  });
});
