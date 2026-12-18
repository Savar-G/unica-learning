import type { MakeBookResult } from "./make-book";

export const v2NextBookEnabled = (env: { WORKBOOK_V2_NEXT_BOOK?: string }): boolean => env.WORKBOOK_V2_NEXT_BOOK === "test-only";

export interface V2ClaimItem { claimId: string; workbookId: string; parentId: string; childId: string; claimedAt: string }

export interface V2ClaimReader { due(): Promise<V2ClaimItem[]> }

export const V2_BOOKS_PER_RUN = 1;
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
const built = (r: MakeBookResult) =>
  r.status === "published" || (r.status === "existing" && r.built === true) || (r.status === "failed" && r.step === "publish");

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
