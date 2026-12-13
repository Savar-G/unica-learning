import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { buildLookAlikeRows, storeLookAlikeRows } from "@/lib/scan-look-alikes-store";
import { WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";

// Bounded well inside the 10-minute database lease (claim_scan_look_alike_book).
export const INDEX_BUDGET_MS = 3 * 60_000;

/** One idle turn. The database lease expires after failure, timeout or an interrupted worker. */
export async function indexNextLookAlikeBook(
  client: (signal: AbortSignal) => SupabaseClient<Database>,
  budgetMs = INDEX_BUDGET_MS,
): Promise<void> {
  const deadline = performance.now() + budgetMs;
  const controller = new AbortController();
  const { signal } = controller;
  const timeout = new Error("look-alike indexing ran out of time");
  const checkBudget = () => {
    signal.throwIfAborted();
    // Check the clock during CPU work too, when the timer callback cannot run yet.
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

  async function index() {
    const claim = await db.rpc("claim_scan_look_alike_book").maybeSingle();
    checkBudget();
    if (claim.error) throw new Error("could not claim look-alike indexing");
    if (!claim.data) return;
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
  }

  try {
    await Promise.race([index(), expired]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
