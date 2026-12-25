import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { buildLookAlikeRows, storeLookAlikeRows } from "@/lib/scan-look-alikes-store";
import { isUuid, WORKBOOK_FILES_BUCKET } from "@/lib/workbook-content";

async function main() {
  const { values, positionals } = parseArgs({
    options: { "dry-run": { type: "boolean" }, apply: { type: "boolean" } },
    allowPositionals: true,
  });
  if (Boolean(values.apply) === Boolean(values["dry-run"]) || !positionals.length || !positionals.every(isUuid)) {
    throw new Error("Usage: node scripts/backfill-scan-look-alikes.mjs (--dry-run | --apply) <workbook-uuid> [...]");
  }

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY.");
  const db = createClient<Database>(url, key, { auth: { persistSession: false } });
  const bucket = db.storage.from(WORKBOOK_FILES_BUCKET);
  for (const [i, workbookId] of [...new Set(positionals)].entries()) {
    const { data, error } = await db.from("workbooks").select("printed_revision")
      .eq("id", workbookId).in("status", ["printed", "shipped"]).maybeSingle();
    if (error || !data?.printed_revision) throw new Error(`Book ${i + 1} has no readable issued revision.`);
    const { rows, pages } = await buildLookAlikeRows(db, { workbookId, printedRevision: data.printed_revision }, async (path) => {
      const { data, error } = await bucket.download(path);
      return error ? null : new Uint8Array(await data.arrayBuffer());
    });
    if (values.apply) await storeLookAlikeRows(db, rows);
    const counts = [0, 1, 2].map((n) => rows.filter((row) => row.look_alike_ids.length === n).length);
    const longest = Math.max(0, ...rows.map((row) => row.look_alike_ids.length));
    console.log(`Book ${i + 1}: ${values.apply ? "stored" : "would store"} ${rows.length}/${pages} lists (0, 1, 2, 3+ matches: ${counts.join(", ")}, ${rows.length - counts.reduce((sum, n) => sum + n, 0)}; longest ${longest}). ${pages - rows.length} pages keep full comparison.`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Look-alike backfill failed.");
  process.exitCode = 1;
});
