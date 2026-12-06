import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { approvalProblems, REQUEST_USED, reviewItem } from "@/lib/workbook-v2-bank/reviews";
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { fakeBankSupabase } from "@/lib/workbook-v2-bank/store.fixtures";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { applyReviewAction, ENGINE_CHANGED, parseReviewAction } from "./actions";
import { memoryKeyStore, requestKeyFor } from "./decision-text";
import { loadSheetReview } from "./load";
import { allPagesShown } from "./render-cache";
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
const KEY = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
/** A decision as the page sends it, with a new request key. */
const decide = (fields: Record<string, unknown>) => ({ action: "decide", request: randomUUID(), engine: ENGINE_VERSION, ...fields });
/** Opens the sheet as the page does: every page is drawn and stored, so it may be approved. */
const draw = async (sheetId: string = SYNTH_SHEETS.columns, bank: BankStore = world.bank) => {
  const loaded = await loadSheetReview({ ...world, bank }, sheetId);
  if (loaded.status !== "ok" || loaded.drawn.pages.length !== 6) throw new Error(`the pages of ${sheetId} were not drawn`);
};
const NOT_ALL_PAGES = "Not every page of this sheet was drawn and shown, so it cannot be approved. Reload the sheet, or ask for changes or reject it.";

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
    [{ action: "decide", revision: 1, inputs: HASH, decision: "rejected", note: "x".repeat(4001), request: KEY }, "A note has 4,000 characters at most."],
    [{ action: "decide", revision: 1, inputs: HASH, decision: "rejected" }, "The decision names the key of its request: reload the sheet."],
    [{ action: "decide", revision: 1, inputs: HASH, decision: "rejected", request: "KEY" }, "The decision names the key of its request: reload the sheet."],
    [{ action: "decide", revision: 1, inputs: HASH, decision: "rejected", request: KEY }, "The decision names the engine that drew the pages: reload the sheet."],
    // 2,001 emoji are 4,002 UTF-16 units: the count of reviewItem, so the note is refused here, not after the parse.
    [{ action: "decide", revision: 1, inputs: HASH, decision: "rejected", note: "\u{1F600}".repeat(2001), request: KEY, engine: ENGINE_VERSION }, "A note has 4,000 characters at most."],
  ])("refuses %j", (body, error) => {
    expect(parseReviewAction(body)).toEqual({ ok: false, error });
  });

  it("reads a comment with no seed or side, and a decision with a blank note as no note", () => {
    expect(parseReviewAction({ action: "comment", revision: 2, body: "Tight." })).toEqual({ ok: true, action: { action: "comment", revision: 2, body: "Tight.", seed: null, side: null } });
    expect(parseReviewAction({ action: "decide", revision: 2, inputs: HASH, decision: "changes_requested", note: "  ", request: KEY, engine: ENGINE_VERSION }))
      .toEqual({ ok: true, action: { action: "decide", revision: 2, inputs: HASH, decision: "changes_requested", note: null, request: KEY, engine: ENGINE_VERSION } });
  });
});

