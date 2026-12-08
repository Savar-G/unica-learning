import { createClient } from "@supabase/supabase-js";
import { parseArgs } from "node:util";
import type { Database } from "@/lib/database";
import { formatImportResult, importReferenceRecords } from "@/lib/reference-record";
import { createDisabledPhotoStore, createR2PhotoStore, readR2Config } from "@/lib/reference-record/r2";
import { createSupabaseReferenceStore } from "@/lib/reference-record/store";

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      records: { type: "string" },
      photos: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      replace: { type: "boolean", default: false },
    },
  });

  if (!values.records) {
    console.error(
      "Usage: npm run reference:import -- --records <folder> [--photos <folder>] [--dry-run] [--replace]\n" +
        "  --replace  update an existing row when it differs from the files. A changed photo goes to a new object. Never deletes. Run with --dry-run --replace first.",
    );
    process.exitCode = 1;
    return;
  }

  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) {
    console.error(
      "Missing SUPABASE_URL or SUPABASE_SECRET_KEY. Set both environment variables before running reference:import.",
    );
    process.exitCode = 1;
    return;
  }

  const r2Config = readR2Config(process.env);
  if (values.photos && !r2Config) {
    console.error(
      "Missing Cloudflare R2 credentials for --photos. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY (optional: R2_BUCKET, default curriculum-reference).",
    );
    process.exitCode = 1;
    return;
  }

  const db = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const photoStore = r2Config
    ? createR2PhotoStore(r2Config)
    : createDisabledPhotoStore("Reference photos live in Cloudflare R2; set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY.");
  const store = createSupabaseReferenceStore(db, () => new Date(), photoStore);

  const result = await importReferenceRecords({
    recordsDir: values.records,
    photosDir: values.photos,
    dryRun: values["dry-run"],
    replace: values.replace,
    store,
  });

  const output = formatImportResult(result);
  if (result.ok) {
    console.log(output);
  } else {
    console.error(output);
    process.exitCode = 1;
  }
}

await main();
