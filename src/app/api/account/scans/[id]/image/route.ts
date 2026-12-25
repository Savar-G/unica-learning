import { isUuid } from "@/lib/workbook-content";
import { scanSession, scanJson, scanPath } from "@/lib/scan-photo-server";
import { deliverScanFile } from "@/lib/scan-image-delivery";

const shrink = async (photo: Blob) => (await import("@/lib/scan-photo-thumb")).shrinkScanPhoto(photo);

export async function GET(request: Request, { params }: RouteContext<"/api/account/scans/[id]/image">) {
  const session = await scanSession();
  const { id } = await params;
  const size = new URL(request.url).searchParams.get("size");
  if (!isUuid(id) || (size !== null && size !== "thumb") || !await session.photoOpen(id)) return scanJson({ error: "refused" }, 404);
  return deliverScanFile(session, id, (photo) => scanPath(photo.parent_id, id), undefined, size ? shrink : undefined);
}
