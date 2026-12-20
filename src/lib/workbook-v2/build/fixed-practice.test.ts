import { describe, expect, it } from "vitest";
import { historyFromBooks } from "../assemble/plan-book";
import { planBook } from "./build-book";
import { LEVEL_7_PAGE_LAYOUT } from "./book-input";
import { shapeAtVersion, SHAPES } from "../shapes";
import { fingerprintProblem, readShapeFingerprints } from "../testing/shape-fingerprints";
import { collectTermsV2Facts } from "../testing/registrations/alg-collect-terms";

const shape = "alg.collect-terms";
const sets = [["9x + 2x", "2x + 4x"], ["6x + 2x", "3x + 2x"]];
const legacy = { expressions: sets.flat().sort() };
const pins = (rowId: string, expressions: string[]) => expressions.map(expression => ({
  rowId, question: { expression },
  answers: SHAPES.get(shape)!.answer({ expression }).parts,
}));

function saved(version?: number) {
  const front = {
    instruction: "Simplify.", template: "expressions-wide-1x10",
    rows: [{ id: "front", shape, items: 2, limits: version === undefined ? legacy : { practiceSets: sets },
      ...(version === undefined ? {} : { shapeVersion: version }) }],
  };
  const back = {
    ...front,
    rows: [{ id: "back", shape, items: 2, limits: { expressions: ["2y + 3y", "3y + 4y"] } }],
  };
  return {
    snapshot: { format: 1, id: "synthetic-collect-terms", level: { id: "seven", name: "7" },
      topics: [{ id: "first-topic", title: "Collecting terms", code: "7-1", sheets: ["first-sheet"] }],
      sheets: [{ id: "first-sheet", firstPage: 1, front, back }] },
    book: { bookId: "saved-collect-terms", childId: "synthetic-child",
      sheets: [{ sheetId: "first-sheet", attempt: 1, qr: { front: "front", back: "back" } }] },
  };
}

const fixed = () => {
  const input = saved(2);
  const [sheet] = input.snapshot.sheets;
  return { ...input, snapshot: { ...input.snapshot, sheets: [{
    ...sheet,
    front: { ...sheet.front, fixedPractice: { default: pins("front", sets[0]) } },
    back: { ...sheet.back, fixedPractice: { default: pins("back", sheet.back.rows[0].limits.expressions) } },
  }] } };
};

function planned(input: ReturnType<typeof saved>) {
  const result = planBook(JSON.parse(JSON.stringify(input)));
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result;
}

describe("versioned collecting terms and fixed practice from saved inputs", () => {
  it("replays omitted v1, rejects implicit v2 and rejects an unsupported version", () => {
    const replay = planned(saved());
    expect(replay.items.map(item => item.shapeVersion)).toEqual([1, 1, 1, 1]);
    expect(planned(saved()).items).toEqual(replay.items);
    const implicit = saved(2);
    delete implicit.snapshot.sheets[0].front.rows[0].shapeVersion;
    expect(planBook(implicit)).toMatchObject({ ok: false, problems: [expect.stringContaining('unknown limit "practiceSets"')] });
    expect(planBook(saved(3))).toMatchObject({ ok: false, problems: [expect.stringContaining("at version 3")] });
  });

  it("fingerprints and selects complete ordered v2 runs independently of the neighboring v1 row", () => {
    const v2 = shapeAtVersion(SHAPES, shape, 2)!;
    expect(fingerprintProblem(v2, collectTermsV2Facts, readShapeFingerprints())).toBeNull();
    expect(v2.readLimits({ practiceSets: [[sets[0][0], sets[0][0]], sets[1]] }).ok).toBe(false);
    const result = planned(saved(2));
    expect(result.items.map(item => item.shapeVersion)).toEqual([2, 2, 1, 1]);
    expect(sets).toContainEqual(result.items.slice(0, 2).map(item => (item.question as { expression: string }).expression));
  });

  it("keeps both faces in the same question order across children and history-aware attempts", () => {
    const input = fixed();
    const original = planned(input);
    const second = planned({ ...input, book: { ...input.book, childId: "another-synthetic-child" } });
    const attempt = { ...input.book.sheets[0], attempt: 2 };
    const retry = planBook({ snapshot: input.snapshot, book: { ...input.book, bookId: "redo",
      sheets: [attempt], history: historyFromBooks([{ record: { bookId: input.book.bookId }, items: original.items }]) } });
    expect(retry.ok, retry.ok ? undefined : retry.problems.join("\n")).toBe(true);
    if (!retry.ok) return;
    const content = (result: typeof original) => result.items.map(item => ({ ...item, id: undefined }));
    expect(content(second)).toEqual(content(original));
    expect(content(retry)).toEqual(content(original));
    expect(retry.items.every(item => item.id.includes("/2/"))).toBe(true);
    expect(original.items.slice(0, 2).map(item => item.question)).toEqual(sets[0].map(expression => ({ expression })));
  });

  it("rejects a printed unit coefficient when planning the Level 7 reference layout", () => {
    const input = fixed();
    const front = input.snapshot.sheets[0].front;
    const expressions = ["1x + 8 + 5x", "2x + 4x"];
    front.rows[0].limits = { expressions };
    delete front.rows[0].shapeVersion;
    front.fixedPractice.default = pins("front", expressions);
    expect(planBook({ ...input, book: { ...input.book, pageLayout: LEVEL_7_PAGE_LAYOUT } })).toMatchObject({
      ok: false,
      problems: [expect.stringContaining('Sheet "first-sheet", front side, default question 1: printed-unit-coefficient')],
    });
    expect(planBook(input)).toMatchObject({ ok: true });
  });

  it("rejects fixed v2 questions in an order outside the authored runs", () => {
    const input = fixed();
    input.snapshot.sheets[0].front.fixedPractice.default.reverse();
    expect(planBook(input)).toMatchObject({ ok: false, problems: [expect.stringContaining("must use an ordered run")] });
  });

  it("rejects a fixed question printed on another sheet in the same book", () => {
    const input = fixed();
    const second = { ...input.snapshot.sheets[0], id: "second-sheet", firstPage: 3 };
    input.snapshot.sheets.push(second);
    input.snapshot.topics[0].sheets.push(second.id);
    input.book.sheets.push({ sheetId: second.id, attempt: 1, qr: { front: "front-2", back: "back-2" } });
    expect(planBook(input)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("repeats a fixed practice question")]) });
  });
});
