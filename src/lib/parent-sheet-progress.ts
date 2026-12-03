import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ParentSheetProgress } from "@/lib/parent-view";
import { bookLevelLabel } from "@/lib/parent-workbook-view";
import { parentSheetHelp } from "@/lib/sheet-help-server";
import { DEFAULT_DAYS, WORKBOOK_1_PACES } from "@/lib/workbook-v2/assemble/level-config";
import { nextBookSheets } from "@/lib/workbook-v2/assemble/plan-book";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { isLevelName, levelLabel, levelNumber } from "@/lib/workbook-v2-bank/level-names";
import { readSnapshot } from "@/lib/workbook-v2-bank/snapshot-read";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { childPosition } from "@/lib/workbook-v2-results/progress";
import { supabaseBookStore } from "@/lib/workbook-v2-results/supabase-store";

export async function parentSheetProgress(db: SupabaseClient<Database>, parent: string, child: string): Promise<ParentSheetProgress | null> {
  const readRevision = () => db.from("scan_marking_revisions").select("revision, sheet_results_revision")
    .eq("parent_id", parent).eq("child_id", child).maybeSingle();
  const [{ data: book, error }, revision] = await Promise.all([
    db.from("workbooks").select("number, generator, levels, pages_per_day, bank_snapshot_id, bank_snapshot_hash")
      .eq("parent_id", parent).eq("child_id", child).eq("status", "shipped").order("number", { ascending: false }).limit(1).maybeSingle(),
    readRevision(),
  ]);
  // Without a confirmed v2 workbook, let the independent history reader serve this tab.
  if (error || book?.generator !== "v2") return null;
  // A numbered level has its label in the book; Calc 1 and Calc 2 have no number, so their label comes from the snapshot.
  const numbered = bookLevelLabel({ levelData: book });
  if ((!numbered && book.levels.length > 0) || !book.bank_snapshot_id) throw new Error("Missing workbook level");
  if (!book.bank_snapshot_hash) throw new Error("Missing workbook snapshot hash");
  if (revision.error || (revision.data && revision.data.sheet_results_revision < revision.data.revision)) {
    throw new Error("Workbook marks unavailable");
  }
  const [frozen, help] = await Promise.all([
    db.from("bank_snapshots").select("id")
      .eq("name", book.bank_snapshot_id).eq("content_hash", book.bank_snapshot_hash).single(),
    parentSheetHelp(parent, child),
  ]);
  if (frozen.error) throw new Error("Missing workbook snapshot");
  const read = await readSnapshot(supabaseBankStore(db), frozen.data.id);
  const parsed = read.ok && validateSnapshot(read.snapshot);
  if (!parsed || !parsed.ok) throw new Error("Invalid workbook level");
  const { snapshot } = parsed;
  const level = levelLabel(snapshot.level.name);
  const named = !numbered && isLevelName(snapshot.level.name) && levelNumber(snapshot.level.name) === null;
  if (numbered ? numbered !== level : !named) throw new Error("Invalid workbook level");
  const position = await childPosition(supabaseBookStore(db, { parentId: parent, throughBook: book.number }), child, snapshot);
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
    if (typeof entry === "string" || entry.reason === "new") return [];
    const sheet = snapshot.sheets.get(entry.sheetId)!;
    return [`Pages ${sheet.firstPage}–${sheet.firstPage + 1}`];
  });
  const notices = help.map(({ id, skill, child }) => ({ id, skill, child }));
  return { level, topic: topic && { code: topic.code, title: topic.title }, pages, mastered: position.done.length, notices };
}
