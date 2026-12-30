import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { runScanCrops } from "@/lib/scan-crops";
import { scanCropStore } from "@/lib/scan-crops-store";
import { scanChecksDecision } from "@/lib/scan-marking-access";
import { storedScanPrintContract } from "@/lib/workbook-print-contract";
import { markSentPhotos } from "@/lib/scan-send-marking";
import { monitorProduct, productAfter } from "@/lib/product-monitoring";

import { adminSession } from "@/lib/admin-store";
import { scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { cleanupScanPhoto, SCAN_BUCKET, scanPath } from "@/lib/scan-photo-server";
import { adminClient } from "@/lib/supabase-auth";
import { isUuid } from "@/lib/workbook-content";

export const maxDuration = 300;

type Context = RouteContext<"/api/admin/scans/manual-review/[id]">;

export async function GET(request: Request, { params }: Context) {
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
  let body = image.data;
  if (new URL(request.url).searchParams.get("size") === "thumbnail") {
    const { default: sharp } = await import("sharp");
    const bytes = await sharp(await body.arrayBuffer(), { limitInputPixels: 48_000_000 })
      .autoOrient().resize({ width: 720, height: 960, fit: "inside", withoutEnlargement: true }).jpeg().toBuffer();
    body = new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
  }
  const [currentAdmin, currentItem] = await Promise.all([
    adminSession(), db.rpc("scan_manual_review_queue", { p_id: id }),
  ]);
  if (currentAdmin?.userId !== admin.userId || currentItem.data?.[0]?.parent_id !== row.parent_id) {
    return new Response(null, { status: 404 });
  }
  return new Response(body, {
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
  const action = new URL(request.url).searchParams.get("action");
  const failed = (code: "scan.review_failed" | "scan.check_failed" | "scan.send_failed" = "scan.review_failed") => {
    monitorProduct(code, { photoId: id });
    return new Response(null, { status: 503 });
  };
  if (action === "dismiss") {
    const result = await db.rpc("dismiss_scan_manual_review", { p_id: id, p_actor: admin.userId });
    if (result.error) return failed();
    if (!result.data) return new Response(null, { status: 409 });
    if (!await cleanupScanPhoto(db, result.data, id)) return failed();
    return Response.redirect(new URL("/admin/scans/manual-review", request.url), 303);
  }
  if (action !== null) return new Response(null, { status: 400 });
  const started = Date.now();
  const form = await request.formData().catch(() => null);
  if (!form) return new Response(null, { status: 400 });
  const book = Number(form.get("book")), page = Number(form.get("page"));
  if (![book, page].every(value => Number.isSafeInteger(value) && value > 0)) return new Response(null, { status: 400 });
  const photo = await db.from("scan_photos").select("parent_id,child_id").eq("id", id).maybeSingle();
  if (photo.error) return failed();
  if (!photo.data) return new Response(null, { status: 409 });
  const { parent_id: parent, child_id: child } = photo.data;
  const access = await scanChecksDecision(db, parent, process.env, { child });
  if (!access.open) return access.reason === "read_failed" ? failed() : new Response(null, { status: 403 });

  const target = await db.from("workbook_pages")
    .select("workbook_id,image_width,image_height,image_path,qr_token,print_contract,workbooks!inner(generator,printed_revision)")
    .eq("parent_id", parent).eq("workbooks.parent_id", parent).eq("workbooks.child_id", child)
    .eq("workbooks.status", "shipped").eq("workbooks.number", book).eq("page_number", page).maybeSingle();
  if (target.error) return failed();
  const row = target.data;
  if (!row?.workbooks.printed_revision || !row.image_path || !row.qr_token) return new Response(null, { status: 409 });
  const image = row.image_width && row.image_height ? { width: row.image_width, height: row.image_height } : null;
  const contract = storedScanPrintContract(row.print_contract, { workbookId: row.workbook_id, page, image }, row.workbooks.generator);
  if (!contract || contract === "unsupported") return new Response(null, { status: 409 });
  const { data, error } = await db.rpc("place_review_on_page", { p_id: id, p_actor: admin.userId, p_book: book, p_page: page });
  if (error) return failed();
  const placed = data[0];
  if (!placed) return new Response(null, { status: 409 });
  if (placed.already_sent) return Response.redirect(new URL("/admin/scans/manual-review", request.url), 303);
  if (placed.old_photo_id) await cleanupScanPhoto(db, placed.parent_id, placed.old_photo_id).catch(() => {});
  const checked = await runScanCrops(scanCropStore(db), { parent: placed.parent_id, photo: id }, randomUUID(), { manualPlacement: true });
  if (checked.status !== "ready") return failed("scan.check_failed");
  const sent = await db.rpc("send_scan_photos", { p_parent: placed.parent_id, p_child: placed.child_id, p_ids: [id] });
  if (sent.error || !sent.data.includes(id)) return failed("scan.send_failed");
  productAfter(after, () => markSentPhotos(placed.parent_id, [id], started), "scan.recovery_failed", { photoId: id, step: "marking" });
  return Response.redirect(new URL("/admin/scans/manual-review", request.url), 303);
}
