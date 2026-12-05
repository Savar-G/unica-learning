import { beforeEach, describe, expect, it } from "vitest";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { approvalProblems, reviewItem } from "@/lib/workbook-v2-bank/reviews";
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { fakeBankSupabase } from "@/lib/workbook-v2-bank/store.fixtures";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { applyReviewAction, parseReviewAction } from "./actions";
import { addToday, editQuestions, reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, syntheticTopic, type ReviewWorld } from "./review.fixtures";

// The writes of the review page: the body is checked first, then every write names the revision the page showed.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const apply = (body: unknown, sheetId: string = SYNTH_SHEETS.columns, actor = "Savar", bank: BankStore = world.bank) => {
  const parsed = parseReviewAction(body);
  if (!parsed.ok) throw new Error(parsed.error);
  return applyReviewAction({ ...world, bank }, sheetId, parsed.action, actor);
};
/** The inputs hash of the pages that the page shows now. */
const shown = async (sheetId: string = SYNTH_SHEETS.columns, bank: BankStore = world.bank) => sheetInputsOf(await bank.readLevel(SYNTH_LEVEL))(sheetId)!;
const HASH = "a".repeat(64);

describe("parseReviewAction", () => {
  it.each([
    [null, "The request is not a review action."],
    [{ action: "delete" }, "The request is not a review action."],
    [{ action: "comment", revision: 0, body: "x" }, "The comment names the revision it was written on."],
    [{ action: "comment", revision: 1, body: 7 }, "Write the comment first."],
    [{ action: "comment", revision: 1, body: "x", seed: 4 }, "A comment names seed 1, 2 or 3, or no seed."],
    [{ action: "comment", revision: 1, body: "x", side: "middle" }, "A comment names the front or the back, or no side."],
    [{ action: "comment", revision: 1, body: "x", author: "Someone else" }, "The comment has unknown fields."],
    [{ action: "comment", revision: 1, body: "x", seed: 2 }, "A comment names a seed and a side together, or neither."],
    [{ action: "comment", revision: 1, body: "x", side: "front" }, "A comment names a seed and a side together, or neither."],
    [{ action: "decide", revision: 1, decision: "approved" }, "The decision names the pages it is for: reload the sheet."],
    [{ action: "decide", revision: 1, inputs: "abc", decision: "approved" }, "The decision names the pages it is for: reload the sheet."],
    [{ action: "resolve", commentId: 1.5 }, "The resolve names a comment."],
    [{ action: "decide", revision: 1, inputs: HASH, decision: "maybe" }, "A decision is approve, ask for changes or reject."],
    [{ action: "decide", revision: 1, inputs: HASH, decision: "approved", reviewer: "Cedric" }, "The decision has unknown fields."],
    [{ action: "decide", revision: 1, inputs: HASH, decision: "rejected", note: "x".repeat(4001) }, "A note has 4,000 characters at most."],
  ])("refuses %j", (body, error) => {
    expect(parseReviewAction(body)).toEqual({ ok: false, error });
  });

  it("reads a comment with no seed or side, and a decision with a blank note as no note", () => {
    expect(parseReviewAction({ action: "comment", revision: 2, body: "Tight." })).toEqual({ ok: true, action: { action: "comment", revision: 2, body: "Tight.", seed: null, side: null } });
    expect(parseReviewAction({ action: "decide", revision: 2, inputs: HASH, decision: "changes_requested", note: "  " })).toEqual({ ok: true, action: { action: "decide", revision: 2, inputs: HASH, decision: "changes_requested", note: null } });
  });
});

