import { createClient } from "@supabase/supabase-js";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { commentProblem, COMMENT_MOST_CHARS, supabaseCommentStore, type CommentDraft, type NewComment } from "./comments";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const comment = (over: Partial<CommentDraft> = {}): NewComment => ({
  level_id: SYNTH_LEVEL, sheet_id: SYNTH_SHEETS.columns, revision: 1, seed: null, side: null, author: "Savar", body: "The carry box is tight.", ...over,
} as NewComment);
const draft = (over: Partial<CommentDraft> = {}): CommentDraft => ({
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
    await expect(world.comments.addComment(comment({ revision: 2, seed: 2 }))).rejects.toThrow("bank_sheet_comments_place_check");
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

describe("the Supabase comment store", () => {
  const fakeDb = (count: number) => {
    const rows = Array.from({ length: count }, (_, i) => ({
      id: i + 1, level_id: SYNTH_LEVEL, sheet_id: SYNTH_SHEETS.columns, revision: 1, seed: null, side: null, author: "Savar", body: `Comment ${i + 1}`,
      created_at: "2026-12-05T12:00:00.000Z", bank_sheet_comment_resolutions: i === 0 ? { resolved_by: "Cedric", resolved_at: "2026-12-05T12:01:00.000Z" } : null,
    }));
    const fetch = async (input: string | URL | Request): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname !== "/rest/v1/bank_sheet_comments") throw new Error(`${url.pathname} is not modelled`);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return Response.json(rows.slice(offset, offset + Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000)));
    };
    return createClient<Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch } });
  };

  it("reads every comment of a sheet past the row cap, so the newest shows and agrees with the open count", async () => {
    const store = supabaseCommentStore(fakeDb(1001));
    const comments = await store.readComments(SYNTH_SHEETS.columns);
    expect(comments).toHaveLength(1001);
    expect(comments.at(-1)).toMatchObject({ id: 1001, body: "Comment 1001", resolved: null });
    expect(comments.filter((c) => c.resolved === null)).toHaveLength((await store.openCounts(SYNTH_LEVEL)).get(SYNTH_SHEETS.columns)!);
  });
});

describe("commentProblem", () => {
  it("refuses a seed with no side and a side with no seed", () => {
    for (const place of [{ seed: 2 as const, side: null }, { seed: null, side: "front" as const }]) {
      expect(commentProblem(draft(place))).toBe("A comment names a seed and a side together, or neither.");
    }
    expect(commentProblem(comment({ seed: 3, side: "back" }))).toBeNull();
  });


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
