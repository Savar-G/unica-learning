import { isUuid } from "@/lib/workbook-content";
import { scanSession, scanJson } from "@/lib/scan-photo-server";
import { scanChecksAccess } from "@/lib/scan-marking-access";
import { checkedReady, isScanPart, scanPartPath } from "@/lib/scan-crops";
import { currentSheetCheck } from "@/lib/scan-marking";
import { deliverScanFile } from "@/lib/scan-image-delivery";

export async function GET(_request: Request, { params }: RouteContext<"/api/account/scans/[id]/preview/[part]">) {
  const session = await scanSession();
  const { id, part } = await params;
  if (!isUuid(id) || !isScanPart(part) || !await scanChecksAccess(session.admin, session.parent, process.env, { photo: id })) return scanJson({ error: "refused" }, 404);
  return deliverScanFile(session, id, async (photo) => {
    const { data } = await session.admin.from("scan_calibrations")
      .select("state,lease_token,parts:result->parts,sheetCheck:result->sheetCheck")
      .eq("photo_id", id).eq("parent_id", photo.parent_id).maybeSingle();
    const parts = data?.parts ?? [];
    const checked = photo.sent_at ? currentSheetCheck(data) : checkedReady(data);
    return data?.state === "ready" && checked && parts.includes(part) ? scanPartPath(photo.parent_id, id, data.lease_token, part) : null;
  });
}
