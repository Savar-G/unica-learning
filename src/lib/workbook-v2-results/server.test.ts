import { describe, expect, it, vi } from "vitest";
import type { FirstTry } from "@/lib/workbook-v2/results/sheet-results";
import { fakeBookSupabase, seedRows, type SeedFamily, type SeedSheet } from "./book-store.fixtures";
import { readV2StruggleList, rebuildV2SheetResults } from "./server";
import type { BookItemRow } from "./types";

vi.mock("server-only", () => ({}));

const LEVEL = "level-three";
const REPEATED = "repeated";
const UNSCANNED = "started-unscanned";
const MASTERED = "first-try";
const OTHER_LEVEL_SHEET = "other-level-sheet";
const REV = "abcdefabcdefabcdefabcdefabcd";
const sheet = (sheetId: string, attempt: number, reason: SeedSheet["reason"], ...shapes: string[]): SeedSheet =>
  ({ sheetId, attempt, reason, items: 10, shapes });

function effectiveRow(item: BookItemRow, id: string, result: FirstTry | null, reviewed = false) {
  const identity = { workbookId: item.workbookId, printedRevision: item.printedRevision, pageId: item.pageId, itemId: `v2:${item.itemId}` };
  const teaching = { version: 2, sheetId: item.sheetId, attempt: item.attempt };
  const certainty = result === null || reviewed ? "not-read" : "certain";
  const text = result === null || reviewed ? null : result === "blank" ? "" : "5";
  return {
    id, expected: { identity, teaching }, original_event: null, event_id: null, evidence_at: "2026-12-01T00:00:00Z", model: null, prompt: null,
    observation: {
      identity, teaching, version: 1, resultVersion: reviewed ? 2 : 1, actor: reviewed ? "admin" : "system", result, certainty,
      state: reviewed ? "parent-checked" : result === null ? "pending" : "scored", method: reviewed ? "parent" : "code",
      readAnswerText: text, mastery: { eligible: true }, regions: [{ regionId: "box", text, value: text, certainty, result: reviewed ? null : result }],
    },
  };
}

async function history() {
  const fake = fakeBookSupabase();
  const parentId = "synthetic-parent";
  const childId = "synthetic-child";
  const otherChildId = "synthetic-sibling";
  const level = { id: LEVEL, display_name: "3", config: {} as Record<string, unknown> };
  fake.bankLevels = [level, { id: "other-level", display_name: "2", config: {} }];
  fake.bankSheets = [REPEATED, UNSCANNED, MASTERED].map((sheet_id) => ({ sheet_id, level_id: LEVEL }));
  fake.bankSheets.push({ sheet_id: OTHER_LEVEL_SHEET, level_id: "other-level" });
  const makeBook = (number: number, ...sheets: SeedSheet[]) => ({ workbookId: `book-${number}`, number, levels: [3], printedRevision: REV, sheets });
  const family: SeedFamily = { parentId, childId, books: [
    makeBook(1, sheet(REPEATED, 1, "new", "divide", "needs-team"), sheet(UNSCANNED, 1, "new"), sheet(MASTERED, 1, "new", "divide", "needs-team")),
    makeBook(2, sheet(REPEATED, 2, null, "divide", "needs-team"), sheet(UNSCANNED, 2, "unscanned", "divide", "b2")),
    makeBook(3, sheet(REPEATED, 3, "repeat", "a3", "a3", "needs-team"), sheet(UNSCANNED, 3, "repeat", "b3", "b3")),
    makeBook(4, sheet(REPEATED, 2, "repeat", "divide", "needs-team")),
    { ...makeBook(5, sheet(OTHER_LEVEL_SHEET, 1, "new", "divide", "needs-team")), levels: [2] },
  ] };
  const sibling = { parentId, childId: otherChildId, books: [{ ...makeBook(1, sheet(REPEATED, 1, "new", "divide")), workbookId: "sibling-book" }] };
  await fake.seeder.seed(family);
  await fake.seeder.seed(sibling);

  const rows = family.books.flatMap((book) => seedRows(family, book).items);
  const firstTry = (item: typeof rows[number]): FirstTry | null => {
    if (item.sheetId === UNSCANNED && item.attempt === 1) return null;
    if (item.sheetId === REPEATED && item.attempt === 3 && item.itemId.endsWith("/front/3")) return null;
    if (item.sheetId === UNSCANNED && item.attempt === 2 && item.itemId.endsWith("/front/1")) return "blank";
    return item.sheetId !== MASTERED && item.itemId.includes("/front/") && item.questionNumber <= 2 ? "wrong" : "right";
  };
  const observations = rows.map((item, i) => effectiveRow(item, String(i + 1).padStart(5, "0"), firstTry(item)));
  const siblingMark = effectiveRow(seedRows(sibling, sibling.books[0]).items[0], "00001", "wrong");
  let childVersion = 1;
  let copies: ReturnType<typeof effectiveRow>[] = [];
  fake.markingCommand = ({ p_action, p_parent, p_data }) => {
    expect(p_parent).toEqual(parentId);
    if (p_action === "revision") return childVersion;
    expect(p_action).toEqual("effective");
    const marks = p_data.child === childId ? [...observations, ...copies] : p_data.child === otherChildId ? [siblingMark] : [];
    return marks.filter((row) => row.id > (p_data.after ?? "")).slice(0, 100);
  };
  const read = () => readV2StruggleList(fake.db, childId, LEVEL);
  const rebuild = async () => expect(await rebuildV2SheetResults(fake.db, childId)).toMatchObject({ status: "written", written: 8, problems: [] });
  const reviewUnreadable = () => {
    const index = observations.findIndex((row) => row.observation.result === null && row.expected.teaching.sheetId === REPEATED);
    observations[index] = effectiveRow(rows[index], observations[index].id, "wrong", true);
    childVersion++;
  };
  const addUntrustedEvidence = () => {
    const wrong = observations.find((row) => row.observation.result === "wrong")!;
    const pending = rows.find((item) => item.sheetId === REPEATED && item.attempt === 3 && item.shape === "needs-team")!;
    copies = [
      { ...wrong, id: "90001" },
      effectiveRow({ ...pending, printedRevision: "0".repeat(28) }, "90002", "wrong"),
      effectiveRow({ ...pending, pageId: "different-page" }, "90003", "wrong"),
      effectiveRow({ ...pending, attempt: 4 }, "90004", "wrong"),
    ];
  };
  await rebuild();
  return { fake, level, read, rebuild, reviewUnreadable, addUntrustedEvidence };
}

