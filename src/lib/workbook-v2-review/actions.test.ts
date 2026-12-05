import { beforeEach, describe, expect, it } from "vitest";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { applyReviewAction, parseReviewAction } from "./actions";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";

// The writes of the review page: the body is checked first, then every write names the revision the page showed.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const apply = (body: unknown, sheetId: string = SYNTH_SHEETS.columns, actor = "Savar") => {
  const parsed = parseReviewAction(body);
  if (!parsed.ok) throw new Error(parsed.error);
  return applyReviewAction(world, sheetId, parsed.action, actor);
};

describe("parseReviewAction", () => {
  it.each([
    [null, "The request is not a review action."],
    [{ action: "delete" }, "The request is not a review action."],
    [{ action: "comment", revision: 0, body: "x" }, "The comment names the revision it was written on."],
    [{ action: "comment", revision: 1, body: 7 }, "Write the comment first."],
    [{ action: "comment", revision: 1, body: "x", seed: 4 }, "A comment names seed 1, 2 or 3, or no seed."],
    [{ action: "comment", revision: 1, body: "x", side: "middle" }, "A comment names the front or the back, or no side."],
    [{ action: "comment", revision: 1, body: "x", author: "Someone else" }, "The comment has unknown fields."],
    [{ action: "resolve", commentId: 1.5 }, "The resolve names a comment."],
    [{ action: "decide", revision: 1, decision: "maybe" }, "A decision is approve, ask for changes or reject."],
    [{ action: "decide", revision: 1, decision: "approved", reviewer: "Cedric" }, "The decision has unknown fields."],
    [{ action: "decide", revision: 1, decision: "rejected", note: "x".repeat(4001) }, "A note has 4,000 characters at most."],
  ])("refuses %j", (body, error) => {
    expect(parseReviewAction(body)).toEqual({ ok: false, error });
  });

  it("reads a comment with no seed or side, and a decision with a blank note as no note", () => {
    expect(parseReviewAction({ action: "comment", revision: 2, body: "Tight." })).toEqual({ ok: true, action: { action: "comment", revision: 2, body: "Tight.", seed: null, side: null } });
    expect(parseReviewAction({ action: "decide", revision: 2, decision: "changes_requested", note: "  " })).toEqual({ ok: true, action: { action: "decide", revision: 2, decision: "changes_requested", note: null } });
  });
});

describe("applyReviewAction", () => {
  it("records a comment, its resolve and a decision as the signed-in admin", async () => {
    expect(await apply({ action: "comment", revision: 1, body: " Move the bar label. ", seed: 1, side: "front" })).toEqual({ status: "done", detail: { commentId: 1 } });
    expect(world.comments.rows[0]).toMatchObject({ author: "Savar", body: "Move the bar label.", level_id: SYNTH_LEVEL });
    expect(await apply({ action: "resolve", commentId: 1 }, SYNTH_SHEETS.columns, "Cedric")).toEqual({ status: "done", detail: { commentId: 1 } });
    expect(await apply({ action: "decide", revision: 1, decision: "changes_requested", note: "Fix the label." })).toMatchObject({ status: "done", detail: { decision: "changes_requested" } });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ item_key: SYNTH_SHEETS.columns, revision: 1, reviewer: "Savar", decision: "changes_requested", comment: "Fix the label." })]);
  });

  it("refuses a decision and a comment on a revision the sheet no longer has", async () => {
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => { (c.front as { instruction: string }).instruction = "Multiply."; });
    expect(await apply({ action: "decide", revision: 1, decision: "approved" })).toMatchObject({ status: "refused", problem: expect.stringContaining("is at revision 2, not revision 1") });
    expect(await apply({ action: "comment", revision: 1, body: "old" })).toMatchObject({ status: "refused" });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("refuses a blank comment and answers unknown-sheet for a sheet no level has", async () => {
    expect(await apply({ action: "comment", revision: 1, body: "   " })).toEqual({ status: "refused", problem: "Write the comment first." });
    expect(await apply({ action: "decide", revision: 1, decision: "approved" }, "synth-review-missing")).toEqual({ status: "unknown-sheet" });
  });
});
