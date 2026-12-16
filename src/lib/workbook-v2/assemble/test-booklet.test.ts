import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { lateStartSnapshot, LATE_START_SHEETS_PER_TOPIC, LATE_START_TOPICS } from "../testing/late-start";
import { position, type IssuedSheet, type SheetResultRecord } from "./position";
import { reviewEntries, testBookletDue } from "./test-booklet";
import { testBookletSnapshot } from "./test-booklet-snapshot";

const RAW = lateStartSnapshot();
const read = validateSnapshot(structuredClone(RAW));
if (!read.ok) throw new Error(read.problems.join("\n"));
const LEVEL = read.snapshot;
const sheetId = (topic: number, sheet: number) => `topic-${topic}-sheet-${sheet}`;
const lastTopicSheets = Array.from({ length: LATE_START_SHEETS_PER_TOPIC }, (_, s) => sheetId(LATE_START_TOPICS, s + 1));

/** A child who starts at the last topic: every sheet of it in book 1, at pages 1 to 20. */
const issuedBook1: IssuedSheet[] = lastTopicSheets.map((id, i) => ({ bookId: "book-1", bookNumber: 1, sheetId: id, attempt: 1, pages: [2 * i + 1, 2 * i + 2] }));
const result = (bookId: string, id: string, attempt: number, kind: SheetResultRecord["result"]): SheetResultRecord =>
  ({ bookId, sheetId: id, attempt, result: kind, itemsScored: 40, mistakes: kind === "mastered" ? 0 : 10 });
const state = { childId: "child-1", startSheetId: lastTopicSheets[0] };

describe("the trigger of the level test (UNI-254)", () => {
  it("is due when every sheet from the start sheet to the end of the level has a mastered result", () => {
    const results = lastTopicSheets.map((id) => result("book-1", id, 1, "mastered"));
    const where = position(state, issuedBook1, [], results, LEVEL);
    expect(testBookletDue(where)).toBe(true);
  });

  it("waits while a sheet is only assumed passed: a book with half its pages scanned and no marks yet", () => {
    const results = lastTopicSheets.slice(0, -1).map((id) => result("book-1", id, 1, "mastered"));
    const receipts = Array.from({ length: 20 }, (_, i) => ({ bookId: "book-1", pageNumber: i + 1 }));
    const where = position(state, issuedBook1, receipts, results, LEVEL);
    expect(where.ok && where.assumedPassed.map((s) => s.sheetId)).toEqual([lastTopicSheets.at(-1)]);
    expect(testBookletDue(where)).toBe(false);
  });

  it("waits for a repeat, and for a sheet never issued", () => {
    const failed = lastTopicSheets.map((id, i) => result("book-1", id, 1, i === 3 ? "repeat" : "mastered"));
    expect(testBookletDue(position(state, issuedBook1, [], failed, LEVEL))).toBe(false);
    const notIssued = issuedBook1.slice(0, -1);
    const results = lastTopicSheets.slice(0, -1).map((id) => result("book-1", id, 1, "mastered"));
    expect(testBookletDue(position(state, notIssued, [], results, LEVEL))).toBe(false);
  });

  it("is never due for a position that failed", () => {
    expect(testBookletDue(position({ childId: "bad id" }, [], [], [], LEVEL))).toBe(false);
  });
});

describe("the struggle review of the book after the last sheet", () => {
  // Sheet 4 failed once and passed in book 2; sheet 2 failed twice and passed in book 3.
  const issued: IssuedSheet[] = [
    ...issuedBook1,
    { bookId: "book-2", bookNumber: 2, sheetId: lastTopicSheets[1], attempt: 2, pages: [1, 2], reason: "repeat" },
    { bookId: "book-2", bookNumber: 2, sheetId: lastTopicSheets[3], attempt: 2, pages: [3, 4], reason: "repeat" },
    { bookId: "book-3", bookNumber: 3, sheetId: lastTopicSheets[1], attempt: 3, pages: [1, 2], reason: "repeat" },
  ];

  it("prints each sheet of the struggle list again as a repeat, its next attempt, in the order of the level", () => {
    expect(reviewEntries([lastTopicSheets[3], lastTopicSheets[1]], issued, LEVEL)).toEqual([
      { sheetId: lastTopicSheets[1], attempt: 4, reason: "repeat" },
      { sheetId: lastTopicSheets[3], attempt: 3, reason: "repeat" },
    ]);
    expect(reviewEntries([], issued, LEVEL)).toEqual([]);
  });

  it("refuses a sheet that is not in the level or was never issued, and a sheet named twice", () => {
    expect(reviewEntries(["no-such-sheet", sheetId(1, 1), lastTopicSheets[1], lastTopicSheets[1]], issued, LEVEL)).toEqual([
      'The struggle list names "no-such-sheet", which is not a sheet of the level.',
      `The struggle list names "${sheetId(1, 1)}", which was never issued.`,
      `The struggle list names "${lastTopicSheets[1]}" more than once.`,
    ]);
  });
});

