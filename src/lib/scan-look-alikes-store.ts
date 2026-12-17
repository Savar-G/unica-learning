import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { findLookAlikes, lookAlikeKey } from "@/lib/scan-look-alikes";
import { sheetWriting } from "@/lib/scan-sheet-writing";
import { sha256Hex, storedRegions, storedScanPrintContract } from "@/lib/workbook-print-contract";

type Client = SupabaseClient<Database>;
type ListRow = Database["public"]["Tables"]["scan_page_look_alikes"]["Insert"];

async function readAll<Row>(read: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await read(rows.length, rows.length + 499);
    if (error || !data) throw new Error("look-alikes: book rows could not be read");
    if (!data.length) return rows;
    rows.push(...data);
  }
}

export async function buildLookAlikeRows(
  db: Client,
  { workbookId, printedRevision }: { workbookId: string; printedRevision: string },
  read: (path: string) => Promise<Uint8Array | null>,
  checkBudget: () => void = () => {},
): Promise<{ pages: number; rows: ListRow[] }> {
  const { data: book, error } = await db.from("workbooks").select("parent_id,generator")
    .eq("id", workbookId).eq("printed_revision", printedRevision).maybeSingle();
  if (error || !book) throw new Error("look-alikes: book revision could not be read");
  const [pages, questions] = await Promise.all([
    readAll((from, to) => db.from("workbook_pages").select("id,page_number,page_type,image_path,image_width,image_height,print_contract")
      .eq("workbook_id", workbookId).eq("parent_id", book.parent_id).not("image_path", "is", null).order("id").range(from, to)),
    readAll((from, to) => db.from("workbook_questions").select("page_id,regions")
      .eq("workbook_id", workbookId).eq("parent_id", book.parent_id).order("id").range(from, to)),
  ]);
  const regions = new Map<string, (typeof questions)[number]["regions"][]>();
  for (const q of questions) {
    const group = regions.get(q.page_id);
    if (group) group.push(q.regions);
    else regions.set(q.page_id, [q.regions]);
  }
  const groups = new Map<string, typeof pages>();
  for (const p of pages) {
    const key = JSON.stringify([p.page_type, p.image_width, p.image_height]);
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }

  const rows: ListRow[] = [];
  for (const group of groups.values()) {
    const inputs = group.flatMap((page) => {
      const { id, image_path: path, image_width: width, image_height: height } = page;
      if (!width || !height || !path) return [];
      const size = { width, height };
      const contract = storedScanPrintContract(page.print_contract, { workbookId, page: page.page_number, image: size }, book.generator);
      // Only index content-addressed objects. A mutable path could change the candidate's pixels under a stored list.
      if (!contract || contract === "unsupported" || path !== `${book.parent_id}/${workbookId}/${contract.fingerprints.image}.png`) return [];
      const writing = sheetWriting((regions.get(id) ?? []).map((r) => ({ regions: storedRegions(r, size) })), contract);
      return [{ id, page, path, size, contract, writing, layout: contract.layout }];
    });
    if (inputs.length !== group.length) continue;
    const byId = new Map(inputs.map((input) => [input.id, input]));
    const lists = await findLookAlikes(inputs, async (id) => {
      const input = byId.get(id);
      if (!input) throw new Error("look-alikes: missing page");
      const bytes = await read(input.path);
      if (!bytes || await sha256Hex(bytes) !== input.contract.fingerprints.image) throw new Error("look-alikes: page bytes changed");
      return bytes;
    }, checkBudget);
    for (const input of inputs) {
      const ids = lists.get(input.id);
      if (!ids) continue;
      rows.push({
        page_id: input.id, printed_revision: printedRevision, look_alike_ids: ids,
        comparison_key: lookAlikeKey(group, input.page, input.contract, input.writing),
      });
    }
  }
  return { pages: pages.length, rows };
}

export async function storeLookAlikeRows(db: Client, rows: ListRow[]) {
  if (!rows.length) return;
  const { error } = await db.from("scan_page_look_alikes").upsert(rows, { onConflict: "page_id" });
  if (error) throw new Error("look-alikes: lists could not be written");
}