describe("the server's current-level struggle list", () => {
  it("reads first tries from several books and counts each issued attempt and printed question once", async () => {
    const { fake, read, addUntrustedEvidence } = await history();
    addUntrustedEvidence();
    const start = fake.calls.length;
    expect(await read()).toEqual({
      sheets: [{ sheetId: REPEATED, repeatCount: 2, attempts: [
        { workbookId: "book-1", attempt: 1, reason: "new", result: "repeat" },
        { workbookId: "book-2", attempt: 2, reason: "repeat", result: "repeat" },
        { workbookId: "book-3", attempt: 3, reason: "repeat", result: "repeat" },
      ] }],
      items: [{ shape: "divide", wrongCount: 3 }],
      sheetsFailedAtLeastThreeTimes: 1,
    });
    expect(fake.calls.slice(start).filter((call) => call.startsWith("POST ")).every((call) => call.startsWith("POST /rest/v1/rpc/scan_marking_command?"))).toBe(true);
  });

  it("uses the level thresholds and keeps the three-fail count independent", async () => {
    const { level, read } = await history();
    level.config = { struggle: { sheetRepeats: 3, itemWrongAnswers: 4 } };
    expect(await read()).toEqual({ sheets: [], items: [], sheetsFailedAtLeastThreeTimes: 1 });
    level.config = { struggle: { sheetRepeats: 1, itemWrongAnswers: 2 } };
    const result = await read();
    expect(result.sheets.map(({ sheetId, repeatCount, attempts }) => [sheetId, repeatCount, attempts.map((attempt) => attempt.reason)])).toEqual([
      [REPEATED, 2, ["new", "repeat", "repeat"]], [UNSCANNED, 1, ["new", "unscanned", "repeat"]],
    ]);
    expect(result.items).toContainEqual({ shape: "needs-team", wrongCount: 2 });
    expect(result.sheetsFailedAtLeastThreeTimes).toBe(1);
  });

  it("uses the next effective first try after the team resolves an unreadable mark", async () => {
    const { read, rebuild, reviewUnreadable } = await history();
    expect((await read()).items).toEqual([{ shape: "divide", wrongCount: 3 }]);
    reviewUnreadable();
    await expect(read()).rejects.toThrow(/sheet results are pending/);
    await rebuild();
    expect((await read()).items).toEqual([{ shape: "divide", wrongCount: 3 }, { shape: "needs-team", wrongCount: 3 }]);
  });

  it("rejects mixed revisions when a mark changes during the read", async () => {
    const { fake, read, reviewUnreadable } = await history();
    fake.onRequest = (_method, path) => {
      if (path === "/rest/v1/workbook_item_answers") reviewUnreadable();
    };
    await expect(read()).rejects.toThrow(/marks changed during read/);
  });

  it.each(["bank_levels", "bank_sheets", "workbooks", "workbook_sheets", "child_sheet_results", "workbook_item_answers", "rpc/scan_marking_command"])("propagates a failed %s read", async (relation) => {
    const { fake, read } = await history();
    fake.onRequest = (_method, path) => {
      if (path === `/rest/v1/${relation}`) return Response.json({ message: "fixture read failure" }, { status: 403 });
    };
    await expect(read()).rejects.toThrow();
  });

  it("refuses invalid level settings and distinguishes an empty history from a read failure", async () => {
    const { fake, level, read } = await history();
    expect(await readV2StruggleList(fake.db, "no-books", LEVEL)).toEqual({ sheets: [], items: [], sheetsFailedAtLeastThreeTimes: 0 });
    level.config = { struggle: { sheetRepeats: 0 } };
    await expect(read()).rejects.toThrow(/sheetRepeats must be a positive whole number/);
  });
});
