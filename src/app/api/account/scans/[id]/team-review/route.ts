import { scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { scanJson, scanSession } from "@/lib/scan-photo-server";
import { isUuid } from "@/lib/workbook-content";

export async function POST(request: Request, { params }: RouteContext<"/api/account/scans/[id]/team-review">) {
  if (!scanManualReviewEnabled()) return scanJson({ error: "refused" }, 404);
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  const session = await scanSession();
  const { id } = await params;
  if (!isUuid(id) || !await session.photoOpen(id)) return scanJson({ error: "refused" }, 404);
  const result = await session.admin.rpc("request_scan_manual_review", { p_parent: session.parent, p_id: id });
  return result.error ? scanJson({ error: "unavailable" }, 503)
    : result.data ? scanJson({ status: "received" }) : scanJson({ error: "refused" }, 404);
}
