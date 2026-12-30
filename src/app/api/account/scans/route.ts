import { monitorProduct, productAfter } from "@/lib/product-monitoring";
import { markingAccess } from "@/lib/scan-marking-server";
import { isUuid } from "@/lib/workbook-content";
import { scanSession, scanJson } from "@/lib/scan-photo-server";
import { admissionObstacle, scanObstacle } from "@/lib/scan-obstacle";
import { scanChecksAccess } from "@/lib/scan-marking-access";
import { scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { readScanStack, withSavedPhotos, withTeamPages } from "@/lib/scan-stack-server";
import { after } from "next/server";
import { sendDuePhotos } from "@/lib/scan-send";
import { markSentPhotos, sendMarkingStart } from "@/lib/scan-send-marking";
import { marksReadyEmailOn, marksSeen } from "@/lib/marks-ready-server";

async function sendDue(session: Awaited<ReturnType<typeof scanSession>>, startedAt: number) {
  try {
    const due = await sendDuePhotos(session.admin, { parent: session.parent });
    const start: string[] = [];
    for (const c of due.flatMap((d) => d.byChild)) start.push(...await sendMarkingStart(session.admin, session.parent, c.child, c.sent));
    const parent = session.parent;
    if (start.length) productAfter(after, () => markSentPhotos(parent, start, startedAt), "scan.recovery_failed", { step: "marking" });
  } catch { monitorProduct("scan.recovery_failed", { step: "send" }); }
}

export async function POST(request: Request) {
  const session = await scanSession();
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  try {
    const { id, child, bytes } = await request.json();
    if (!isUuid(id) || !isUuid(child) || !Number.isSafeInteger(bytes)) return scanJson({ error: "refused" }, 400);
    if (!await session.childOpen(child)) return scanJson({ error: "refused" }, 404);
    const { data, error } = await session.admin.rpc("admit_scan_photo_v2", { p_parent: session.parent, p_child: child, p_id: id, p_bytes: bytes });
    if (error) { monitorProduct("scan.upload_failed"); return scanJson({ error: "unavailable" }, 503); }
    if (!["reserved", "processing", "pending", "saved"].includes(data)) {
      scanObstacle(session.admin, session.parent, child, admissionObstacle(data));
      return scanJson({ error: data }, 429);
    }
    return scanJson({ state: data, id });
  } catch { return scanJson({ error: "refused" }, 400); }
}

export async function GET(request: Request) {
  const startedAt = Date.now();
  const session = await scanSession({ shareReads: true });
  const query = new URL(request.url).searchParams, child = query.get("child");
  if (!child || !isUuid(child)) return scanJson({ error: "refused" }, 400);
  if (!await session.childOpen(child)) return scanJson({ error: "refused" }, 404);
  if (query.get("due") === "1") await sendDue(session, startedAt);
  try {
    const checks = await scanChecksAccess(session.admin, session.parent, process.env, { child }, undefined, session.reads);
    const [marking, stack, reviews] = await Promise.all([
      markingAccess(session.admin, session.parent, process.env, { child }, undefined, session.reads),
      readScanStack(session.admin, session.parent, child, checks),
      scanManualReviewEnabled() ? session.admin.rpc("scan_review_offers", { p_parent: session.parent, p_child: child }) : null,
    ]);
    if (reviews?.error) throw new Error("scan_review_offers");
    const reviewOffers = await withSavedPhotos(session.admin, session.parent, reviews?.data ?? []);
    const placed = new Set(reviewOffers.filter((offer) => offer.placed).map((offer) => offer.photo_id));
    const photos = placed.size ? stack.photos.map((photo) => placed.has(photo.id) && !photo.sentAt
      ? { ...photo, check: "none", reason: null, photoCheckRequired: false } : photo) : stack.photos;
    const scanned = await withTeamPages(session.admin, session.parent, stack.scanned, reviewOffers);
    if (marksReadyEmailOn()) productAfter(after, () => marksSeen(session.admin, session.parent, { child }), "scan.recovery_failed", { step: "notice" });
    return scanJson({ checks, marking, ...stack, photos, scanned, ...(reviews ? { reviewOffers } : {}) });
  } catch { monitorProduct("dashboard.request_failed", { step: "stack" }); return scanJson({ error: "unavailable" }, 503); }
}
