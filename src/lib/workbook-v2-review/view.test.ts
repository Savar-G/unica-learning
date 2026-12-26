import { beforeEach, describe, expect, it, vi } from "vitest";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { reviewItem } from "@/lib/workbook-v2-bank/reviews";
import type { ReviewDecision, ReviewRow } from "@/lib/workbook-v2-bank/types";
import * as sheetInputs from "@/lib/workbook-v2-bank/sheet-inputs";
import { addToday, editQuestions, reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";
import { sheetList, sheetReviewView, sheetState } from "./view";

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const decide = (revision: number, decision: ReviewDecision, reviewer = "Savar") =>
  reviewItem(world.bank, { level_id: SYNTH_LEVEL, item_kind: "sheet", item_key: SYNTH_SHEETS.bars, revision, reviewer, decision, comment: decision === "approved" ? null : "Bars too thin." });
const view = async () => sheetReviewView(await world.bank.readLevel(SYNTH_LEVEL), SYNTH_SHEETS.bars, await world.bank.readReviews(SYNTH_LEVEL), await world.comments.readComments(SYNTH_SHEETS.bars));

describe("sheetReviewView", () => {
  it("names the sheet by level, topic code, place and pages", async () => {
    expect((await view())!.header).toEqual({
      levelId: SYNTH_LEVEL, levelName: "99", sheetId: SYNTH_SHEETS.bars, topicCode: "99-1", topicTitle: "Invented review topic",
      number: 2, firstPage: 3, revision: 1, retired: false, inputsHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it("takes the latest decision of the current revision as the state, and lists every decision newest first", async () => {
    expect((await view())!.state).toBe("not-reviewed");
    await decide(1, "changes_requested");
    await decide(1, "approved", "Cedric");
    expect((await view())!.state).toBe("approved");
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.bars, (c) => { (c.front as { instruction: string }).instruction = "Find the total."; });
    await decide(2, "rejected");
    const shown = (await view())!;
    expect(shown.state).toBe("rejected");
    expect(shown.history.map((h) => [h.revision, h.decision, h.reviewer, h.current])).toEqual([
      [2, "rejected", "Savar", true], [1, "approved", "Cedric", false], [1, "changes_requested", "Savar", false],
    ]);
    expect(shown.history[0].note).toBe("Bars too thin.");
  });

  it("shows open comments first, marks comments of earlier revisions, and counts the open ones", async () => {
    const add = (revision: number, body: string) => world.comments.addComment({ level_id: SYNTH_LEVEL, sheet_id: SYNTH_SHEETS.bars, revision, seed: null, side: null, author: "Savar", body });
    await add(1, "first");
    await add(1, "second");
    await world.comments.resolveComment(SYNTH_SHEETS.bars, 1, "Cedric");
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.bars, (c) => { (c.front as { instruction: string }).instruction = "Find the total."; });
    await add(2, "third");
    const shown = (await view())!;
    expect(shown.comments.map((c) => [c.body, c.older, c.resolved !== null])).toEqual([["third", false, false], ["second", true, false], ["first", true, true]]);
    expect(shown.openComments).toBe(2);
  });

  it("is null for a sheet the level does not have", async () => {
    expect(sheetReviewView(await world.bank.readLevel(SYNTH_LEVEL), "synth-review-missing", [], [])).toBeNull();
  });
});

describe("sheet approval hashes", () => {
  const { bars, columns, stories } = SYNTH_SHEETS;
  const approval: ReviewRow = {
    id: 1, level_id: SYNTH_LEVEL, item_kind: "sheet", item_key: bars, revision: 1, decision: "approved",
    reviewer: "Savar", comment: null, created_at: "2026-12-01T00:00:00Z", inputs_hash: "a".repeat(64),
  };

  it("skips hash lookups for superseded decisions, other revisions and approvals without a hash", async ({ onTestFinished }) => {
    const rows = await world.bank.readLevel(SYNTH_LEVEL);
    rows.sheets.find((s) => s.sheet_id === stories)!.revision = 2;
    const inputsOf = vi.fn(sheetInputs.acceptedInputsOf(rows));
    const spy = vi.spyOn(sheetInputs, "acceptedInputsOf").mockReturnValue(inputsOf);
    onTestFinished(() => spy.mockRestore());
    const reviews: ReviewRow[] = [
      approval, { ...approval, id: 2, decision: "changes_requested" },
      { ...approval, id: 3, item_key: columns, inputs_hash: null },
      { ...approval, id: 4, item_key: stories },
      { ...approval, id: 5, item_key: stories, revision: 2, item_kind: "question" },
    ];
    expect(sheetList(rows, reviews, new Map()).map((s) => s.state)).toEqual(["approved", "changes_requested", "not-reviewed"]);
    const shown = sheetReviewView(rows, bars, reviews, [])!;
    expect(shown.state).toBe("changes_requested");
    expect(shown.header.inputsHash).toBe(sheetInputs.sheetInputsOf(rows)(bars));
    expect(inputsOf).not.toHaveBeenCalled();
  });

  it("accepts a legacy story hash in the review and list while showing the current hash in the header", async () => {
    const rows = await world.bank.readLevel(SYNTH_LEVEL);
    rows.questions.push({ ...rows.questions[0], id: "unused", position: rows.questions.length });
    const [current, legacy] = sheetInputs.acceptedInputsOf(rows)(stories);
    expect(legacy).toBeDefined();
    const reviews = [{ ...approval, item_key: stories, inputs_hash: legacy }];
    expect(sheetState({ sheet_id: stories, revision: 1 }, reviews, sheetInputs.sheetInputsOf(rows))).toBe("stale");
    const shown = sheetReviewView(rows, stories, reviews, [])!;
    expect(shown.header.inputsHash).toBe(current);
    expect(shown.state).toBe("approved");
    expect(sheetList(rows, reviews, new Map()).find((s) => s.sheetId === stories)?.state).toBe("approved");
  });

  it("treats missing inputs as stale and propagates errors when checking a page approval", () => {
    const sheet = { sheet_id: bars, revision: 1 };
    expect(sheetState(sheet, [approval], () => null)).toBe("stale");
    expect(sheetState(sheet, [approval], () => [])).toBe("stale");
    expect(() => sheetState(sheet, [approval], () => { throw new Error("unreadable snapshot"); })).toThrow("unreadable snapshot");
  });

  it("shows as needing a new review in the view and the list once a word problem changes, as the freeze counts it", async () => {
    const inputs_hash = sheetInputs.sheetInputsOf(await world.bank.readLevel(SYNTH_LEVEL))(stories);
    expect(await reviewItem(world.bank, { level_id: SYNTH_LEVEL, item_kind: "sheet", item_key: stories, revision: 1, reviewer: "Savar", decision: "approved", comment: null, inputs_hash, request_key: "0b6f6a52-1c1e-4c4f-9d43-5a0f2b7e9c11" })).toMatchObject({ ok: true });
    const states = async () => {
      const [rows, reviews] = [await world.bank.readLevel(SYNTH_LEVEL), await world.bank.readReviews(SYNTH_LEVEL)];
      return [sheetReviewView(rows, stories, reviews, [])!.state, sheetList(rows, reviews, new Map()).find((s) => s.sheetId === stories)!.state];
    };
    expect(await states()).toEqual(["approved", "approved"]);
    await editQuestions(world.bank, addToday);
    expect(await states()).toEqual(["stale", "stale"]);
  });
});

describe("sheetList", () => {
  it("lists the sheets in book order with their state and open comments", async () => {
    await decide(1, "approved");
    await world.comments.addComment({ level_id: SYNTH_LEVEL, sheet_id: SYNTH_SHEETS.stories, revision: 1, seed: 3, side: "front", author: "Savar", body: "Read aloud." });
    const list = sheetList(await world.bank.readLevel(SYNTH_LEVEL), await world.bank.readReviews(SYNTH_LEVEL), await world.comments.openCounts(SYNTH_LEVEL));
    expect(list.map((s) => [s.sheetId, s.topicCode, s.number, s.firstPage, s.state, s.openComments])).toEqual([
      [SYNTH_SHEETS.columns, "99-1", 1, 1, "not-reviewed", 0],
      [SYNTH_SHEETS.bars, "99-1", 2, 3, "approved", 0],
      [SYNTH_SHEETS.stories, "99-1", 3, 5, "not-reviewed", 1],
    ]);
  });
});
