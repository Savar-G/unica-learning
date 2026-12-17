// A workbook drafted for a child who was placed lower afterwards (UNI-383): staff must confirm on purpose before it is
// approved or shipped. They type the name of the placed level; the server compares it with the placement it reads now,
// so a warning closed by habit, or an old page, approves and ships nothing. A failed read throws, and the caller refuses.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { lowerPlacement, LOWEST_SOLD_LEVEL } from "@/lib/lower-placement";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";

/** A book whose every level is below the levels sold today is not a higher book. No numbered level counts as higher. */
const isLowerBook = (levels: readonly number[]) => levels.length > 0 && levels.every((level) => level < LOWEST_SOLD_LEVEL);

/** The words staff must type, such as "Level 2", or null when there is nothing to confirm or they were typed. */
export async function lowerBookWords(db: SupabaseClient<Database>, book: { childId: string; levels: readonly number[] }, typed: unknown): Promise<string | null> {
  if (isLowerBook(book.levels)) return null;
  const lower = await lowerPlacement(db, book.childId);
  if (!lower) return null;
  const words = levelLabel(lower.levelName);
  return typeof typed === "string" && typed.trim().toLowerCase() === words.toLowerCase() ? null : words;
}

/** As lowerBookWords, for a stored workbook. An unknown workbook has nothing to confirm: the step after it answers. */
export async function lowerWorkbookWords(db: SupabaseClient<Database>, workbookId: string, typed: unknown): Promise<string | null> {
  const { data, error } = await db.from("workbooks").select("child_id, levels").eq("id", workbookId).maybeSingle();
  if (error) throw new Error("lower book: workbook read");
  return data ? lowerBookWords(db, { childId: data.child_id, levels: data.levels }, typed) : null;
}

/** As lowerBookWords, for the draft of an older (v1) run: always a book of the levels sold today. */
export async function lowerRunWords(db: SupabaseClient<Database>, runId: string, typed: unknown): Promise<string | null> {
  const { data, error } = await db.from("workbook_runs").select("child_id").eq("id", runId).maybeSingle();
  if (error) throw new Error("lower book: run read");
  return data ? lowerBookWords(db, { childId: data.child_id, levels: [] }, typed) : null;
}
