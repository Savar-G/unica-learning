// The writes of the sheet review page (UNI-268): a comment, the resolve of a comment, and a decision (approve, ask for
// changes, reject) on one exact revision. The body is checked here; every write names the revision the page showed,
// and the stores refuse another revision (a decision through reviewItem and bank_reviews, a comment through the
// trigger of bank_sheet_comments). A decision also names the inputs hash of the pages shown (sheet-inputs.ts):
// reviewItem refuses it when a word problem or another input changed since, and the freeze refuses an approval whose
// hash is no longer the current one, so nothing is ever recorded for content the reviewer did not see. An approval
// also needs every page of the sheet stored and signed (approvePagesProblem): the page offers Approve only when it showed
// all of them, and the server checks the same rule (allPagesShown) and does not trust the form. A decision names the key
// of its request, so a retry stores one, and a key used for another decision is refused. A decision also names the
// engine version that drew the pages shown: after a deploy of another engine the pages can look different, so the
// decision is refused and the reviewer reloads.
import { REQUEST_KEY, reviewItem, rowsProblem } from "@/lib/workbook-v2-bank/reviews";
import { INPUTS_HASH } from "@/lib/workbook-v2-bank/sheet-inputs";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { REVIEW_DECISIONS, type BankStore, type LevelRows, type ReviewDecision } from "@/lib/workbook-v2-bank/types";
import { COMMENT_MOST_CHARS, COMMENT_SIDES, commentProblem, type CommentSide, type SheetCommentStore } from "./comments";
import { allPagesShown, drawReview, type RenderCache } from "./render-cache";
import { planReview, REVIEW_SEEDS, type ReviewSeed } from "./render-plan";

export type ReviewAction =
  | { action: "comment"; revision: number; body: string; seed: ReviewSeed | null; side: CommentSide | null }
  | { action: "resolve"; commentId: number }
  | { action: "decide"; revision: number; inputs: string; decision: ReviewDecision; note: string | null; request: string; engine: string };

/** The largest body the route reads: a comment of 4,000 characters, each up to 4 bytes, with its fields. */
export const MOST_ACTION_BYTES = 4 * COMMENT_MOST_CHARS + 1024;

type Parsed = { ok: true; action: ReviewAction } | { ok: false; error: string };
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const wholeAtLeast1 = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
const only = (body: Record<string, unknown>, keys: readonly string[]) => Object.keys(body).every((k) => keys.includes(k));

export function parseReviewAction(body: unknown): Parsed {
  const bad = (error: string): Parsed => ({ ok: false, error });
  if (!isRec(body)) return bad("The request is not a review action.");
  if (body.action === "comment") {
    if (!only(body, ["action", "revision", "body", "seed", "side"])) return bad("The comment has unknown fields.");
    if (!wholeAtLeast1(body.revision)) return bad("The comment names the revision it was written on.");
    if (typeof body.body !== "string") return bad("Write the comment first.");
    const seed = body.seed ?? null;
    const side = body.side ?? null;
    if (seed !== null && !REVIEW_SEEDS.includes(seed as ReviewSeed)) return bad("A comment names seed 1, 2 or 3, or no seed.");
    if (side !== null && !COMMENT_SIDES.includes(side as CommentSide)) return bad("A comment names the front or the back, or no side.");
    if ((seed === null) !== (side === null)) return bad("A comment names a seed and a side together, or neither.");
    return { ok: true, action: { action: "comment", revision: body.revision, body: body.body, seed: seed as ReviewSeed | null, side: side as CommentSide | null } };
  }
  if (body.action === "resolve") {
    if (!only(body, ["action", "commentId"])) return bad("The resolve has unknown fields.");
    return wholeAtLeast1(body.commentId) ? { ok: true, action: { action: "resolve", commentId: body.commentId } } : bad("The resolve names a comment.");
  }
  if (body.action === "decide") {
    if (!only(body, ["action", "revision", "inputs", "decision", "note", "request", "engine"])) return bad("The decision has unknown fields.");
    if (!wholeAtLeast1(body.revision)) return bad("The decision names the revision it is for.");
    if (typeof body.inputs !== "string" || !INPUTS_HASH.test(body.inputs)) return bad("The decision names the pages it is for: reload the sheet.");
    if (!REVIEW_DECISIONS.includes(body.decision as ReviewDecision)) return bad("A decision is approve, ask for changes or reject.");
    if (typeof body.request !== "string" || !REQUEST_KEY.test(body.request)) return bad("The decision names the key of its request: reload the sheet.");
    const note = body.note ?? null;
    if (note !== null && typeof note !== "string") return bad("A note is text.");
    const trimmed = note === null ? "" : note.trim();
    // The same count as reviewItem (UTF-16 units), so a note that passes here is never refused there.
    if (trimmed.length > COMMENT_MOST_CHARS) return bad(`A note has ${COMMENT_MOST_CHARS.toLocaleString("en-US")} characters at most.`);
    if (typeof body.engine !== "string" || body.engine === "") return bad("The decision names the engine that drew the pages: reload the sheet.");
    return { ok: true, action: { action: "decide", revision: body.revision, inputs: body.inputs, decision: body.decision as ReviewDecision, note: trimmed === "" ? null : trimmed, request: body.request, engine: body.engine } };
  }
  return bad("The request is not a review action.");
}