describe("applyReviewAction", () => {
  it("records a comment, its resolve and a decision as the signed-in admin", async () => {
    expect(await apply({ action: "comment", revision: 1, body: " Move the bar label. ", seed: 1, side: "front" })).toEqual({ status: "done", detail: { commentId: 1 } });
    expect(world.comments.rows[0]).toMatchObject({ author: "Savar", body: "Move the bar label.", level_id: SYNTH_LEVEL });
    expect(await apply({ action: "resolve", commentId: 1 }, SYNTH_SHEETS.columns, "Cedric")).toEqual({ status: "done", detail: { commentId: 1 } });
    expect(await apply(decide({ revision: 1, inputs: await shown(), decision: "changes_requested", note: "Fix the label." }))).toMatchObject({ status: "done", detail: { decision: "changes_requested" } });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ item_key: SYNTH_SHEETS.columns, revision: 1, reviewer: "Savar", decision: "changes_requested", comment: "Fix the label." })]);
  });

  it("refuses a decision and a comment on a revision the sheet no longer has", async () => {
    const inputs = await shown();
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (c) => { (c.front as { instruction: string }).instruction = "Multiply."; });
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }))).toMatchObject({ status: "refused", problem: expect.stringContaining("is at revision 2, not revision 1") });
    expect(await apply({ action: "comment", revision: 1, body: "old" })).toMatchObject({ status: "refused" });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("refuses a blank comment and answers unknown-sheet for a sheet no level has", async () => {
    expect(await apply({ action: "comment", revision: 1, body: "   " })).toEqual({ status: "refused", problem: "Write the comment first." });
    expect(await apply(decide({ revision: 1, inputs: HASH, decision: "approved" }), "synth-review-missing")).toEqual({ status: "unknown-sheet" });
  });

  it("refuses a decision on pages that another engine drew, even when every page of this engine is stored", async () => {
    const inputs = await shown();
    await draw();
    for (const decision of ["approved", "rejected"]) {
      expect(await apply(decide({ revision: 1, inputs, decision, engine: `${ENGINE_VERSION}-old` }))).toEqual({ status: "refused", problem: ENGINE_CHANGED });
    }
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([]);
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }))).toMatchObject({ status: "done", detail: { decision: "approved" } });
  });

  it("refuses an approval until every page is drawn and stored, and takes a request for changes or a rejection at once", async () => {
    const inputs = await shown();
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }))).toEqual({ status: "refused", problem: NOT_ALL_PAGES });
    expect(await apply(decide({ revision: 1, inputs, decision: "rejected" }))).toMatchObject({ status: "done" });
    await draw();
    // A storage error (as on the page that showed no image) refuses it too: the server never trusts the form.
    const broken = { ...world.cache, list: async () => { throw new Error("render cache list: storage is down"); } };
    const parsed = parseReviewAction(decide({ revision: 1, inputs, decision: "approved" }));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await applyReviewAction({ ...world, cache: broken }, SYNTH_SHEETS.columns, parsed.action, "Savar")).toEqual({ status: "refused", problem: NOT_ALL_PAGES });
    // One page missing from the cache.
    world.cache.files.delete([...world.cache.files.keys()].find((path) => path.endsWith("seed-3-back.png"))!);
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }))).toEqual({ status: "refused", problem: NOT_ALL_PAGES });
    await draw();
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }))).toMatchObject({ status: "done", detail: { decision: "approved" } });
    expect((await world.bank.readReviews(SYNTH_LEVEL)).map((r) => r.decision)).toEqual(["rejected", "approved"]);
  });

  it("refuses an approval when all six pages are stored but cannot be signed, as the page offers no Approve then", async () => {
    const inputs = await shown();
    await draw();
    const unsigned = { ...world, cache: { ...world.cache, links: async () => { throw new Error("render cache links: storage is down"); } } };
    const loaded = await loadSheetReview(unsigned, SYNTH_SHEETS.columns);
    expect(loaded.status === "ok" && allPagesShown(loaded.drawn)).toBe(false);
    const parsed = parseReviewAction(decide({ revision: 1, inputs, decision: "approved" }));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await applyReviewAction(unsigned, SYNTH_SHEETS.columns, parsed.action, "Savar")).toEqual({ status: "refused", problem: NOT_ALL_PAGES });
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("checks the pages on the same read of the level that the approval is saved with, so a later read cannot skip the check", async () => {
    // The level is named "98" on the first read and "99" on every later read; the approval is for the pages of "99".
    let reads = 0;
    const named = (rows: Awaited<ReturnType<BankStore["readLevel"]>>, name: string) => ({ ...rows, level: rows.level && { ...rows.level, display_name: name } });
    const shifting: BankStore = { ...world.bank, readLevel: async (id) => named(await world.bank.readLevel(id), ++reads === 1 ? "98" : "99") };
    const inputs = sheetInputsOf(named(await world.bank.readLevel(SYNTH_LEVEL), "99"))(SYNTH_SHEETS.columns)!;
    expect(inputs).not.toBe(sheetInputsOf(named(await world.bank.readLevel(SYNTH_LEVEL), "98"))(SYNTH_SHEETS.columns));
    let cacheCalls = 0;
    const counted = { ...world.cache, list: async (key: string) => { cacheCalls++; return world.cache.list(key); } };
    const parsed = parseReviewAction(decide({ revision: 1, inputs, decision: "approved" }));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await applyReviewAction({ ...world, bank: shifting, cache: counted }, SYNTH_SHEETS.columns, parsed.action, "Savar"))
      .toMatchObject({ status: "refused", problem: expect.stringContaining("have changed since they were shown") });
    expect(reads).toBe(1);
    expect(cacheCalls).toBe(0);
    expect(await world.bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });
});

