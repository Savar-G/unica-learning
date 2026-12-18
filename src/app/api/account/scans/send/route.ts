import { monitorProduct, productAfter } from "@/lib/product-monitoring";
import { after } from "next/server";
import { isUuid } from "@/lib/workbook-content";
import { scanSession, scanJson } from "@/lib/scan-photo-server";
import { markSentPhotos, sendMarkingStart, SEND_MARKING_MAX_PHOTOS } from "@/lib/scan-send-marking";
import { ReportedScanSendError, sendFamilyPhotos } from "@/lib/scan-send";

// External (Next.js / Vercel Hobby): after() shares the route handler's maxDuration budget (300 s max on Vercel Hobby Fluid Compute).
export const maxDuration = 300;

export async function POST(request: Request) {
  const startedAt = Date.now();
  const session = await scanSession();
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  let child: unknown, ids: unknown;
  try { ({ child, ids } = await request.json()); } catch { return scanJson({ error: "refused" }, 400); }
  if ((child !== undefined && !isUuid(child)) || !Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(isUuid)) return scanJson({ error: "refused" }, 400);
  const { admin, parent } = session;
  let result;
  try {
    result = await sendFamilyPhotos(admin, parent, ids as string[], process.env);
  } catch (error) {
    if (!(error instanceof ReportedScanSendError)) monitorProduct("scan.send_failed");
    return scanJson({ error: "unavailable" }, 503);
  }
  if (!result.open) return scanJson({ error: "refused" }, 404);
  let start: string[] = [];
  for (const c of result.byChild) start.push(...await sendMarkingStart(admin, parent, c.child, c.sent));
  start = start.slice(0, SEND_MARKING_MAX_PHOTOS);
  if (start.length) {
    const photos = start;
    if (!productAfter(after, () => markSentPhotos(parent, photos, startedAt), "scan.recovery_failed", { step: "marking" })) start = [];
  }
  return scanJson({ sent: result.sent, marking: start.length });
}