describe("applyReviewAction", () => {
  it("records a comment, its resolve and a decision as the signed-in admin", async () => {
    expect(await apply({ action: "comment", revision: 1, body: " Move the bar label. ", seed: 1, side: "front" })).toEqual({ status: "done", detail: { commentId: 1 } });
    expect(world.comments.rows[0]).toMatchObject({ author: "Savar", body: "Move the bar label.", level_id: SYNTH_LEVEL });
    expect(await apply({ action: "resolve", commentId: 1 }, SYNTH_SHEETS.columns, "Cedric")).toEqual({ status: "done", detail: { commentId: 1 } });
    expect(await apply({ action: "decide", revision: 1, inputs: await shown(), decision: "changes_requested", note: "Fix the label." })).toMatchObject({ status: "done", detail: { decision: "changes_requested" } });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ item_key: SYNTH_SHEETS.columns, revision: 1, reviewer: "Savar", decision: "changes_requested", comment: "Fix the label." })]);
  });

  it("refuses a decision and a comment on a revision the sheet no longer has", async () => {
    const inputs = await shown();
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => { (c.front as { instruction: string }).instruction = "Multiply."; });
    expect(await apply({ action: "decide", revision: 1, inputs, decision: "approved" })).toMatchObject({ status: "refused", problem: expect.stringContaining("is at revision 2, not revision 1") });
    expect(await apply({ action: "comment", revision: 1, body: "old" })).toMatchObject({ status: "refused" });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("refuses a blank comment and answers unknown-sheet for a sheet no level has", async () => {
    expect(await apply({ action: "comment", revision: 1, body: "   " })).toEqual({ status: "refused", problem: "Write the comment first." });
    expect(await apply({ action: "decide", revision: 1, inputs: HASH, decision: "approved" }, "synth-review-missing")).toEqual({ status: "unknown-sheet" });
  });
});

// A sheet of word problems draws the level's questions, which have revisions of their own: an edit of a question keeps
// the sheet at revision 1 and changes its pages. The decision names the inputs hash of the pages shown.
describe.each([
  ["memory", async (): Promise<BankStore> => world.bank],
  ["Supabase (fake PostgREST)", async (): Promise<BankStore> => {
    const bank = supabaseBankStore(fakeBankSupabase().db);
    const imported = await importDraft(syntheticTopic(), bank);
    if (!imported.ok) throw new Error(imported.problems.join("; "));
    return bank;
  }],
])("a decision on the %s bank", (_name, makeBank) => {
  const stories = SYNTH_SHEETS.stories;
  const storyProblems = async (bank: BankStore) =>
    approvalProblems(await bank.readLevel(SYNTH_LEVEL), await bank.readReviews(SYNTH_LEVEL)).filter((p) => p.startsWith(`Sheet "${stories}"`));

  it("is refused when a word problem changed after the pages were shown, and records nothing", async () => {
    const bank = await makeBank();
    const inputs = await shown(stories, bank);
    await editQuestions(bank, addToday);
    expect((await bank.readLevel(SYNTH_LEVEL)).sheets.find((s) => s.sheet_id === stories)!.revision).toBe(1);
    expect(await shown(stories, bank)).not.toBe(inputs);
    expect(await apply({ action: "decide", revision: 1, inputs, decision: "approved" }, stories, "Savar", bank))
      .toMatchObject({ status: "refused", problem: expect.stringContaining("have changed since they were shown") });
    expect(await bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("keeps the hash with an approval, and the freeze check stops counting it once a word problem changes", async () => {
    const bank = await makeBank();
    const inputs = await shown(stories, bank);
    expect(await apply({ action: "decide", revision: 1, inputs, decision: "approved" }, stories, "Savar", bank)).toMatchObject({ status: "done" });
    expect(await bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ item_key: stories, revision: 1, decision: "approved", inputs_hash: inputs })]);
    expect(await storyProblems(bank)).toEqual([]);

    await editQuestions(bank, addToday);
    expect(await storyProblems(bank)).toEqual([
      `Sheet "${stories}" (revision 1) was approved by Savar on pages that have changed since (a word problem, scenario or region pack it draws from, or its level or topic): open the sheet again and decide.`,
    ]);
    // An approval of the pages as they are now counts again.
    expect(await apply({ action: "decide", revision: 1, inputs: await shown(stories, bank), decision: "approved" }, stories, "Cedric", bank)).toMatchObject({ status: "done" });
    expect(await storyProblems(bank)).toEqual([]);
  });

  it("is refused by reviewItem for an item that is not a sheet or a hash that is not 64 hex digits", async () => {
    const bank = await makeBank();
    const question = (await bank.readLevel(SYNTH_LEVEL)).questions[0];
    const base = { level_id: SYNTH_LEVEL, reviewer: "Savar", decision: "approved" as const, comment: null };
    const refused = { ok: false, problem: "Only a sheet's review names the hash of its pages, in 64 hex digits." };
    expect(await reviewItem(bank, { ...base, item_kind: "question", item_key: question.id, revision: question.revision, inputs_hash: HASH })).toEqual(refused);
    expect(await reviewItem(bank, { ...base, item_kind: "sheet", item_key: stories, revision: 1, inputs_hash: "A".repeat(64) })).toEqual(refused);
  });
});
