import { adminSession } from "@/lib/admin-store";
import { scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { cleanupScanPhoto, SCAN_BUCKET, scanPath } from "@/lib/scan-photo-server";
import { adminClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";

type Context = RouteContext<"/api/admin/scans/manual-review/[id]">;

export async function GET(_request: Request, { params }: Context) {
  const admin = scanManualReviewEnabled() && await adminSession();
  const { id } = await params;
  if (!admin || !isUuid(id)) return new Response(null, { status: 404 });
  const db = adminClient();
  if (!db) return new Response(null, { status: 503 });
  const { data, error } = await db.rpc("scan_manual_review_queue", { p_id: id });
  if (error) return new Response(null, { status: 503 });
  const row = data[0];
  if (!row) return new Response(null, { status: 404 });
  const image = await db.storage.from(SCAN_BUCKET).download(scanPath(row.parent_id, id));
  if (image.error) return new Response(null, { status: 404 });
  return new Response(image.data, {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(request: Request, { params }: Context) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 403 });
  const admin = scanManualReviewEnabled() && await adminSession();
  const { id } = await params;
  if (!admin || !isUuid(id)) return new Response(null, { status: 404 });
  const db = adminClient();
  if (!db) return new Response(null, { status: 503 });
  const { data, error } = await db.rpc("place_scan_manual_review", { p_id: id, p_actor: admin.userId });
  if (error) return new Response(null, { status: 503 });
  const placed = data[0];
  if (!placed) return new Response(null, { status: 409 });
  await cleanupScanPhoto(db, placed.parent_id, placed.old_photo_id).catch(() => {});
  return Response.redirect(new URL("/admin/scans/manual-review", request.url), 303);
}
