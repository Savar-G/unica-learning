/**
 * Copies every object from Supabase Storage bucket `curriculum-reference` to Cloudflare R2
 * with `x-amz-meta-sha256` metadata, verifies 100% of objects in R2 against SHA-256, and
 * (only when `--delete-source` is passed and 0 errors occurred) deletes the source objects
 * from Supabase Storage.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SECRET_KEY=... \
 *   R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
 *   node scripts/migrate-curriculum-reference-to-r2.mjs [--concurrency 8] [--delete-source]
 */
import { createClient } from "@supabase/supabase-js";
import { parseArgs } from "node:util";
import type { Database } from "@/lib/database";
import { REFERENCE_BUCKET, REFERENCE_TABLE } from "@/lib/reference-record/import";
import { createR2PhotoStore, readR2Config } from "@/lib/reference-record/r2";
import { sha256Hex } from "@/lib/reference-record/read-file";

async function listAllSupabaseObjects(
  db: ReturnType<typeof createClient<Database>>,
  prefix = "",
): Promise<Array<{ path: string; mime: string }>> {
  const results: Array<{ path: string; mime: string }> = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.storage.from(REFERENCE_BUCKET).list(prefix, { limit: pageSize, offset });
    if (error) throw new Error(`Failed listing Supabase ${REFERENCE_BUCKET}/${prefix}: ${error.message}`);
    const entries = data ?? [];
    for (const entry of entries) {
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) {
        // Folder entry — recurse.
        results.push(...(await listAllSupabaseObjects(db, fullPath)));
      } else {
        const mime = (entry.metadata as { mimetype?: string } | null)?.mimetype || "application/octet-stream";
        results.push({ path: fullPath, mime });
      }
    }
    if (entries.length < pageSize) break;
  }
  return results;
}

async function listAllReferencedPaths(db: ReturnType<typeof createClient<Database>>): Promise<string[]> {
  const paths: string[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from(REFERENCE_TABLE)
      .select("path")
      .not("path", "is", null)
      .order("source_ref", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Failed reading ${REFERENCE_TABLE}: ${error.message}`);
    const rows = data ?? [];
    for (const r of rows) if (r.path) paths.push(r.path);
    if (rows.length < pageSize) break;
  }
  return paths;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      concurrency: { type: "string", default: "8" },
      "delete-source": { type: "boolean", default: false },
    },
  });

  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  const r2Config = readR2Config(process.env);
  if (!url || !key || !r2Config) {
    console.error("Set SUPABASE_URL, SUPABASE_SECRET_KEY, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY.");
    process.exitCode = 1;
    return;
  }

  const concurrency = Math.max(1, Math.min(20, Number.parseInt(values.concurrency, 10) || 8));
  const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const r2 = createR2PhotoStore(r2Config);

  console.log(`Listing all objects in Supabase bucket "${REFERENCE_BUCKET}"...`);
  const objects = await listAllSupabaseObjects(db);
  console.log(`Found ${objects.length} objects in Supabase Storage.`);

  let copied = 0;
  let skipped = 0;
  let failed = 0;
  let nextIdx = 0;
  const failures: string[] = [];

  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIdx++;
      if (idx >= objects.length) return;
      const item = objects[idx];
      try {
        const existingSha = await r2.objectSha256(item.path);
        if (existingSha) {
          skipped++;
        } else {
          const { data, error } = await db.storage.from(REFERENCE_BUCKET).download(item.path);
          if (error || !data) throw new Error(error?.message ?? "empty download");
          const bytes = new Uint8Array(await data.arrayBuffer());
          const expectedSha = sha256Hex(bytes);
          await r2.uploadObject(item.path, bytes, item.mime);
          const verifiedSha = await r2.objectSha256(item.path);
          if (verifiedSha !== expectedSha) {
            throw new Error(`SHA-256 mismatch after upload: expected ${expectedSha}, got ${verifiedSha}`);
          }
          copied++;
        }
        const done = copied + skipped + failed;
        if (done % 50 === 0 || done === objects.length) {
          console.log(`Progress: ${done}/${objects.length} (copied=${copied}, skipped=${skipped}, failed=${failed})`);
        }
      } catch (err) {
        failed++;
        failures.push(`${item.path}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (failed > 0) {
    console.error(`Migration finished with ${failed} failures:\n${failures.slice(0, 20).join("\n")}`);
    process.exitCode = 1;
    return;
  }

  // Verify every row in bank_reference_images exists in R2 before allowing any deletion.
  const refPaths = await listAllReferencedPaths(db);
  console.log(`Verifying all ${refPaths.length} bank_reference_images paths exist in R2...`);
  let missingInR2 = 0;
  let verifyIdx = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (true) {
        const i = verifyIdx++;
        if (i >= refPaths.length) return;
        const sha = await r2.objectSha256(refPaths[i]);
        if (!sha) {
          missingInR2++;
          console.error(`MISSING in R2: ${refPaths[i]}`);
        }
      }
    }),
  );

  if (missingInR2 > 0) {
    console.error(`Refusing to delete source objects: ${missingInR2} referenced paths missing in R2.`);
    process.exitCode = 1;
    return;
  }

  console.log(`Verified 100% (${refPaths.length}/${refPaths.length} referenced paths present in R2 with SHA-256 metadata).`);

  if (values["delete-source"] && objects.length > 0) {
    console.log(`Deleting ${objects.length} migrated objects from Supabase bucket "${REFERENCE_BUCKET}"...`);
    let deleted = 0;
    for (let i = 0; i < objects.length; i += 100) {
      const batch = objects.slice(i, i + 100).map((o) => o.path);
      const { error } = await db.storage.from(REFERENCE_BUCKET).remove(batch);
      if (error) throw new Error(`Failed deleting batch at ${i}: ${error.message}`);
      deleted += batch.length;
    }
    console.log(`Deleted ${deleted} objects from Supabase Storage "${REFERENCE_BUCKET}".`);
  } else if (!values["delete-source"]) {
    console.log("Dry-keep mode: source objects retained in Supabase. Re-run with --delete-source to clear Supabase Storage.");
  }
}

await main();
