import "server-only";
import { MOST_PAGES_A_DAY } from "@/lib/workbook-v2/assemble/level-config";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { paceChoiceState, type PaceChoiceState } from "@/lib/child-pace";
import type { PaceChoice } from "@/lib/workbook-v2/assemble/pace-choice";
import { bookLevelName } from "@/lib/workbook-v2-bank/level-names";

type Db = SupabaseClient<Database>;

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;

function allocatedName(allocation: unknown): string | null {
  if (typeof allocation !== "object" || allocation === null || Array.isArray(allocation)) return null;
  const { levels, levelName } = allocation as Record<string, unknown>;
  if (!Array.isArray(levels) || !levels.every(isCount)) return null;
  return bookLevelName(levels, typeof levelName === "string" ? levelName : undefined);
}

async function lastBook(admin: Db, parent: string, childId: string): Promise<{ number: number; levelName: string; pagesPerDay: number } | null> {
  const [books, allocations] = await Promise.all([
    admin.from("workbooks").select("number, generator, levels, level_name, pages_per_day").eq("parent_id", parent).eq("child_id", childId).neq("status", "voided").order("number", { ascending: false }).limit(1),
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
  const levelName = bookLevelName(book.levels, book.level_name);
  return levelName === null ? null : { number: book.number, levelName, pagesPerDay: book.pages_per_day };
}

export async function readPaceChoice(admin: Db, parent: string, childId: string): Promise<PaceChoiceState | null> {
  const [last, row] = await Promise.all([
    lastBook(admin, parent, childId),
    admin.from("children").select("next_pace_choice, next_pace_book").eq("id", childId).eq("parent_id", parent).maybeSingle(),
  ]);
  if (!last || row.error || !row.data) return null;
  return paceChoiceState({ levelName: last.levelName, lastBook: last.number, lastPagesPerDay: last.pagesPerDay, saved: { choice: row.data.next_pace_choice, book: row.data.next_pace_book } });
}

export type SavePaceResult = { ok: true; state: PaceChoiceState } | { ok: false; error: "unavailable" | "stale" | "store_failed" };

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
