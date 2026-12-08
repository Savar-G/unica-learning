// Opens one sheet for review (UNI-268): the working copy of its level, the level's reviews, the sheet's comments, the
// plan of its 3 seeds and their drawn pages (from the cache, or drawn now). Every dependency is passed in, so the page,
// the timing route and the tests run the same code. `timing` says where the time went, in whole milliseconds; the parts
// add up to `totalMs` (the rest of the work is `otherMs`).
import type { Renderer } from "@/lib/workbook-v2/renderer";
import type { BankStore } from "@/lib/workbook-v2-bank/types";
import type { SheetCommentStore } from "./comments";
import { drawReview, type DrawnReview, type RenderCache } from "./render-cache";
import { referencePanel, type ReferencePanel, type ReferenceReader } from "./reference-panel";
import { planReview, type SeedPlan } from "./render-plan";
import { sheetReviewView, type SheetReviewView } from "./view";

export interface SheetReviewDeps {
  bank: BankStore;
  comments: SheetCommentStore;
  cache: RenderCache;
  renderer: () => Promise<Renderer>;
  /** A clock in milliseconds, for the timing only. */
  now: () => number;
  /** The reference panel's reads (UNI-271); without it the page shows no panel. */
  references?: ReferenceReader;
}

export interface SheetReviewTiming {
  totalMs: number;
  parts: { readMs: number; planMs: number; cacheMs: number; renderMs: number; storeMs: number; signMs: number; otherMs: number };
}

export type SheetReviewLoad =
  | { status: "ok"; view: SheetReviewView; seeds: SeedPlan[]; drawn: DrawnReview; timing: SheetReviewTiming; reference: ReferencePanel | null }
  | { status: "not-found" };

export async function loadSheetReview(deps: SheetReviewDeps, sheetId: string): Promise<SheetReviewLoad> {
  const start = deps.now();
  const levelId = await deps.comments.levelOfSheet(sheetId);
  if (!levelId) return { status: "not-found" };
  const [rows, reviews, comments] = await Promise.all([deps.bank.readLevel(levelId), deps.bank.readReviews(levelId), deps.comments.readComments(sheetId)]);
  const read = deps.now();
  const view = sheetReviewView(rows, sheetId, reviews, comments);
  if (!view) return { status: "not-found" };
  // A retired sheet keeps its comments and history, and has no pages to draw.
  const plan = view.header.retired ? null : planReview(rows, sheetId);
  const planned = deps.now();
  // The reference panel reads alongside the drawing; it is not part of the timing's parts (it shows in otherMs).
  const panel = readPanel(deps, rows.sheets.find((s) => s.sheet_id === sheetId));
  const drawn: DrawnReview = plan
    ? await drawReview(plan, deps.cache, deps.renderer, deps.now)
    : { cache: "none", pages: [], problem: view.header.retired ? "This sheet is retired, so it has no pages to draw." : "The level's working copy could not be read as a snapshot, so no page was drawn.", ms: { cache: 0, render: 0, store: 0, sign: 0 } };
  const reference = await panel;
  const end = deps.now();
  return { status: "ok", view, seeds: plan?.seeds ?? [], drawn, reference, timing: timingOf(end - start, { readMs: read - start, planMs: planned - read, cacheMs: drawn.ms.cache, renderMs: drawn.ms.render, storeMs: drawn.ms.store, signMs: drawn.ms.sign }) };
}

/** The reference panel is advice: a failed read is logged and the page shows it as not loaded, never as an error. */
async function readPanel(deps: SheetReviewDeps, sheet: Parameters<typeof referencePanel>[0] | undefined): Promise<ReferencePanel | null> {
  if (!deps.references || !sheet) return null;
  try {
    return await referencePanel(sheet, deps.references);
  } catch (error) {
    console.error("[sheet review] reference panel", error instanceof Error ? error.message : error);
    return null;
  }
}

type Parts = Omit<SheetReviewTiming["parts"], "otherMs">;

/**
 * Whole milliseconds that add up. The parts are spans inside the total, read from the same clock, and the rest of the
 * total is `otherMs`. Each part is rounded at its running sum, so the parts and `otherMs` add up to the rounded total
 * and none is below 0.
 */
export function timingOf(total: number, raw: Parts): SheetReviewTiming {
  const totalMs = Math.round(total);
  let sum = 0;
  let given = 0;
  const parts = Object.fromEntries(Object.entries(raw).map(([name, value]) => {
    sum = Math.min(total, sum + Math.max(0, value));
    const upTo = Math.round(sum);
    const part = upTo - given;
    given = upTo;
    return [name, part];
  })) as Parts;
  return { totalMs, parts: { ...parts, otherMs: totalMs - given } };
}