// The page keeps the request key of a decision until it is saved, also across a reload (sessionStorage).
describe("requestKeyFor", () => {
  const ask = { revision: 1, inputs: HASH, engine: ENGINE_VERSION, decision: "approved" as const, note: null };
  let made = 0;
  const newKey = () => `key-${++made}`;

  it("gives the same key to the same decision until it is forgotten, and a new key to another decision", () => {
    const store = memoryKeyStore();
    const first = requestKeyFor(store, SYNTH_SHEETS.columns, ask, newKey);
    expect(requestKeyFor(memoryKeyStore(store), SYNTH_SHEETS.columns, ask, newKey)).toBe(first);
    expect(requestKeyFor(store, SYNTH_SHEETS.columns, { ...ask, note: "Seen." }, newKey)).not.toBe(first);
    expect(requestKeyFor(memoryKeyStore(store), SYNTH_SHEETS.columns, { ...ask, engine: `${ENGINE_VERSION}-next` }, newKey)).not.toBe(first);
    expect(requestKeyFor(store, SYNTH_SHEETS.bars, ask, newKey)).not.toBe(first);
    const again = requestKeyFor(store, SYNTH_SHEETS.columns, ask, newKey);
    store.removeItem(`sheet-review-request:${SYNTH_SHEETS.columns}`);
    expect(requestKeyFor(store, SYNTH_SHEETS.columns, ask, newKey)).not.toBe(again);
  });

  it("still gives a key when the storage throws or holds no JSON", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => undefined };
    expect(requestKeyFor(broken, SYNTH_SHEETS.columns, ask, () => KEY)).toBe(KEY);
    const store = memoryKeyStore();
    store.setItem(`sheet-review-request:${SYNTH_SHEETS.columns}`, "{");
    expect(requestKeyFor(store, SYNTH_SHEETS.columns, ask, () => KEY)).toBe(KEY);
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
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }), stories, "Savar", bank))
      .toMatchObject({ status: "refused", problem: expect.stringContaining("have changed since they were shown") });
    expect(await bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("keeps the hash with an approval, and the freeze check stops counting it once a word problem changes", async () => {
    const bank = await makeBank();
    const inputs = await shown(stories, bank);
    await draw(stories, bank);
    expect(await apply(decide({ revision: 1, inputs, decision: "approved" }), stories, "Savar", bank)).toMatchObject({ status: "done" });
    expect(await bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ item_key: stories, revision: 1, decision: "approved", inputs_hash: inputs })]);
    expect(await storyProblems(bank)).toEqual([]);

    await editQuestions(bank, addToday);
    expect(await storyProblems(bank)).toEqual([
      `Sheet "${stories}" (revision 1) was approved by Savar on pages that have changed since (a word problem, scenario or region pack it draws from, or its level or topic): open the sheet again and decide.`,
    ]);
    // An approval of the pages as they are now counts again.
    await draw(stories, bank);
    expect(await apply(decide({ revision: 1, inputs: await shown(stories, bank), decision: "approved" }), stories, "Cedric", bank)).toMatchObject({ status: "done" });
    expect(await storyProblems(bank)).toEqual([]);
  });

  it("is refused by reviewItem for an item that is not a sheet or a hash that is not 64 hex digits", async () => {
    const bank = await makeBank();
    const question = (await bank.readLevel(SYNTH_LEVEL)).questions[0];
    const base = { level_id: SYNTH_LEVEL, reviewer: "Savar", decision: "approved" as const, comment: null };
    const refused = { ok: false, problem: "Only a sheet's review names the hash of its pages, in 64 hex digits." };
    expect(await reviewItem(bank, { ...base, item_kind: "question", item_key: question.id, revision: question.revision, inputs_hash: HASH })).toEqual(refused);
    expect(await reviewItem(bank, { ...base, item_kind: "sheet", item_key: stories, revision: 1, inputs_hash: "A".repeat(64) })).toEqual(refused);
    expect(await reviewItem(bank, { ...base, item_kind: "sheet", item_key: stories, revision: 1, inputs_hash: await shown(stories, bank) }))
      .toEqual({ ok: false, problem: "A decision on the pages of a sheet names the key of its request." });
  });

  it("stores one decision for one request key, and answers the stored decision to a retry", async () => {
    const bank = await makeBank();
    const review = { level_id: SYNTH_LEVEL, item_kind: "sheet" as const, item_key: stories, revision: 1, reviewer: "Savar", decision: "approved" as const, comment: null, inputs_hash: await shown(stories, bank), request_key: KEY };
    const first = await reviewItem(bank, review);
    expect(first).toMatchObject({ ok: true, review: { decision: "approved", inputs_hash: review.inputs_hash } });
    expect(await reviewItem(bank, review)).toEqual(first);
    const refused = { ok: false, problem: REQUEST_USED };
    expect(await reviewItem(bank, { ...review, comment: "Another note." })).toEqual(refused);
    expect(await reviewItem(bank, { ...review, reviewer: "Cedric" })).toEqual(refused);
    expect(await reviewItem(bank, { ...review, decision: "rejected" })).toEqual(refused);
    // The pages change, and the same key comes with the hash of the new pages: it is not the stored decision.
    await editQuestions(bank, addToday);
    expect(await reviewItem(bank, { ...review, inputs_hash: await shown(stories, bank) })).toEqual(refused);
    expect(await bank.readReviews(SYNTH_LEVEL)).toHaveLength(1);
  });
});