/** The invented level with only its first `count` topics. */
function firstTopics(count: number): unknown {
  const raw = structuredClone(RAW) as { topics: { sheets: string[] }[]; sheets: { id: string }[] };
  const topics = raw.topics.slice(0, count);
  const kept = new Set(topics.flatMap((t) => t.sheets));
  return { ...raw, topics, sheets: raw.sheets.filter((s) => kept.has(s.id)) };
}
const itemsOf = (side: { rows: { items: number }[] }) => side.rows.reduce((n, r) => n + r.items, 0);

describe("the snapshot of the level test booklet", () => {
  it("holds one item group a topic, about 5 questions each, from the hardest approved side of each topic", () => {
    const made = testBookletSnapshot(RAW, { pages: 20, itemsPerTopic: 5 });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    const bank = validateSnapshot(made.snapshot);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    const sheets = [...bank.snapshot.sheets.values()];
    // 20 pages are 10 sheets: each side is the item group of one topic, two topics a sheet, in the order of the level.
    expect(sheets.map((s) => s.firstPage)).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19]);
    expect(made.groups).toHaveLength(LATE_START_TOPICS);
    expect(made.groups.map((g) => g.topic.code)).toEqual(Array.from({ length: LATE_START_TOPICS }, (_, t) => `${LEVEL.level.name}-${t + 1}`));
    expect(made.groups.slice(0, 2).map(({ sheetId, sides, pages, items }) => ({ sheetId, sides, pages, items }))).toEqual([
      { sheetId: sheets[0].id, sides: ["front"], pages: [1], items: 5 }, { sheetId: sheets[0].id, sides: ["back"], pages: [2], items: 5 },
    ]);
    expect(sheets.flatMap((s) => [itemsOf(s.front), itemsOf(s.back)])).toEqual(Array(20).fill(5));
    // Its own ids, never a sheet of the level, so its questions get new numbers and its pages new page ids.
    expect(sheets.every((s) => !LEVEL.sheets.has(s.id))).toBe(true);
    expect(bank.snapshot.id).not.toBe(LEVEL.id);
    // The hardest side of a late-start topic with room for 5 questions is the front of its sheet 9: the 5 hardest of its 10.
    const source = LEVEL.sheets.get(sheetId(1, 9))!.front;
    expect(sheets[0].front.template.id).toBe(source.template.id);
    expect(sheets[0].front.instruction).toBe(source.instruction);
    expect(sheets[0].topic).toMatchObject({ code: "2-1", title: "Level test · 2-1 and 2-2" });
  });

  it("gives a topic a whole sheet when the pages are more than the topics, the later topics first", () => {
    const made = testBookletSnapshot(firstTopics(12), { pages: 16, itemsPerTopic: 5 });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    // 16 sides for 12 topics: topics 1 to 8 two a sheet, topics 9 to 12 a sheet each, 3 questions then 2.
    expect(made.groups.map((g) => g.sides.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
    expect(new Set(made.groups.map((g) => g.sheetId)).size).toBe(8);
    const bank = validateSnapshot(made.snapshot);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    const lone = bank.snapshot.sheets.get(made.groups[8].sheetId)!;
    expect([itemsOf(lone.front), itemsOf(lone.back)]).toEqual([3, 2]);
    expect(lone.topic.title).toBe("Level test · 2-9");
    expect(made.groups[8].pages).toEqual([9, 10]);
  });

  it("refuses pages that cannot give each topic its own side, or more than two sides a topic", () => {
    expect(testBookletSnapshot(RAW, { pages: 12, itemsPerTopic: 5 })).toEqual({ ok: false, problems: [
      "The level test has 20 topics and 12 pages: each topic needs a page of its own, and at most two.",
    ] });
    expect(testBookletSnapshot(firstTopics(4), { pages: 12, itemsPerTopic: 5 })).toEqual({ ok: false, problems: [
      "The level test has 4 topics and 12 pages: each topic needs a page of its own, and at most two.",
    ] });
  });

  it("refuses a topic with no side to test from: every side teaches with a worked example", () => {
    const raw = firstTopics(4) as { sheets: { id: string; front: unknown; back: unknown }[] };
    // Every side of topic 1 teaches: the facts template with its worked example panel, and 7 questions under it.
    const teaching = { instruction: "Multiply.", template: "example-facts-2x7", rows: [{ id: "facts", shape: "fact.mul", items: 7, limits: { tables: [7], second: { min: 0, max: 10 }, result: { min: 0, max: 100 }, order: "mixed" } }] };
    for (const sheet of raw.sheets) if (sheet.id.startsWith("topic-1-")) Object.assign(sheet, { front: structuredClone(teaching), back: { ...structuredClone(teaching), rows: [{ ...teaching.rows[0], id: "more-facts" }] } });
    const bank = validateSnapshot(raw);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    expect(testBookletSnapshot(raw, { pages: 4, itemsPerTopic: 5 })).toEqual({ ok: false, problems: [
      'The level test has no side to test topic 2-1 ("Invented topic 1") from: every side of it teaches with an example, is a proof, or cannot fit the booklet side.',
    ] });
  });

  it("respects fixed-count templates like division-review-2x3 when shortening would violate template rules", () => {
    const raw = firstTopics(4) as { sheets: { id: string; front: Record<string, unknown>; back: Record<string, unknown> }[] };
    const divisionReview = {
      instruction: "Calculate. Show your work.",
      template: "division-review-2x3",
      rowFit: "balanced",
      rows: [{ id: "brackets", shape: "div.mental-bracket", items: 6, limits: { dividend: { min: 120, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "any" } }],
    };
    // Topic 1: every non-example side uses division-review-2x3 -> must keep its full 6 paired items to stay valid.
    // Topic 2: only the hardest sheet uses division-review-2x3 -> falls back to an earlier flexible side with 5 items.
    for (const sheet of raw.sheets) {
      if (sheet.id.startsWith("topic-1-")) {
        sheet.front = structuredClone(divisionReview);
        sheet.back = { ...structuredClone(divisionReview), rows: [{ ...divisionReview.rows[0], id: "brackets-back" }] };
      }
      if (sheet.id === "topic-2-sheet-10" || sheet.id === "topic-2-sheet-9") {
        sheet.front = structuredClone(divisionReview);
        sheet.back = { ...structuredClone(divisionReview), rows: [{ ...divisionReview.rows[0], id: "brackets-back" }] };
      }
    }
    const checkSource = validateSnapshot(raw);
    if (!checkSource.ok) throw new Error(checkSource.problems.join("\n"));

    const made = testBookletSnapshot(raw, { pages: 4, itemsPerTopic: 5 });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    const bank = validateSnapshot(made.snapshot);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    expect(made.groups[0].items).toBe(6);
    expect(made.groups[1].items).toBe(5);
    const firstSheet = bank.snapshot.sheets.get(made.sheetIds[0])!;
    expect(firstSheet.front.template.id).toBe("division-review-2x3");
    expect(firstSheet.back.template.id).not.toBe("division-review-2x3");
  });

  it("strips front-only supplementalFaces when a source front becomes a booklet back", () => {
    const raw = firstTopics(4) as { sheets: { id: string; front: Record<string, unknown> & { rows: { id: string }[] }; back: Record<string, unknown> }[] };
    const sourceSheet = raw.sheets.find((s) => s.id === "topic-2-sheet-9")!;
    sourceSheet.front.supplementalFaces = [{
      ...structuredClone(sourceSheet.front),
      id: "extra-practice",
      rows: sourceSheet.front.rows.map((row) => ({ ...row, id: `extra-${row.id}` })),
    }];
    const checkSource = validateSnapshot(raw);
    if (!checkSource.ok) throw new Error(checkSource.problems.join("\n"));

    const made = testBookletSnapshot(raw, { pages: 4, itemsPerTopic: 5 });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    const bank = validateSnapshot(made.snapshot);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    const rawMade = made.snapshot as { sheets: { back: Record<string, unknown> }[] };
    expect(rawMade.sheets[0].back).not.toHaveProperty("supplementalFaces");
  });
});
