import "server-only";
import { MOST_PAGES_A_DAY } from "@/lib/workbook-v2/assemble/level-config";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { paceChoiceState, type PaceChoiceState } from "@/lib/child-pace";
import type { PaceChoice } from "@/lib/workbook-v2/assemble/pace-choice";
import { allocationLevelName } from "@/lib/workbook-v2-publish/input";

type Db = SupabaseClient<Database>;

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;

/** The level name that an allocation keeps (Calc 1, Calc 2, or the number of its one level), or null. */
function allocatedName(allocation: unknown): string | null {
  if (typeof allocation !== "object" || allocation === null || Array.isArray(allocation)) return null;
  const { levels, levelName } = allocation as Record<string, unknown>;
  if (!Array.isArray(levels) || !levels.every(isCount)) return null;
  return allocationLevelName({ levels, ...(typeof levelName === "string" && { levelName }) });
}

/**
 * The child's last book that is planned or issued, from the books (any status) and the allocations of a book that is
 * not published yet: its number, level name and pages a day. Null when the child has no v2 book, or the newest book is
 * not a v2 book of one level (an older book has no pace that a choice could move). A book of Calc 1 or Calc 2 has no
 * level number; its allocation keeps its name.
 */
async function lastBook(admin: Db, parent: string, childId: string): Promise<{ number: number; levelName: string; pagesPerDay: number } | null> {
  const [books, allocations] = await Promise.all([
    admin.from("workbooks").select("number, generator, levels, pages_per_day").eq("parent_id", parent).eq("child_id", childId).order("number", { ascending: false }).limit(1),
    admin.from("workbook_v2_allocations").select("workbook_number, allocation").eq("parent_id", parent).eq("child_id", childId).order("workbook_number", { ascending: false }).limit(1),
  ]);
  if (books.error || allocations.error) {
    console.error("[child-pace] read failed", books.error?.message ?? allocations.error?.message);
    return null;
  }
  const book = books.data?.[0], allocation = allocations.data?.[0];
  const allocated = allocation ? allocatedName(allocation.allocation) : null;
  if (allocation && allocation.workbook_number > (book?.number ?? 0)) {
    const pagesPerDay = (allocation.allocation as { pagesPerDay?: unknown } | null)?.pagesPerDay;
    return allocated !== null && isCount(pagesPerDay) ? { number: allocation.workbook_number, levelName: allocated, pagesPerDay } : null;
  }
  if (!book || book.generator !== "v2" || !isCount(book.pages_per_day)) return null;
  const levelName = book.levels.length === 1 ? String(book.levels[0]) : book.levels.length === 0 && allocation?.workbook_number === book.number ? allocated : null;
  return levelName === null ? null : { number: book.number, levelName, pagesPerDay: book.pages_per_day };
}

/** What the dashboard shows for one child, or null when there is nothing to choose (see `paceChoiceState`). A failed read is null. */
export async function readPaceChoice(admin: Db, parent: string, childId: string): Promise<PaceChoiceState | null> {
  const [last, row] = await Promise.all([
    lastBook(admin, parent, childId),
    admin.from("children").select("next_pace_choice, next_pace_book").eq("id", childId).eq("parent_id", parent).maybeSingle(),
  ]);
  if (!last || row.error || !row.data) return null;
  return paceChoiceState({ levelName: last.levelName, lastBook: last.number, lastPagesPerDay: last.pagesPerDay, saved: { choice: row.data.next_pace_choice, book: row.data.next_pace_book } });
}

export type SavePaceResult = { ok: true; state: PaceChoiceState } | { ok: false; error: "unavailable" | "stale" | "store_failed" };

/**
 * Saves the choice for this child's next unplanned book with the secret key, only on the parent's own child. `book` is the
 * book the parent saw: when a book has been planned since, the next one is another number and nothing is saved ("stale").
 * A second save replaces the first. Planned books are never touched: the planner reads the choice only for its own book.
 */
export async function savePaceChoice(admin: Db, parent: string, childId: string, choice: PaceChoice, book: number): Promise<SavePaceResult> {
  const state = await readPaceChoice(admin, parent, childId);
  if (!state) return { ok: false, error: "unavailable" };
  if (state.options[choice].pagesPerDay > MOST_PAGES_A_DAY) return { ok: false, error: "unavailable" };
  if (state.book !== book) return { ok: false, error: "stale" };
  const { data, error } = await admin.from("children").update({ next_pace_choice: choice, next_pace_book: book }).eq("id", childId).eq("parent_id", parent).select("id");
  if (error || (data ?? []).length !== 1) {
    console.error("[child-pace] save failed", error?.message ?? "no row");
    return { ok: false, error: "store_failed" };
  }
  return { ok: true, state: { ...state, selected: choice, saved: true } };
}
