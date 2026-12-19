import { ENGINE_VERSION, type PageModel, type Side } from "@/lib/workbook-v2/contract";
import { supplementalPreviewSheet, validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { sheetItems } from "@/lib/workbook-v2/build/items";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { planBook, planPages } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { sheetSnapshot } from "@/lib/workbook-v2-bank/sheet-inputs";
import type { LevelRows } from "@/lib/workbook-v2-bank/types";

type Rec = Record<string, unknown>;

export const REVIEW_SEEDS = [1, 2, 3] as const;
export type ReviewSeed = (typeof REVIEW_SEEDS)[number];
export const REVIEW_SIDES = ["front", "back"] as const satisfies readonly Side[];
export const RENDER_CACHE_VERSION = 1;

export const pageFile = (seed: ReviewSeed, side: Side): string => `seed-${seed}-${side}.png`;

export function reviewBook(sheetId: string, seed: ReviewSeed): Rec {
  const qr = (side: Side) => `https://unicalearning.com/tutor/p/sheet-review-${seed}-${side}`;
  return {
    bookId: `sheet-review-${seed}`, childId: `sheet-review-seed-${seed}`,
    sheets: [{ sheetId, attempt: 1, startsDay: seed === 1, qr: { front: qr("front"), back: qr("back") } }],
  };
}

export const reviewSnapshot = sheetSnapshot;

interface SupplementalPreview { faceId: string; pages: PageModel[] }

export type SeedPlan =
  | { seed: ReviewSeed; ok: true; inputHash: string; pages: PageModel[]; notices: string[]; supplemental?: SupplementalPreview[] }
  | { seed: ReviewSeed; ok: false; problems: string[] };

export interface ReviewPlan {
  sheetId: string;
  seeds: SeedPlan[];
  renderKey: string | null;
}

export function planReview(rows: LevelRows, sheetId: string): ReviewPlan | null {
  const snapshot = reviewSnapshot(rows, sheetId);
  return snapshot ? planReviewOf(snapshot, sheetId) : null;
}

export function planReviewOf(snapshot: Rec, sheetId: string): ReviewPlan {
  const bank = validateSnapshot(snapshot);
  const sheet = bank.ok ? bank.snapshot.sheets.get(sheetId) : undefined;
  const seeds = REVIEW_SEEDS.map((seed): SeedPlan => {
    const plan = planBook({ snapshot, book: reviewBook(sheetId, seed) });
    if (!plan.ok) return { seed, ok: false, problems: plan.problems };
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

export function renderKey(seeds: readonly SeedPlan[]): string | null {
  const planned = seeds.flatMap((s) => (s.ok ? [{ seed: s.seed, input: s.inputHash }] : []));
  if (planned.length === 0) return null;
  return sha256(canonicalJson({ cache: RENDER_CACHE_VERSION, engine: ENGINE_VERSION, seeds: planned }));
}

export function planFiles(plan: ReviewPlan): { seed: ReviewSeed; side: Side; name: string; faceId?: string }[] {
  return plan.seeds.flatMap((s) => s.ok ? [
    ...REVIEW_SIDES.map((side) => ({ seed: s.seed, side, name: pageFile(s.seed, side) })),
    ...(s.supplemental ?? []).flatMap(({ faceId }) => REVIEW_SIDES.map((side) => ({
      seed: s.seed, side, faceId, name: `seed-${s.seed}-face-${faceId}-${side}.png`,
    }))),
  ] : []);
}
