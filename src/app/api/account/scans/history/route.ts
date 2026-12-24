import { isUuid } from "@/lib/workbook-content";
import { scanSession, scanJson } from "@/lib/scan-photo-server";
import { markingAccess } from "@/lib/scan-marking-server";
import { scanHistoryStore } from "@/lib/scan-history-reader";
import { scanHistoryVersion } from "@/lib/scan-history-version";
import { HISTORY_LIST_PAGES, readScanHistory, WHOLE_BOOK_PAGES } from "@/lib/scan-history";
export async function GET(request: Request) {
  const session = await scanSession(), q = new URL(request.url).searchParams;
  const child = q.get("child"), workbook = q.get("workbook") || undefined, after = q.get("after") || undefined, status = q.get("status") || "all";
  const known = q.get("known"), limit = q.get("all") === "1" && workbook ? WHOLE_BOOK_PAGES : HISTORY_LIST_PAGES, now = Date.now();
  if (!child || !isUuid(child) || (workbook && !isUuid(workbook)) || (after && !isUuid(after)) || !["all", "review", "failed"].includes(status) || (known && !/^[0-9a-f]{64}$/.test(known))) return scanJson({ error: "invalid" }, 400);
  if (!await markingAccess(session.admin, session.parent, process.env, { child })) return scanJson({ error: "refused" }, 404);
  try {
    const state = await scanHistoryVersion(session.admin, session.parent, { child, workbook, status, after, limit }, now);
    if (!state) return scanJson({ error: "refused" }, 404);
    if (known && state.version === known) return await session.active() ? scanJson({ unchanged: true }) : scanJson({ error: "refused" }, 404);
    const result = await readScanHistory(scanHistoryStore(session.admin, { parent: session.parent }), { child, workbook, after, status: status as "all" | "review" | "failed", scannedOnly: true }, now, limit);
    if (!result || !await session.active()) return scanJson({ error: "refused" }, 404);
    return scanJson({ pages: result.pages, counts: result.counts, after: result.after, version: state.version });
  } catch { return scanJson({ error: "unavailable" }, 503); }
}
