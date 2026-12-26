import { describe, expect, it } from "vitest";
import { readTestBooklet } from "@/lib/workbook-v2/assemble/level-config";
import { position } from "@/lib/workbook-v2/assemble/position";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { DEFAULT_NEXT_BOOK_POLICY } from "./next-book-policy";
import { planPace, preparePace } from "./pace-plan";

describe("the Workbook 1 pace", () => {
  it.each([["3", 9], ["4", 9], ["5", 10], ["6", 9]] as const)("starts Level %s at %i pages a day", (level, pagesPerDay) => {
    expect(DEFAULT_NEXT_BOOK_POLICY.levelConfig(level)?.pagesPerDay).toBe(pagesPerDay);
  });

  it.each([["fewer", 8, [40]], ["more", 12, [30, 30]]] as const)("schedules %s Level 5 pages at %i pages a day", async (choice, pagesPerDay, sheetCounts) => {
    const snapshot = inventedNewRulesLevelFive();
    const bank = validateSnapshot(snapshot);
    const levelConfig = DEFAULT_NEXT_BOOK_POLICY.levelConfig("5");
    const range = DEFAULT_NEXT_BOOK_POLICY.paceRange("5");
    if (!bank.ok || !levelConfig || !range) throw new Error("Expected the Level 5 bank and pace settings");
    const childId = "22222222-2222-4222-8222-222222222222";
    const start = position({ childId, startSheetId: snapshot.sheets[0].id }, [], [], [], bank.snapshot);
    if ("problems" in start) throw new Error(start.problems.join("\n"));
    const request = preparePace({ snapshot, childId, position: start, levelConfig, paceChoice: { choice, range },
      requestKey: "level-five-first", secondRequestKey: "level-five-first-second-volume",
      minimumReadDays: DEFAULT_NEXT_BOOK_POLICY.minimumReadDays, estimateMinutesPerPage: DEFAULT_NEXT_BOOK_POLICY.estimateMinutesPerPage });
    if (!request.ok) throw new Error(request.problems.join("\n"));
    const planned = await planPace(request.request, async () => ({ priorPaces: [], readDays: [] }));
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    expect(planned.request.map(book => book.pagesPerDay)).toEqual(sheetCounts.map(() => pagesPerDay));
    expect(planned.request.map(book => book.sheets.length)).toEqual(sheetCounts);
  });
});

describe("the level test numbers of the next-book policy (UNI-254, D-392)", () => {
  it("passes the level test at the level's sheet mastery bar: 90% at Levels 1 to 6, 80% from Level 7, Calc 1 and Calc 2", () => {
    const passOf = (name: string) => {
      const config = DEFAULT_NEXT_BOOK_POLICY.levelConfig(name);
      const read = config && readTestBooklet(config);
      return read && read.ok ? read.booklet.passPercent : null;
    };
    expect(["1", "3", "6", "7", "10", "12", "Calc 1", "Calc 2"].map(passOf)).toEqual([90, 90, 90, 80, 80, 80, 80, 80]);
  });

  it("gives every level with a pace a booklet of 20 pages and 5 questions a topic until the founders decide them", () => {
    const config = DEFAULT_NEXT_BOOK_POLICY.levelConfig("8");
    expect(config && readTestBooklet(config)).toEqual({ ok: true, booklet: { pages: 20, itemsPerTopic: 5, passPercent: 80 } });
  });
});
