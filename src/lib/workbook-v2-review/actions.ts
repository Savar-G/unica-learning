import { REQUEST_KEY, reviewItem, rowsProblem } from "@/lib/workbook-v2-bank/reviews";
import { INPUTS_HASH } from "@/lib/workbook-v2-bank/sheet-inputs";
import { ENGINE_VERSION } from "@/lib/workbook-v2/contract";
import { REVIEW_DECISIONS, type BankStore, type LevelRows, type ReviewDecision } from "@/lib/workbook-v2-bank/types";
import { COMMENT_MOST_CHARS, COMMENT_SIDES, commentProblem, type CommentPlace, type CommentSide, type SheetCommentStore } from "./comments";
import { allPagesShown, drawReview, type RenderCache } from "./render-cache";
import { planReview, REVIEW_SEEDS, type ReviewSeed } from "./render-plan";

export type ReviewAction =
  | ({ action: "comment"; revision: number; body: string } & CommentPlace)
  | { action: "resolve"; commentId: number }
  | { action: "decide"; revision: number; inputs: string; decision: ReviewDecision; note: string | null; request: string; engine: string };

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
    const place: CommentPlace = seed !== null && side !== null
      ? { seed: seed as ReviewSeed, side: side as CommentSide }
      : { seed: null, side: null };
    return { ok: true, action: { action: "comment", revision: body.revision, body: body.body, ...place } };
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
    if (trimmed.length > COMMENT_MOST_CHARS) return bad(`A note has ${COMMENT_MOST_CHARS.toLocaleString("en-US")} characters at most.`);
    if (typeof body.engine !== "string" || body.engine === "") return bad("The decision names the engine that drew the pages: reload the sheet.");
    return { ok: true, action: { action: "decide", revision: body.revision, inputs: body.inputs, decision: body.decision as ReviewDecision, note: trimmed === "" ? null : trimmed, request: body.request, engine: body.engine } };
  }
  return bad("The request is not a review action.");
}

export interface ReviewActionDeps { bank: BankStore; comments: SheetCommentStore; cache: RenderCache }

export const ENGINE_CHANGED = "The workbook engine changed since this sheet was drawn, so its pages may look different now. Reload the sheet and decide again.";
const NOT_ALL_PAGES = "Not every page of this sheet was drawn and shown, so it cannot be approved. Reload the sheet, or ask for changes or reject it.";

const noDrawing = async (): Promise<never> => { throw new Error("an approval does not draw pages"); };

export async function approvePagesProblem(deps: ReviewActionDeps, levelId: string, rows: LevelRows, sheetId: string, revision: number, inputs: string): Promise<string | null> {
  const stale = rowsProblem(rows, { level_id: levelId, item_kind: "sheet", item_key: sheetId, revision, inputs_hash: inputs });
  if (stale) return stale;
  const plan = planReview(rows, sheetId);
  if (!plan) return NOT_ALL_PAGES;
  return allPagesShown(await drawReview(plan, deps.cache, noDrawing, () => 0)) ? null : NOT_ALL_PAGES;
}

export type ActionResult = { status: "done"; detail: Record<string, unknown> } | { status: "refused"; problem: string } | { status: "unknown-sheet" };

export async function applyReviewAction(deps: ReviewActionDeps, sheetId: string, action: ReviewAction, actor: string): Promise<ActionResult> {
  const levelId = await deps.comments.levelOfSheet(sheetId);
  if (!levelId) return { status: "unknown-sheet" };
  if (action.action === "comment") {
    const place: CommentPlace = action.seed !== null ? { seed: action.seed, side: action.side } : { seed: null, side: null };
    const comment = { level_id: levelId, sheet_id: sheetId, revision: action.revision, ...place, author: actor, body: action.body.trim() };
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
