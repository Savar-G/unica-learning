// The pages of one sheet of the working copy as a book would print them, for the sheet review page (UNI-268, PS 12.1).
// Pure: the sheet becomes a one-sheet snapshot of its level (display codes and page numbers as the freeze gives them,
// no notes), and each of the 3 seeds is a one-sheet book request that planBook (the book builder) plans with every
// check that needs no drawing. The pages then go to the same renderer as books (render-cache.ts). The render key is
// the hash of the engine version and the input hash of each seed's plan, so the same sheet revision is drawn once.
import { ENGINE_VERSION, type PageModel, type Side } from "@/lib/workbook-v2/contract";
import { supplementalPreviewSheet, validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { sheetItems } from "@/lib/workbook-v2/build/items";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { planBook, planPages } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { sheetSnapshot } from "@/lib/workbook-v2-bank/sheet-inputs";
import type { LevelRows } from "@/lib/workbook-v2-bank/types";

type Rec = Record<string, unknown>;

/** The seeds of a review: three children's worth of numbers for the same sheet. */
export const REVIEW_SEEDS = [1, 2, 3] as const;
export type ReviewSeed = (typeof REVIEW_SEEDS)[number];
export const REVIEW_SIDES = ["front", "back"] as const satisfies readonly Side[];
/** Changes when the cached files change form (their names, their pixels per inch), so old files are never read as new. */
export const RENDER_CACHE_VERSION = 1;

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

/** The one-sheet snapshot that the pages of a review draw (sheet-inputs.ts). */
export const reviewSnapshot = sheetSnapshot;

/** One seed of a review, including the physical margins of supplemental faces when the sheet owns any. */
interface SupplementalPreview { faceId: string; pages: PageModel[] }

export type SeedPlan =
  | { seed: ReviewSeed; ok: true; inputHash: string; pages: PageModel[]; notices: string[]; supplemental?: SupplementalPreview[] }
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
  const bank = validateSnapshot(snapshot);
  const sheet = bank.ok ? bank.snapshot.sheets.get(sheetId) : undefined;
  const seeds = REVIEW_SEEDS.map((seed): SeedPlan => {
    const plan = planBook({ snapshot, book: reviewBook(sheetId, seed) });
    if (!plan.ok) return { seed, ok: false, problems: plan.problems };
    // The cache and the page read the pages front first, then back.
    const pages = REVIEW_SIDES.flatMap((side) => plan.pages.filter((page) => page.side === side));
    const supplemental: SupplementalPreview[] = [];
    if (sheet) for (const face of sheet.supplementalFaces ?? []) {
      const preview = supplementalPreviewSheet(sheet, face);
      const items = sheetItems(preview, `sheet-review-seed-${seed}`, 1);
      const qr = (side: Side) => `https://unicalearning.com/tutor/p/face-review-${sha256(canonicalJson([preview.id, seed, side])).slice(0, 24)}`;
      const made = planPages([{ sheet: preview, levelName: plan.pages[0].levelName, attempt: 1, qr: { front: qr("front"), back: qr("back") }, items }], SHAPES);
      if (!made.ok) return { seed, ok: false, problems: made.problems.map((problem) => `Supplemental face "${face.id}": ${problem}`) };
      supplemental.push({ faceId: face.id, pages: made.pages });
    }
    return { seed, ok: true, inputHash: plan.inputHash, pages, notices: plan.notices, ...(supplemental.length && { supplemental }) };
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
export function planFiles(plan: ReviewPlan): { seed: ReviewSeed; side: Side; name: string; faceId?: string }[] {
  return plan.seeds.flatMap((s) => s.ok ? [
    ...REVIEW_SIDES.map((side) => ({ seed: s.seed, side, name: pageFile(s.seed, side) })),
    ...(s.supplemental ?? []).flatMap(({ faceId }) => REVIEW_SIDES.map((side) => ({
      seed: s.seed, side, faceId, name: `seed-${s.seed}-face-${faceId}-${side}.png`,
    }))),
  ] : []);
}
