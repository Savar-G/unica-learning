import { isUuid } from "@/lib/workbook-content";
import { scanSession, scanJson } from "@/lib/scan-photo-server";
import { HOLD_SECONDS, MAX_HOLD_SECONDS } from "@/lib/scan-send";

export async function POST(request: Request) {
  const session = await scanSession();
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  let body: { ids?: unknown; undo?: unknown; release?: unknown; seconds?: unknown };
  try { body = await request.json(); } catch { return scanJson({ error: "refused" }, 400); }
  const { ids, undo, release, seconds = HOLD_SECONDS } = body ?? {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(isUuid)) return scanJson({ error: "refused" }, 400);
  if (!Number.isSafeInteger(seconds) || (seconds as number) < 1 || (seconds as number) > MAX_HOLD_SECONDS) return scanJson({ error: "refused" }, 400);
  const unique = [...new Set(ids as string[])];
  const { data, error } = undo === true
    ? await session.admin.rpc("unhold_scan_photos", { p_parent: session.parent, p_ids: unique })
    : release === true ? await session.admin.rpc("release_scan_holds", { p_parent: session.parent, p_ids: unique })
      : await session.admin.rpc("hold_scan_photos", { p_parent: session.parent, p_ids: unique, p_seconds: seconds as number });
  if (error) return scanJson({ error: "unavailable" }, 503);
  return scanJson(undo === true || release === true ? { released: data ?? [] } : { held: data ?? [] });
}
