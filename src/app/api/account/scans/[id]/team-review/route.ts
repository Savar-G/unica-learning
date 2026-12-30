import { scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { deliverScanFile } from "@/lib/scan-image-delivery";
import { scanJson, scanPath, scanSession } from "@/lib/scan-photo-server";
import { isUuid } from "@/lib/uuid";
import { monitorProduct } from "@/lib/product-monitoring";

export async function POST(request: Request, { params }: RouteContext<"/api/account/scans/[id]/team-review">) {
  if (!scanManualReviewEnabled()) return scanJson({ error: "refused" }, 404);
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  const session = await scanSession();
  const { id } = await params;
  if (!isUuid(id) || !await session.photoOpen(id)) return scanJson({ error: "refused" }, 404);
  const result = await session.admin.rpc("request_scan_manual_review", { p_parent: session.parent, p_id: id });
  if (result.error) monitorProduct("scan.review_failed", { photoId: id });
  return result.error ? scanJson({ error: "unavailable" }, 503)
    : result.data ? scanJson({ status: "received" }) : scanJson({ error: "refused" }, 404);
}

export async function GET(_request: Request, { params }: RouteContext<"/api/account/scans/[id]/team-review">) {
  if (!scanManualReviewEnabled()) return scanJson({ error: "refused" }, 404);
  const { id } = await params;
  if (!isUuid(id)) return scanJson({ error: "refused" }, 404);
  const session = await scanSession();
  return deliverScanFile(session, id, () => scanPath(session.parent, id), async (photo) => {
    if (!photo || photo.parent_id !== session.parent || photo.state !== "rejected" || !await session.childOpen(photo.child_id)) return false;
    const offers = await session.admin.rpc("scan_review_offers", { p_parent: session.parent, p_child: photo.child_id });
    return !offers.error && offers.data.some(offer => offer.photo_id === id);
  });
}
