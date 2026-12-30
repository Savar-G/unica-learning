import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { monitorProduct } from "@/lib/product-monitoring";
import { reviewableRetake, runScanCrops } from "@/lib/scan-crops";
import { scanCropStore } from "@/lib/scan-crops-store";
import { scanChecksAccess } from "@/lib/scan-marking-access";
import { scanAccessReads } from "@/lib/scan-pages-access";
import { startPhotoCheck } from "@/lib/scan-photo-check-start";

const ROWS_PER_READ = 200;
const BACKGROUND_ATTEMPTS = 3;

async function finishedChecks(db: SupabaseClient<Database>, after: string) {
  const now = new Date().toISOString();
  const { data, error } = await db.from("scan_calibrations")
    .select("photo_id,parent_id,state,attempts,reason:result->>reason,retakeCause:result->details->>retakeCause,qrRead:result->details->qrRead,qrPatches:result->details->qrPatches,scan_photos!inner(child_id)")
    .in("state", ["refused", "running"]).not("finished_at", "is", null).lt("lease_until", now)
    .eq("scan_photos.state", "saved").is("scan_photos.sent_at", null).is("scan_photos.send_after", null).gt("scan_photos.expires_at", now)
    .gt("photo_id", after).order("photo_id").limit(ROWS_PER_READ);
  if (error) throw new Error("scan recovery: read");
  return data;
}

export async function recoverRefusedScans(db: SupabaseClient<Database>, startBy: number): Promise<void> {
  const store = scanCropStore(db), reads = scanAccessReads(db);
  let after = "00000000-0000-0000-0000-000000000000";
  while (Date.now() < startBy) {
    const rows = await finishedChecks(db, after);
    if (!rows.length) return;
    for (const row of rows) {
      if (Date.now() >= startBy) return;
      const parent = row.parent_id, photo = after = row.photo_id;
      if (row.state === "running" ? row.attempts >= BACKGROUND_ATTEMPTS : !reviewableRetake(row.reason, row)) continue;
      try {
        if (!await scanChecksAccess(db, parent, process.env, { child: row.scan_photos.child_id }, undefined, reads)) continue;
        const preview = await runScanCrops(store, { parent, photo }, randomUUID());
        if (preview.status === "ready") await startPhotoCheck(db, parent, photo, (run) => run());
      } catch { monitorProduct("scan.recovery_failed", { photoId: photo, step: "check" }); }
    }
  }
}
