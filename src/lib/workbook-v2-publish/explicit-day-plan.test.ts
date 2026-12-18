import { describe, expect, it } from "vitest";
import { planBook, wholeBookFindings } from "@/lib/workbook-v2/build/build-book";
import { bookInput, requestProblem } from "./input";
import { publishV2Book, resumeV2Book } from "./job";
import { preparePace, reservedPace } from "./pace-plan";
import { deps, memory, request, stopsBeforeUpload } from "./publish.fixtures";
import { readSavedInput } from "./replay";

const uneven = () => {
  const sheets = request().sheets.map((sheet, i) => ({ ...sheet, day: i === 0 ? 1 : 2, startsDay: i < 2 }));
  return request({ sheets, pagesPerDay: 4, dayPlan: [1, 3] });
};

describe("an explicit day plan from trusted server input", () => {
  it("preserves the given sheet order and prints each Time field on the front that starts its day", async () => {
    const { store, files } = memory();
    const job = deps(store, files);
    const input = uneven();
    const published = await publishV2Book(job, input);
    if (published.status !== "published") throw new Error(JSON.stringify(published));
    const { payload } = store.tables.books[0];
    expect(payload.sheets.map(({ sheetId }) => sheetId)).toEqual(input.sheets.map(({ sheetId }) => sheetId));
    expect(payload.workbook.pagesPerDay).toBe(4);
    expect(payload.workbook.printManifest.days).toEqual([{ day: 1, pages: [1, 2] }, { day: 2, pages: [3, 4, 5, 6, 7, 8] }]);
    expect(payload.pages.filter((page) => (page.printContract.captures?.length ?? 0) > 0)
      .map((page) => [page.number, page.printContract.layout?.side, page.printContract.pageOfDay]))
      .toEqual([[1, "front", 1], [3, "front", 1]]);
    expect(payload.timeLogs.map(({ day, pageNumber }) => [day, pageNumber])).toEqual([[1, 1], [2, 3]]);
    expect(store.tables.allocations[0].allocation.book.dayPlan).toEqual(input.dayPlan);
    const intent = preparePace({
      ...input, minimumReadDays: 2, estimateMinutesPerPage: () => 2,
      levelConfig: { pagesPerDay: 4, days: 2, masteryPercent: 90, minutesPerPage: 2 },
      position: { ok: true, childId: input.childId, queue: [], done: [], assumedPassed: [], teamNotices: [], mayaNudges: [] },
    });
    if (!intent.ok) throw new Error(intent.problems.join("\n"));
    const active = structuredClone(store.tables.allocations[0]);
    active.allocation.paceRequestHash = intent.request.paceRequestHash;
    expect(reservedPace(intent.request, active)).toMatchObject({ dayPlan: [1, 3], pagesPerDay: 4 });
    const bytes = await files.get(published.record.inputPath);
    if (!bytes) throw new Error("the saved input is missing");
    const saved = readSavedInput(JSON.parse(new TextDecoder().decode(bytes)));
    if (typeof saved === "string") throw new Error(saved);
    expect(saved.book.dayPlan).toEqual([1, 3]);
    const planned = planBook(saved);
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    expect(wholeBookFindings(planned, 4)).toEqual([]);
    expect(planned.inputHash).toBe(published.record.inputHash);
  });

  it("resumes the pinned plan after an interrupted upload and refuses a different plan on the same key", async () => {
    const { store, files } = memory();
    const job = deps(store, files);
    const input = uneven();
    await expect(publishV2Book({ ...job, files: stopsBeforeUpload(files, new Error("upload interrupted")) }, input))
      .rejects.toThrow("upload interrupted");
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books).toHaveLength(0);

    const changed = { ...input, dayPlan: [2, 2], sheets: request().sheets };
    await expect(publishV2Book(job, changed)).resolves.toEqual({ status: "invalid", problems: ["the request key was used for another book"] });
    const { childId, requestKey, snapshot } = input;
    await expect(resumeV2Book(job, { childId, requestKey, secondRequestKey: "unused-second-volume" }, snapshot))
      .resolves.toMatchObject({ status: "published" });
    expect(store.tables.allocations).toHaveLength(1);
    expect(store.tables.books[0].payload.sheets.map(({ day }) => day)).toEqual([1, 2, 2, 2]);
  });

  it.each([true, false])("keeps an explicit plan in the request identity even for identical sheets (first explicit: %s)", async (firstExplicit) => {
    const { store, files } = memory();
    const job = deps(store, files);
    const fixed = request({ pagesPerDay: 4 });
    const explicit = { ...fixed, dayPlan: [2, 2] };
    const [first, changed] = firstExplicit ? [explicit, fixed] : [fixed, explicit];

    await expect(publishV2Book(job, first)).resolves.toMatchObject({ status: "published" });
    await expect(publishV2Book(job, changed)).resolves.toEqual({ status: "invalid", problems: ["the request key was used for another book"] });
    expect(store.tables.allocations).toHaveLength(1);
  });

  it("requires the rounded full-book average instead of inferring the pace from the first day", () => {
    const input = uneven();
    const problem = "an explicit day plan requires pagesPerDay to be its rounded average of 4";
    expect(requestProblem({ ...input, pagesPerDay: undefined })).toBe(problem);
    expect(requestProblem({ ...input, pagesPerDay: 2 })).toBe(problem);
    const sheets = input.sheets.map((sheet, i) => ({ ...sheet, day: Math.min(i + 1, 3), startsDay: i < 3 }));
    expect(requestProblem({ ...input, sheets, dayPlan: [1, 1, 2], pagesPerDay: 3 })).toBeNull();
  });

  it.each([
    [[], "must list the number"],
    [[1, 0, 3], "needs 1 to 10 whole sheets"],
    [[1, 11], "needs 1 to 10 whole sheets"],
    [[1, 2], "covers 3 sheets but the book has 4"],
    [[2, 2], "sheet 2 does not match the first sheet of its day"],
  ] as const)("refuses an invalid or mismatched plan %j", async (dayPlan, problem) => {
    const { store, files } = memory();
    const job = deps(store, files);
    await expect(publishV2Book(job, { ...uneven(), dayPlan })).resolves.toMatchObject({
      status: "invalid", problems: [expect.stringContaining(problem)],
    });
    expect(store.tables.allocations).toHaveLength(0);
    expect(job.opened()).toBe(0);
  });

  it("checks snapshot order and rejects a changed marker in a saved explicit input", async () => {
    const { store, files } = memory();
    const input = uneven();
    const reversed = input.sheets.map((sheet, i) => ({ ...sheet, sheetId: input.sheets.at(-1 - i)!.sheetId }));
    await expect(publishV2Book(deps(store, files), { ...input, sheets: reversed })).resolves.toMatchObject({
      status: "invalid", problems: expect.arrayContaining([expect.stringContaining("later in the level")]),
    });
    expect(store.tables.allocations).toHaveLength(0);
    const book = bookInput(input, "test-book", Array.from({ length: 8 }, (_, i) => `qr-${i}`));
    book.sheets[1].startsDay = false;
    expect(planBook({ snapshot: input.snapshot, book })).toMatchObject({
      ok: false, problems: [expect.stringContaining("sheet 2 does not match the first sheet of its day")],
    });
  });

  it("preserves fixed-pace validation and the saved shape without an explicit plan", () => {
    const offPace = { ...uneven(), dayPlan: undefined };
    expect(requestProblem(offPace)).toContain("day 1 has 1 sheet");
    const fixed = request({ pagesPerDay: 4 });
    expect(requestProblem(fixed)).toBeNull();
    expect(bookInput(fixed, "test-book", [])).not.toHaveProperty("dayPlan");
    expect(requestProblem({ ...uneven(), volume: { days: 10, part: 1 } })).toContain("cannot be used with a split volume");
  });
});
