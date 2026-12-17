import "server-only";
import { monitorProduct } from "@/lib/product-monitoring";
import { photoCheckView } from "@/lib/scan-photo-check";
import { photoCheckClient } from "@/lib/scan-photo-check-store";
import { scanPhotoIsActive } from "@/lib/scan-photo-active";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readRetakeCause } from "@/lib/scan-retake-cause";
import { checkedReady, type ScanRefusal } from "@/lib/scan-crops";
import { dayPages, type DayPage, type PageMarks, type StackPhoto } from "@/lib/scan-stack";
import { currentSheetCheck, markingPageView } from "@/lib/scan-marking";
import { scanMarkingStore } from "@/lib/scan-marking-store";

// The Scan pages stack's read (round r565): one child's active photos with their check, and the printed pages of the days
// they belong to, in five reads whatever the number of photos. Server only, on the secret key: every read names the family.
// The check comes from the stored calibration (S2b) and only for families that have checks (`checks`, D-252).

// (Every reason the crop job stores: a record, so a new reason cannot be left out and shown as "failed".)
const REFUSALS: Record<ScanRefusal, true> = {
  "marks-missing": true, "marks-inconsistent": true, "page-mismatch": true, "orientation-unclear": true, "ambiguous-page": true, "corner-covered": true, retake: true,
  "qr-mismatch": true, "another-page": true, faint: true, "printed-page-changed": true, "check-timeout": true, failed: true,
};
const refusal = (r: unknown): ScanRefusal => (typeof r === "string" && Object.hasOwn(REFUSALS, r) ? r as ScanRefusal : "failed");

/**
 * A photo's check as the stack shows it. A ready result made before today's sheet check (#456) is not ready: it shows as
 * being checked, and the stack's next check runs the job, which checks it again.
 */
export function stackCheck(c: { state: string; printed_revision: string; sheetCheck?: unknown } | null, photoRevision: string | null, checks: boolean, sent = false): StackPhoto["check"] {
  if (!checks) return "none";
  if (!c || c.state === "running") return "checking";
  // A calibration of another printing does not count for this photo (S2b).
  if (c.printed_revision !== photoRevision) return "unavailable";
  if (c.state !== "ready") return "refused";
  const version = { sheetCheck: c.sheetCheck };
  // Sent pages keep their stored preview and marks. Unsent pages recheck under the new version.
  return (sent ? currentSheetCheck(version) : checkedReady(version)) ? "ready" : "checking";
}

/** A page's marks summary from its marking view (#915): what the stack's tiles and the day's score line show. */
export function pageMarks(view: { completion: { status: string; total: number }; counts: { scored: number; teamChecks: number; pending: number }; items: readonly { result: string | null }[] }): PageMarks {
  const right = view.items.filter((i) => i.result === "right").length;
  const toPractise = view.items.filter((i) => i.result === "wrong" || i.result === "blank").length;
  return { right, scored: view.counts.scored, total: view.completion.total, toPractise, waiting: view.counts.pending + view.counts.teamChecks, automaticPending: view.counts.pending, complete: view.completion.status === "complete" };
}

export interface StackRead { photos: StackPhoto[]; pages: DayPage[] }

