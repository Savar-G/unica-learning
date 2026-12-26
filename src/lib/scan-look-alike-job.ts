import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { buildLookAlikeRows, storeLookAlikeRows } from "@/lib/scan-look-alikes-store";
import { WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";

export const INDEX_BUDGET_MS = 3 * 60_000;

export async function indexNextLookAlikeBook(
  client: (signal: AbortSignal) => SupabaseClient<Database>,
  budgetMs = INDEX_BUDGET_MS,
): Promise<boolean> {
  const deadline = performance.now() + budgetMs;
  const controller = new AbortController();
  const { signal } = controller;
  const timeout = new Error("look-alike indexing ran out of time");
  const checkBudget = () => {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw timeout;
  };
  const db = client(signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(timeout);
      reject(timeout);
    }, Math.max(0, deadline - performance.now()));
  });

  async function index(): Promise<boolean> {
    const claim = await db.rpc("claim_scan_look_alike_book").maybeSingle();
    checkBudget();
    if (claim.error) throw new Error("could not claim look-alike indexing");
    if (!claim.data) return false;
    const { book_id: workbookId, revision: printedRevision, lease_until: lease } = claim.data;
    const bucket = db.storage.from(WORKBOOK_FILES_BUCKET);
    const { rows } = await buildLookAlikeRows(db, { workbookId, printedRevision }, async (path) => {
      const { data, error } = await bucket.download(path);
      return error ? null : new Uint8Array(await data.arrayBuffer());
    }, checkBudget);
    checkBudget();
    await storeLookAlikeRows(db, rows);
    checkBudget();
    const finished = await db.from("scan_look_alike_index_runs").update({ retry_after: null })
      .eq("workbook_id", workbookId).eq("printed_revision", printedRevision).eq("retry_after", lease);
    if (finished.error) throw new Error("could not finish look-alike indexing");
    return true;
  }

  try {
    return await Promise.race([index(), expired]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
