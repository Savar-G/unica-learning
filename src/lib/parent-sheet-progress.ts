import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ParentSheetProgress } from "@/lib/parent-view";
import { readComposedSnapshot } from "@/lib/parent-composed-snapshot";
import { readProgressSnapshot } from "@/lib/parent-progress-snapshot";
import { bookLevelLabel } from "@/lib/parent-workbook-view";
import { parentSheetHelp } from "@/lib/sheet-help-server";
import { DEFAULT_DAYS, WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { nextBookSheets } from "@/lib/workbook-v2/assemble/plan-book";
import { levelLabel } from "@/lib/workbook-v2-bank/level-names";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { savedApprovedInputReader } from "@/lib/workbook-v2-publish/saved-approved-input";
import { v2Files } from "@/lib/workbook-v2-publish/supabase-store";
import { isComposedSheet } from "@/lib/workbook-v2-results/composed-history";
import { childPosition } from "@/lib/workbook-v2-results/progress";
import { supabaseBookStore } from "@/lib/workbook-v2-results/supabase-store";
import { scanMarkSource } from "@/lib/workbook-v2-results/server";

export async function parentSheetProgress(db: SupabaseClient<Database>, parent: string, child: string): Promise<ParentSheetProgress | null> {
  const readRevision = () => db.from("scan_marking_revisions").select("revision, sheet_results_revision")
    .eq("parent_id", parent).eq("child_id", child).maybeSingle();
  const [{ data: book, error }, revision] = await Promise.all([
    db.from("workbooks").select("id, number, generator, levels, level_name, pages_per_day, bank_snapshot_id, bank_snapshot_hash, printed_revision, input_hash, input_path")
      .eq("parent_id", parent).eq("child_id", child).eq("status", "shipped").order("number", { ascending: false }).limit(1).maybeSingle(),
    readRevision(),
  ]);
  // Without a confirmed v2 workbook, let the independent history reader serve this tab.
  if (error || book?.generator !== "v2") return null;
  // The book names its level: a numbered level by its number, Calc 1 and Calc 2 (no number) by workbooks.level_name.
  const named = bookLevelLabel({ levelData: { generator: book.generator, levels: book.levels, levelName: book.level_name } });
  if (!named || !book.bank_snapshot_id) throw new Error("Missing workbook level");
  if (!book.bank_snapshot_hash) throw new Error("Missing workbook snapshot hash");
  if (revision.error || (revision.data && revision.data.sheet_results_revision < revision.data.revision)) {
    throw new Error("Workbook marks unavailable");
  }
  const readInput = isComposedSheet(book.bank_snapshot_id) ? savedApprovedInputReader(v2Files(db)) : undefined;
  const [read, help] = await Promise.all([
    readInput
      ? readComposedSnapshot(db, parent, child, book, readInput)
      : readFrozenSnapshot(db, book.bank_snapshot_id, book.bank_snapshot_hash),
    parentSheetHelp(parent, child),
  ]);
  const snapshot = read.ok && readProgressSnapshot(read.snapshot);
  if (!snapshot) throw new Error("Invalid workbook level");
  const level = levelLabel(snapshot.level.name);
  if (named !== level) throw new Error("Invalid workbook level");
  const store = supabaseBookStore(db, { parentId: parent, throughBook: book.number }, scanMarkSource(db).marks, readInput);
  const position = await childPosition(store, child, snapshot);
  if (!position.ok) throw new Error("Invalid workbook position");
  // A scan can arrive or finish marking while the position is being computed.
  const latest = await readRevision();
  if (latest.error || latest.data?.revision !== revision.data?.revision ||
      latest.data?.sheet_results_revision !== revision.data?.sheet_results_revision) {
    throw new Error("Workbook marks unavailable");
  }
  const first = position.queue[0];
  const topic = first && snapshot.sheets.get(first.sheetId)?.topic;
  const pace = WORKBOOK_1_PACES.find(p => p.names.includes(snapshot.level.name))?.config;
  const daily = book.pages_per_day ?? pace?.pagesPerDay;
  if (!daily || daily < 2 || daily % 2) throw new Error("Missing workbook pace");
  const next = nextBookSheets(position, { pagesPerDay: daily, days: pace?.days ?? DEFAULT_DAYS });
  if (position.queue.length && typeof next[0] === "string") throw new Error("Next book unavailable");
  const pages = next.flatMap(entry => {
    // A practice-only sheet (UNI-328) only evens the last book of a level: it is never a page to redo.
    if (typeof entry === "string" || entry.reason === "new" || entry.reason === "practice") return [];
    const sheet = snapshot.sheets.get(entry.sheetId)!;
    return [`Pages ${sheet.firstPage}–${sheet.firstPage + 1}`];
  });
  const notices = help.map(({ id, skill, child }) => ({ id, skill, child }));
  return { level, topic: topic && { code: topic.code, title: topic.title }, pages, mastered: position.done.length, notices };
}

async function readFrozenSnapshot(db: SupabaseClient<Database>, name: string, hash: string) {
  const frozen = await db.from("bank_snapshots").select("id").eq("name", name).eq("content_hash", hash).single();
  if (frozen.error) throw new Error("Missing workbook snapshot");
  return readSnapshot(supabaseBankStore(db), frozen.data.id);
}
