import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { commentProblem, COMMENT_MOST_CHARS, type NewComment } from "./comments";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";

// Comments on one revision of a sheet, in the memory store that keeps the rules of the database trigger.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const comment = (over: Partial<NewComment> = {}): NewComment => ({
  level_id: SYNTH_LEVEL, sheet_id: SYNTH_SHEETS.columns, revision: 1, seed: null, side: null, author: "Savar", body: "The carry box is tight.", ...over,
});

describe("the comment store", () => {
  it("adds a comment on the current revision and keeps it after the sheet changes", async () => {
    expect(await world.comments.addComment(comment({ seed: 2, side: "back" }))).toMatchObject({ ok: true, comment: { id: 1, revision: 1, seed: 2, side: "back", resolved: null } });
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => { (c.front as { instruction: string }).instruction = "Multiply."; });
    expect(await world.comments.addComment(comment({ revision: 2, body: "Better." }))).toMatchObject({ ok: true });
    expect((await world.comments.readComments(SYNTH_SHEETS.columns)).map((c) => c.revision)).toEqual([1, 2]);
  });

  it("refuses a comment on an old revision, on another level, or on an unknown sheet", async () => {
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => { (c.front as { instruction: string }).instruction = "Multiply."; });
    expect(await world.comments.addComment(comment())).toEqual({ ok: false, problem: `bank sheet "${SYNTH_SHEETS.columns}" is at revision 2, not revision 1: reload the sheet and comment again` });
    expect((await world.comments.addComment(comment({ revision: 2, level_id: "level-3" }))).ok).toBe(false);
    expect((await world.comments.addComment(comment({ sheet_id: "synth-review-missing" }))).ok).toBe(false);
    expect(world.comments.rows).toEqual([]);
  });

  it("resolves a comment once, and counts the open ones of each sheet", async () => {
    await world.comments.addComment(comment());
    await world.comments.addComment(comment());
    await world.comments.addComment(comment({ sheet_id: SYNTH_SHEETS.bars }));
    expect(await world.comments.resolveComment(SYNTH_SHEETS.columns, 1, "Cedric")).toMatchObject({ ok: true, resolved: { by: "Cedric" } });
    expect(await world.comments.resolveComment(SYNTH_SHEETS.columns, 1, "Savar")).toEqual({ ok: false, problem: "That comment is resolved already." });
    expect(await world.comments.resolveComment(SYNTH_SHEETS.bars, 2, "Savar")).toEqual({ ok: false, problem: "That comment is not on this sheet." });
    expect(Object.fromEntries(await world.comments.openCounts(SYNTH_LEVEL))).toEqual({ [SYNTH_SHEETS.columns]: 1, [SYNTH_SHEETS.bars]: 1 });
  });
});

describe("commentProblem", () => {
  it("refuses a blank body and a body past the limit, and takes any other", () => {
    fc.assert(fc.property(fc.string({ unit: fc.constantFrom(" ", "\n", "\t") }), (blank) => {
      expect(commentProblem(comment({ body: blank }))).toBe("Write the comment first.");
    }));
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: COMMENT_MOST_CHARS, unit: "grapheme-ascii" }).filter((s) => s.trim() !== ""), (body) => {
      expect(commentProblem(comment({ body }))).toBeNull();
    }));
    expect(commentProblem(comment({ body: "x".repeat(COMMENT_MOST_CHARS + 1) }))).toBe("A comment has 4,000 characters at most.");
  });
});