export async function readScanStack(db: SupabaseClient<Database>, parent: string, child: string, checks: boolean, now = Date.now()): Promise<StackRead> {
  const rows = await db.from("scan_photos").select("id,page_id,workbook_id,state,created_at,expires_at,printed_revision,sent_at,photo_check")
    .eq("parent_id", parent).eq("child_id", child).in("state", ["pending", "saved"]).order("created_at", { ascending: false }).limit(100);
  if (rows.error) throw new Error("scan_stack_read");
  const live = rows.data.filter((p) => p.page_id && p.workbook_id && scanPhotoIsActive(p, now));
  // The day strip (#915) shows the child's newest shipped book even before its first photo, so the pages of that book are
  // read beside the books the photos are in. No shipped book and no photo: nothing to show.
  // A failed read of the newest book only leaves the strip empty until the first photo; it never stops the stack.
  let newestIds: string[] = [];
  try {
    const newest = await db.from("workbooks").select("id").eq("parent_id", parent).eq("child_id", child).eq("status", "shipped")
      .order("number", { ascending: false }).limit(1);
    if (newest.error) monitorProduct("dashboard.request_failed", { step: "stack" });
    if (!newest.error && newest.data) newestIds = newest.data.map((w) => w.id);
  } catch { monitorProduct("dashboard.request_failed", { step: "stack" }); }
  const books = [...new Set([...live.map((p) => p.workbook_id!), ...newestIds])];
  if (!books.length) return { photos: [], pages: [] };
  const [workbooks, printed, calibrations] = await Promise.all([
    db.from("workbooks").select("id,number").eq("parent_id", parent).in("id", books),
    db.from("workbook_pages").select("id,workbook_id,page_number,day_label,page_type").eq("parent_id", parent).in("workbook_id", books),
    checks && live.length
      ? db.from("scan_calibrations").select("photo_id,state,printed_revision,reason:result->>reason,sheetCheck:result->sheetCheck,retakeCause:result->details->>retakeCause").eq("parent_id", parent).in("photo_id", live.map((p) => p.id))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (workbooks.error || printed.error || calibrations.error) throw new Error("scan_stack_read");
  const number = new Map(workbooks.data.map((w) => [w.id, w.number]));
  const pageNumber = new Map(printed.data.map((p) => [p.id, p.page_number]));
  const calibration = new Map((calibrations.data ?? []).map((c) => [c.photo_id, c]));
  // Sent pages show their marks (#915): the child's current marks, read once for the whole stack, matched per page and
  // printing as the results page matches them. A failed read leaves the marks out; the stack still shows.
  const sent = checks ? live.filter((p) => p.sent_at) : [];
  const marksOf = new Map<string, PageMarks>();
  if (sent.length) {
    try {
      const [marks, jobs] = await Promise.all([scanMarkingStore(db).effective(parent, child),
        // A page whose every answer read blank (scan edge sweep, 2026-11-14) says so instead of "Marking…".
        db.from("scan_marking_jobs").select("photo_id").eq("parent_id", parent).eq("blocked_reason", "unfinished").in("photo_id", sent.map((p) => p.id))]);
      const unfinished = new Set(jobs.error ? [] : jobs.data.map((j) => j.photo_id));
      for (const p of sent) {
        const own = marks.filter((m) => m.expected.identity.workbookId === p.workbook_id && m.expected.identity.pageId === p.page_id && m.expected.identity.printedRevision === p.printed_revision);
        const view = own.length ? pageMarks(markingPageView(own)) : null;
        if (view) marksOf.set(p.id, unfinished.has(p.id) && view.scored === 0 ? { ...view, unfinished: true } : view);
      }
    } catch { monitorProduct("dashboard.request_failed", { step: "marking" }); }
  }
  const photoCheckRequired = checks && Boolean(photoCheckClient());
  const photos: StackPhoto[] = live.map((p) => {
    const c = calibration.get(p.id);
    const check = stackCheck(c ?? null, p.printed_revision, checks, Boolean(p.sent_at));
    const retakeCause = check === "refused" && c?.reason === "retake"
      ? readRetakeCause(c.retakeCause) : undefined;
    return {
      ...(retakeCause ? { retakeCause } : {}),
      id: p.id, pageId: p.page_id!, workbookId: p.workbook_id!, book: number.get(p.workbook_id!) ?? 1, pageNumber: pageNumber.get(p.page_id!) ?? 0,
      state: p.state as StackPhoto["state"], check, reason: check === "refused" ? refusal(c?.reason) : null, sentAt: p.sent_at, createdAt: p.created_at,
      ...(checks ? { photoCheck: photoCheckView(p.photo_check), photoCheckRequired } : {}),
      ...(p.sent_at ? { marks: marksOf.get(p.id) ?? null } : {}),
    };
  });
  const pages = dayPages(printed.data.map((p) => ({ id: p.id, workbookId: p.workbook_id, book: number.get(p.workbook_id) ?? 1, pageNumber: p.page_number, day: p.day_label, type: p.page_type })));
  return { photos, pages };
}
