// The cover of real books, from the cover model: the plan of the full-size Level 3 book, of a 20-day book and of the
// longest book fits its pages with every day (planLayout, and Typst where it is installed: always in CI), and a name that
// the cover fonts cannot print is refused before anything is drawn. All names and topics are invented.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLAN_BOX, missingLetterProblems, openCoverRenderer, planLayout, type CoverModel } from "@/lib/workbook-v2/render/cover";
import { fontLetters } from "@/lib/workbook-v2/render/font-letters";
import { COVER_FONTS } from "@/lib/workbook-v2/render/pins";
import { quickAssets, skipTypstTests, testFiles } from "@/lib/workbook-v2/testing/typst";
import { allocationOf } from "@/lib/workbook-v2-publish/input";
import { PARENT, fullRequest } from "@/lib/workbook-v2-publish/publish.fixtures";
import { nativeSavedInput } from "@/lib/workbook-v2/testing/native-saved-input";
import { coverModel, storedCoverFacts, type CoverDay } from "./cover-model";

/** The full-size Level 3 book (full-book.ts: 54 sheets, 108 pages, 9 days of 3 topics) as its cover is made from its saved input. */
function fullBookDays(): CoverDay[] {
  const request = fullRequest();
  const tokens = Array.from({ length: 2 * request.sheets.length }, (_, i) => `cover${String(i).padStart(19, "0")}`);
  const made = allocationOf(request, { workbookId: "77777777-7777-4777-8777-777777777777", qrTokens: tokens, allocatedAt: "2026-12-01T00:00:00Z", parentId: PARENT });
  if (!made.ok) throw new Error(made.problems.join("\n"));
  const { allocation, inputHash } = made.candidate;
  const facts = storedCoverFacts(JSON.parse(new TextDecoder().decode(made.input)), { snapshotId: allocation.snapshotId, snapshotHash: allocation.snapshotHash, inputHash, pagesPerDay: allocation.pagesPerDay });
  if (!facts.ok) throw new Error(facts.reason);
  return facts.days;
}

const TOPICS = [
  { id: "t-1", code: "3-1", title: "Number facts" }, { id: "t-2", code: "3-2", title: "Dividing in brackets" },
  { id: "t-3", code: "3-3", title: "Multiplying 2 digits by 1 digit" }, { id: "t-4", code: "3-4", title: "Times tables up to 9" },
  { id: "t-5", code: "3-5", title: "Two digits by one digit with regrouping" }, { id: "t-6", code: "3-6", title: "Remainders in story problems" },
];
/** `count` days of `perDay` sheets, each sheet one topic of TOPICS in turn: the topics of a day are its distinct ones. */
function days(count: number, perDay: number): CoverDay[] {
  return Array.from({ length: count }, (_, d) => {
    const sheets = Array.from({ length: perDay }, (_, s) => d * perDay + s);
    const topics = [...new Map(sheets.map((s) => [TOPICS[s % TOPICS.length].id, TOPICS[s % TOPICS.length]])).values()];
    return { day: d + 1, topics, pages: sheets.flatMap((s) => [2 * s + 1, 2 * s + 2]) };
  });
}
const book = (d: CoverDay[], child = "Ava") => coverModel({ child, book: 1, levelName: "3", days: d });

describe("the layout of the plan", () => {
  it("is as approved for a 10-day book of a topic a day", () => {
    expect(planLayout(book(days(10, 1)).plan)).toEqual({ pad: PLAN_BOX.approvedPad, short: false, tables: [10], steps: 2 });
  });

  it("takes less room in each row for the full-size book, and keeps every topic and How each day works", () => {
    expect(planLayout(book(fullBookDays()).plan)).toEqual({ pad: PLAN_BOX.tightPad, short: false, tables: [9], steps: 2 });
  });

  it("shows the codes and the first title of a day of many topics when the full topics do not fit", () => {
    expect(planLayout(book(days(12, 6)).plan)).toEqual({ pad: PLAN_BOX.tightPad, short: true, tables: [12], steps: 2 });
  });

  it("moves How each day works and the note to the inside back for a 20-day book", () => {
    expect(planLayout(book(days(20, 1)).plan)).toEqual({ pad: PLAN_BOX.tightPad, short: true, tables: [20], steps: 3 });
  });

  it("goes on to the inside back and the back for the longest book, a day a sheet, and keeps every day", () => {
    const layout = planLayout(book(days(58, 1)).plan);
    expect(layout).toMatchObject({ pad: PLAN_BOX.tightPad, short: true });
    expect(layout.tables.reduce((a, b) => a + b, 0)).toBe(58);
    expect(layout.tables.length).toBeGreaterThan(1);
    expect(layout.steps).toBeLessThanOrEqual(4);
    // 29 days of 2 sheets and 2 days of 29 sheets fit too.
    expect(planLayout(book(days(29, 2)).plan).tables.reduce((a, b) => a + b, 0)).toBe(29);
    expect(planLayout(book(days(2, 29)).plan)).toMatchObject({ tables: [2], steps: 2 });
  });
});

