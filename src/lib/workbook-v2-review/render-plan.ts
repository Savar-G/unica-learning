// The pages of one sheet of the working copy as a book would print them, for the sheet review page (UNI-268, PS 12.1).
// Pure: the sheet becomes a one-sheet snapshot of its level (display codes and page numbers as the freeze gives them,
// no notes), and each of the 3 seeds is a one-sheet book request that planBook (the book builder) plans with every
// check that needs no drawing. The pages then go to the same renderer as books (render-cache.ts). The render key is
// the hash of the engine version and the input hash of each seed's plan, so the same sheet revision is drawn once.
import { ENGINE_VERSION, type PageModel, type Side } from "@/lib/workbook-v2/contract";
import { planBook } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { STORY_FIELDS } from "@/lib/workbook-v2/themes/bank";
import { frozenSnapshot } from "@/lib/workbook-v2-bank/snapshot-items";
import type { LevelRows } from "@/lib/workbook-v2-bank/types";

type Rec = Record<string, unknown>;

/** The seeds of a review: three children's worth of numbers for the same sheet. */
export const REVIEW_SEEDS = [1, 2, 3] as const;
export type ReviewSeed = (typeof REVIEW_SEEDS)[number];
export const REVIEW_SIDES = ["front", "back"] as const satisfies readonly Side[];
/** Changes when the cached files change form (their names, their pixels per inch), so old files are never read as new. */
export const RENDER_CACHE_VERSION = 1;
/** The snapshot id of every review snapshot. The input hash covers the content, so one id serves every sheet. */
const REVIEW_SNAPSHOT_ID = "sheet-review";

const isRec = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);

/** The name of one cached page image. */
export const pageFile = (seed: ReviewSeed, side: Side): string => `seed-${seed}-${side}.png`;

/** The book request of one seed: one sheet, attempt 1. Seed 1 starts a day, so its front page shows the time log. */
export function reviewBook(sheetId: string, seed: ReviewSeed): Rec {
  const qr = (side: Side) => `https://unicalearning.com/tutor/p/sheet-review-${seed}-${side}`;
  return {
    bookId: `sheet-review-${seed}`, childId: `sheet-review-seed-${seed}`,
    sheets: [{ sheetId, attempt: 1, startsDay: seed === 1, qr: { front: qr("front"), back: qr("back") } }],
  };
}

const hasStoryRow = (sheet: Rec): boolean =>
  REVIEW_SIDES.some((side) => isRec(sheet[side]) && recs((sheet[side] as Rec).rows).some((row) => row.shape === STORY_SHAPE_ID));

/**
 * The snapshot of one live sheet: its level's name and id, its topic with its display code and only this sheet, the
 * sheet at its display page, and the word problems only when the sheet has a word problem row. Null when the level has
 * no such live sheet. Other sheets, test rows and links stay out, so a problem elsewhere in the level never hides it.
 */
export function reviewSnapshot(rows: LevelRows, sheetId: string): Rec | null {
  const whole = frozenSnapshot(rows, REVIEW_SNAPSHOT_ID);
  if (!whole) return null;
  const sheet = recs(whole.sheets).find((one) => one.id === sheetId);
  const topic = recs(whole.topics).find((one) => Array.isArray(one.sheets) && one.sheets.includes(sheetId));
  if (!sheet || !topic) return null;
  const level = whole.level as Rec;
  const stories = hasStoryRow(sheet) ? Object.fromEntries(STORY_FIELDS.filter((key) => Object.hasOwn(whole, key)).map((key) => [key, whole[key]])) : {};
  return {
    format: whole.format, id: REVIEW_SNAPSHOT_ID, level: { id: level.id, name: level.name }, ...stories,
    topics: [{ id: topic.id, code: topic.code, title: topic.title, sheets: [sheetId] }], sheets: [sheet],
  };
}

/** One seed of a review: its two pages and its input hash, or the problems that stop it. */
export type SeedPlan =
  | { seed: ReviewSeed; ok: true; inputHash: string; pages: PageModel[]; notices: string[] }
  | { seed: ReviewSeed; ok: false; problems: string[] };

export interface ReviewPlan {
  sheetId: string;
  seeds: SeedPlan[];
  /** The cache key of the drawn pages of every seed that planned; null when none did. */
  renderKey: string | null;
}

/** Plans the 3 seeds of a sheet; null when the level has no such live sheet. */
export function planReview(rows: LevelRows, sheetId: string): ReviewPlan | null {
  const snapshot = reviewSnapshot(rows, sheetId);
  if (!snapshot) return null;
  const seeds = REVIEW_SEEDS.map((seed): SeedPlan => {
    const plan = planBook({ snapshot, book: reviewBook(sheetId, seed) });
    if (!plan.ok) return { seed, ok: false, problems: plan.problems };
    // The cache and the page read the pages front first, then back.
    const pages = REVIEW_SIDES.flatMap((side) => plan.pages.filter((page) => page.side === side));
    return { seed, ok: true, inputHash: plan.inputHash, pages, notices: plan.notices };
  });
  return { sheetId, seeds, renderKey: renderKey(seeds) };
}

/** The cache key of the pages of these seeds: the same engine and inputs always draw the same bytes. */
export function renderKey(seeds: readonly SeedPlan[]): string | null {
  const planned = seeds.flatMap((s) => (s.ok ? [{ seed: s.seed, input: s.inputHash }] : []));
  if (planned.length === 0) return null;
  return sha256(canonicalJson({ cache: RENDER_CACHE_VERSION, engine: ENGINE_VERSION, seeds: planned }));
}

/** The page files that the cache holds for a plan, in seed and side order. */
export function planFiles(plan: ReviewPlan): { seed: ReviewSeed; side: Side; name: string }[] {
  return plan.seeds.flatMap((s) => (s.ok ? REVIEW_SIDES.map((side) => ({ seed: s.seed, side, name: pageFile(s.seed, side) })) : []));
}
