import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { cleanupScanPhoto, SCAN_BUCKET, scanPath } from "@/lib/scan-photo-server";
import type { SpreadPage } from "@/lib/scan-photo-image";

export const scanManualReviewEnabled = () => process.env.SCAN_MANUAL_REVIEW_ENABLED === "on";

export async function offerScanManualReview(
  db: SupabaseClient<Database>, parent: string, id: string, old: { id: string; page: string; kind: string }, page: SpreadPage,
) {
  if (!scanManualReviewEnabled() || old.kind !== "refused") return false;
  const staged = await db.rpc("stage_scan_retake", { p_parent: parent, p_id: id, p_old: old.id });
  if (staged.error || !staged.data) return false;
  const uploaded = await db.storage.from(SCAN_BUCKET).upload(scanPath(parent, id), page.bytes, {
    contentType: "image/jpeg", upsert: false, cacheControl: "0",
  });
  if (uploaded.error) return false;
  const retained = await db.rpc("retain_scan_manual_review", {
    p_parent: parent, p_id: id, p_old: old.id, p_page: old.page, p_token: page.token,
    p_width: page.width, p_height: page.height, p_bytes: page.bytes.length,
  });
  // The transaction may have committed even if its response was lost. Let expiry
  // clean up an uncommitted attempt and leave a committed offer for the stack.
  return retained.error || retained.data;
}

export async function discardScanManualReview(db: SupabaseClient<Database>, parent: string, id: string) {
  const discarded = await db.rpc("discard_scan_manual_review", { p_parent: parent, p_id: id });
  if (discarded.error?.code === "PGRST202") return false;
  if (discarded.error) throw new Error("scan_review_discard");
  if (discarded.data) await cleanupScanPhoto(db, parent, id);
  return discarded.data;
}