export interface ReviewActionDeps { bank: BankStore; comments: SheetCommentStore; cache: RenderCache }

export const ENGINE_CHANGED = "The workbook engine changed since this sheet was drawn, so its pages may look different now. Reload the sheet and decide again.";
const NOT_ALL_PAGES = "Not every page of this sheet was drawn and shown, so it cannot be approved. Reload the sheet, or ask for changes or reject it.";

/** The server never draws for an approval: a page that is not in the cache is a page that was not shown. */
const noDrawing = async (): Promise<never> => { throw new Error("an approval does not draw pages"); };

/**
 * Why an approval of these pages is refused, or null. It is the rule of the form (allPagesShown): every seed plans, and
 * each regular and supplemental page of the inputs shown is stored in the render cache and gets a signed link. A storage error in any
 * step (list or sign) refuses it too. `rows` is the one read of the level that the decision is also checked and written
 * against (reviewItem), so the pages checked are the pages of the level version the store verifies. Rows of another
 * revision or other inputs refuse the approval: the check is never skipped.
 */
export async function approvePagesProblem(deps: ReviewActionDeps, levelId: string, rows: LevelRows, sheetId: string, revision: number, inputs: string): Promise<string | null> {
  const stale = rowsProblem(rows, { level_id: levelId, item_kind: "sheet", item_key: sheetId, revision, inputs_hash: inputs });
  if (stale) return stale;
  const plan = planReview(rows, sheetId);
  if (!plan) return NOT_ALL_PAGES;
  return allPagesShown(await drawReview(plan, deps.cache, noDrawing, () => 0)) ? null : NOT_ALL_PAGES;
}

/** What a write answers: done, a refusal to show the reviewer (409), or a sheet that no level has (404). */
export type ActionResult = { status: "done"; detail: Record<string, unknown> } | { status: "refused"; problem: string } | { status: "unknown-sheet" };

/** Applies one action to the sheet as `actor` (the admin's name). */
export async function applyReviewAction(deps: ReviewActionDeps, sheetId: string, action: ReviewAction, actor: string): Promise<ActionResult> {
  const levelId = await deps.comments.levelOfSheet(sheetId);
  if (!levelId) return { status: "unknown-sheet" };
  if (action.action === "comment") {
    const comment = { level_id: levelId, sheet_id: sheetId, revision: action.revision, seed: action.seed, side: action.side, author: actor, body: action.body.trim() };
    const problem = commentProblem(comment);
    if (problem) return { status: "refused", problem };
    const added = await deps.comments.addComment(comment);
    return added.ok ? { status: "done", detail: { commentId: added.comment.id } } : { status: "refused", problem: added.problem };
  }
  if (action.action === "resolve") {
    const resolved = await deps.comments.resolveComment(sheetId, action.commentId, actor);
    return resolved.ok ? { status: "done", detail: { commentId: action.commentId } } : { status: "refused", problem: resolved.problem };
  }
  if (action.engine !== ENGINE_VERSION) return { status: "refused", problem: ENGINE_CHANGED };
  // An approval reads the level once: its pages are checked, and the decision is checked and written, on those rows.
  let rows: LevelRows | undefined;
  if (action.decision === "approved") {
    rows = await deps.bank.readLevel(levelId);
    const problem = await approvePagesProblem(deps, levelId, rows, sheetId, action.revision, action.inputs);
    if (problem) return { status: "refused", problem };
  }
  const review = await reviewItem(deps.bank, {
    level_id: levelId, item_kind: "sheet", item_key: sheetId, revision: action.revision, reviewer: actor, decision: action.decision, comment: action.note,
    inputs_hash: action.inputs, request_key: action.request,
  }, rows);
  return review.ok ? { status: "done", detail: { reviewId: review.review.id, decision: review.review.decision } } : { status: "refused", problem: review.problem };
}
