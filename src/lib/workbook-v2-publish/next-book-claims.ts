// The day-7 path of the next v2 book (UNI-260): the /api/next-book-prepare cron gives each test family's newest day-7
// scan trigger to makeBook (make-book.ts) with the trigger's book as the source, so the book after it is made one time.
// A claim whose next book is published leaves the list; a refused or failed one stays and is tried on the next run.
// The v1 step (next-book-step.ts) runs first and skips these children while the switch is on, so no child gets a v1 and a
// v2 book; this phase then uses the time that is left.
import type { MakeBookResult } from "./make-book";

/**
 * WORKBOOK_V2_NEXT_BOOK: "test-only" turns the next v2 book on for the v2 group (public.is_v2_family: families in
 * public.test_accounts or on public.workbook_v2_families, UNI-408). Anything else is off. The value's name predates the list.
 */
export const v2NextBookEnabled = (env: { WORKBOOK_V2_NEXT_BOOK?: string }): boolean => env.WORKBOOK_V2_NEXT_BOOK === "test-only";

export interface V2ClaimItem { claimId: string; workbookId: string; parentId: string; childId: string; claimedAt: string }

/** The v2 group's (test families and the v2 list, UNI-408) newest claim of each child that has no published next v2 book yet, oldest first. Throws on a failed read. */
export interface V2ClaimReader { due(): Promise<V2ClaimItem[]> }

/** A run builds at most this many books: one full book takes most of a function's minute. */
export const V2_BOOKS_PER_RUN = 1;
/** No claim read and no book starts with less than this left of the phase's time. */
export const V2_BOOK_RESERVE_MS = 45_000;

export interface V2NextBookPhaseDeps {
  reader: V2ClaimReader;
  make(childId: string, options: { sourceWorkbookId: string }): Promise<MakeBookResult>;
  time: { now(): number; endAt: number };
}

export type V2PhaseResult =
  | { status: "off" }
  | { status: "ran"; due: number; built: number; outOfTime: boolean; readFailed: boolean; outcomes: Record<string, number> };

const outcomeKey = (r: MakeBookResult) => r.status === "refused" ? `refused:${r.reason}` : r.status === "failed" ? `failed:${r.step}` : r.status;
/** A call that reached the build: it took the time of one book, including a recovered lost-reply commit. */
const built = (r: MakeBookResult) =>
  r.status === "published" || (r.status === "existing" && r.built === true) || (r.status === "failed" && r.step === "publish");

/** Null deps: the switch is off and nothing is read. The answer holds counts only. */
export async function runV2NextBooks(deps: V2NextBookPhaseDeps | null): Promise<V2PhaseResult> {
  if (!deps) return { status: "off" };
  const result = { status: "ran" as const, due: 0, built: 0, outOfTime: false, readFailed: false, outcomes: {} as Record<string, number> };
  const outOfTime = () => deps.time.endAt - deps.time.now() < V2_BOOK_RESERVE_MS;
  if (outOfTime()) return { ...result, outOfTime: true };
  let items: V2ClaimItem[];
  try {
    items = await deps.reader.due();
  } catch {
    return { ...result, readFailed: true };
  }
  result.due = items.length;
  for (const item of items) {
    if (result.built >= V2_BOOKS_PER_RUN) break;
    if (outOfTime()) { result.outOfTime = true; break; }
    const outcome = await deps.make(item.childId, { sourceWorkbookId: item.workbookId });
    const key = outcomeKey(outcome);
    result.outcomes[key] = (result.outcomes[key] ?? 0) + 1;
    if (built(outcome)) result.built++;
  }
  return result;
}