describe("the letters of a child's name", () => {
  const letters = new Map(Object.keys(COVER_FONTS).map((file) => [file, fontLetters(readFileSync(join(testFiles().fontsDir, file)))]));
  const problems = (m: CoverModel) => missingLetterProblems(m, (file) => letters.get(file));

  it("print a name with the accented Latin letters the fonts have", () => {
    for (const child of ["Zoé", "Iñaki", "Jürgen", "François"]) expect([child, problems(book(days(10, 4), child))]).toEqual([child, []]);
  });

  it("refuse a name with a letter the fonts do not have, and say which", () => {
    expect(problems(book(days(10, 4), "李明"))).toEqual(['The cover font cannot print some letters of this name: "李" (U+674E), "明" (U+660E) in "李明".']);
    expect(problems(book(days(10, 4), "Ava\u200b"))).toEqual([expect.stringMatching(/^The cover font cannot print some letters of this name: .*\(U\+200B\)/)]);
  });
});

// The unit shards have no Typst: this block runs in the engine job, which installs it and sets WORKBOOK_V2_REQUIRE_TYPST.
describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("the cover of a real book drawn by Typst", () => {
  let folder = "";
  beforeAll(() => { folder = mkdtempSync(join(tmpdir(), "cover-plan-test-")); });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const renderer = () => {
    const { assets, pins } = quickAssets(folder);
    return openCoverRenderer(assets, pins);
  };

  it.each([
    ["the full-size book", () => book(fullBookDays())],
    ["a 20-day book", () => book(days(20, 1))],
    ["a book of 12 days of 6 topics", () => book(days(12, 6))],
    ["the longest book, 58 days of a sheet", () => book(days(58, 1))],
    ["the full-size book with page numbers from 1001", () => book(fullBookDays().map((d) => ({ ...d, pages: d.pages.map((p) => p + 1000) })))],
  ])("draws the plan of %s with every day on its pages", async (_, make) => {
    const m = make();
    const drawn = await (await renderer()).render(m);
    expect(drawn.problems).toEqual([]);
    const layout = planLayout(m.plan);
    // Each page of the plan reports its bottom, inside the page.
    expect(drawn.fits.filter((f) => f.name === "plan" || f.name === "plan-more")).toHaveLength(new Set([...layout.tables.map((_, i) => i + 2), layout.steps]).size);
  }, 120_000);

  it("draws the cover of a Level 5 book the native publisher saved, with Fractions under the book number", async () => {
    const native = nativeSavedInput();
    const facts = storedCoverFacts(native.saved, { snapshotId: native.snapshotId, snapshotHash: native.snapshotHash, inputHash: native.inputHash, pagesPerDay: native.pagesPerDay });
    if (!facts.ok) throw new Error(facts.reason);
    const m = coverModel({ child: "Ava", book: 1, levelName: facts.levelName, days: facts.days });
    expect(m.front).toMatchObject({ headline: { lead: "Level ", mark: "5" }, book: "Book 1", topic: "Fractions" });
    const drawn = await (await renderer()).render(m);
    expect(drawn.problems).toEqual([]);
    expect(drawn.pdf.length).toBeGreaterThan(0);
  }, 120_000);

  it("wraps a long name at its hyphens or dashes in the box, and prints accented names", async () => {
    const r = await renderer();
    const long = "Maximiliana-Rose-Wolfeschlegelsteinhausen";
    expect(long).toHaveLength(41);
    for (const child of [long.slice(0, 40), "Maximiliana–Rose–Wolfeschlegelsteinhausenbergerdorff", "Zoé Iñaki-Jürgen François"]) {
      const drawn = await r.render(book(days(10, 4), child));
      expect([child, drawn.problems]).toEqual([child, []]);
    }
  }, 120_000);

  it("refuses a name it cannot print before it draws anything", async () => {
    const drawn = await (await renderer()).render(book(days(10, 4), "李明"));
    expect(drawn.pdf).toHaveLength(0);
    expect(drawn.problems).toEqual([expect.stringMatching(/^The cover font cannot print some letters of this name: /)]);
  }, 60_000);
});