// The Supabase bank over the fake PostgREST, with writes that run between the steps of a decision or of a read.
describe("a decision on the Supabase bank, with writes in between", () => {
  const stories = SYNTH_SHEETS.stories;
  const supabaseWorld = async () => {
    const fake = fakeBankSupabase();
    const bank = supabaseBankStore(fake.db);
    const imported = await importDraft(syntheticTopic(), bank);
    if (!imported.ok) throw new Error(imported.problems.join("; "));
    return { fake, bank };
  };
  const approval = async (bank: BankStore, request_key: string = randomUUID()) => ({
    level_id: SYNTH_LEVEL, item_kind: "sheet" as const, item_key: stories, revision: 1, reviewer: "Savar", decision: "approved" as const, comment: null,
    inputs_hash: await shown(stories, bank), request_key,
  });

  it("refuses an approval whose hash was checked before a word problem changed, also when the freeze check runs before its write", async () => {
    const { fake, bank } = await supabaseWorld();
    let freezeSaw: string[] = [];
    // The approval has passed its hash check and is about to write: an edit (the sheet stays at revision 1) and the
    // freeze check run first.
    fake.onRequest = async (call) => {
      if (!call.startsWith("POST /rest/v1/bank_sheet_decisions")) return;
      fake.onRequest = undefined;
      await editQuestions(bank, addToday);
      freezeSaw = approvalProblems(await bank.readLevel(SYNTH_LEVEL), await bank.readReviews(SYNTH_LEVEL)).filter((p) => p.startsWith(`Sheet "${stories}"`));
    };
    expect(await reviewItem(bank, await approval(bank))).toEqual({ ok: false, problem: expect.stringContaining(`changed after the pages of sheet "${stories}" were checked`) });
    expect(freezeSaw).toEqual([`Sheet "${stories}" (revision 1) is not approved.`]);
    expect(await bank.readReviews(SYNTH_LEVEL)).toEqual([]);
  });

  it("reads each review with its hash in one query, so a decision written during the read is never read as one without a hash", async () => {
    const { fake, bank } = await supabaseWorld();
    const written = await approval(bank);
    const level_version = (await fake.memory.readLevel(SYNTH_LEVEL)).version;
    // The decision is written while the reviews are read: after any other read of the level's reviews has run.
    fake.onRequest = async (call) => {
      if (!call.startsWith("GET /rest/v1/bank_reviews")) return;
      fake.onRequest = undefined;
      await new Promise((resolve) => setTimeout(resolve, 20));
      const added = await fake.memory.addReview({ ...written, level_version });
      if (!added.ok) throw new Error(added.problem);
    };
    expect(await bank.readReviews(SYNTH_LEVEL)).toEqual([expect.objectContaining({ item_key: stories, decision: "approved", inputs_hash: written.inputs_hash })]);
  });

  it("stores one decision when the answer of the first write is lost and the reviewer tries again", async () => {
    const { fake, bank } = await supabaseWorld();
    const review = await approval(bank);
    // The insert commits, then the connection drops before the answer arrives.
    fake.onRequest = async (call, init) => {
      if (!call.startsWith("POST /rest/v1/bank_sheet_decisions")) return;
      fake.onRequest = undefined;
      const { sheet_id, ...decision } = JSON.parse(String(init?.body));
      const added = await fake.memory.addReview({ ...decision, item_kind: "sheet", item_key: sheet_id });
      if (!added.ok) throw new Error(added.problem);
      throw new TypeError("fetch failed: the connection was reset");
    };
    await expect(reviewItem(bank, review)).rejects.toThrow(/bank sheet decision/);
    const retried = await reviewItem(bank, review);
    expect(retried).toMatchObject({ ok: true, review: { item_key: stories, decision: "approved", inputs_hash: review.inputs_hash } });
    const stored = await bank.readReviews(SYNTH_LEVEL);
    expect(stored).toHaveLength(1);
    expect(retried.ok && retried.review.id).toBe(stored[0].id);
  });
});
