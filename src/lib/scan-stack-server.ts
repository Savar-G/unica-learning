import "server-only";
import { monitorProduct } from "@/lib/product-monitoring";
import { photoCheckView } from "@/lib/scan-photo-check";
import { photoCheckClient } from "@/lib/scan-photo-check-store";
import { scanPhotoIsActive } from "@/lib/scan-photo-active";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readRetakeCause } from "@/lib/scan-retake-cause";
import { checkedReady, reviewableRetake, type ScanRefusal } from "@/lib/scan-crops";
import { dayPages, type DayPage, type PageMarks, type StackPhoto } from "@/lib/scan-stack";
import type { ScanReviewOffer } from "@/lib/scan-manual-review-copy";
import { readCountedPages } from "@/lib/supabase-counted-pages";
import { currentSheetCheck, markingPageView } from "@/lib/scan-marking";
import { scanMarkingStore } from "@/lib/scan-marking-store";

const REFUSALS: Record<ScanRefusal, true> = {
  "marks-missing": true, "marks-inconsistent": true, "page-mismatch": true, "orientation-unclear": true, "ambiguous-page": true, "corner-covered": true, retake: true,
  "qr-mismatch": true, "another-page": true, faint: true, "printed-page-changed": true, "check-timeout": true, failed: true,
};
const refusal = (r: unknown): ScanRefusal => (typeof r === "string" && Object.hasOwn(REFUSALS, r) ? r as ScanRefusal : "failed");

export type StackCalibration = {
  state: string; printed_revision: string; sheetCheck?: unknown; reason?: unknown;
  qrRead?: unknown; qrPatches?: unknown; retakeCause?: unknown;
};

export function stackCheck(c: StackCalibration | null, photoRevision: string | null, checks: boolean, sent = false): StackPhoto["check"] {
  if (!checks) return "none";
  if (!c || c.state === "running") return "checking";
  if (c.printed_revision !== photoRevision) return "unavailable";
  if (!sent && c.state === "refused" && reviewableRetake(c.reason, c)) return "checking";
  if (c.state !== "ready") return "refused";
  const version = { sheetCheck: c.sheetCheck };
  return (sent ? currentSheetCheck(version) : checkedReady(version)) ? "ready" : "checking";
}

export function pageMarks(view: { completion: { status: string; total: number }; counts: { scored: number; teamChecks: number; pending: number }; items: readonly { result: string | null }[] }): PageMarks {
  const right = view.items.filter((i) => i.result === "right").length;
  const toPractise = view.items.filter((i) => i.result === "wrong" || i.result === "blank").length;
  return { right, scored: view.counts.scored, total: view.completion.total, toPractise, waiting: view.counts.pending + view.counts.teamChecks, automaticPending: view.counts.pending, complete: view.completion.status === "complete" };
}

const CHUNK = 100;
const MAX_SEND = 200;

export async function byIds<T>(ids: readonly string[], read: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK));
  const answers = await Promise.all(chunks.map((chunk) => read(chunk)));
  return answers.flatMap(({ data, error }) => {
    if (error || !data) throw new Error("scan_stack_read");
    return data;
  });
}

async function scannedPages(db: SupabaseClient<Database>, parent: string, child: string, books: string[], now: number): Promise<Set<string> | null> {
  try {
    const rows = await readCountedPages((from, to) => db.from("scan_photos").select("id,page_id,state,created_at,expires_at,sent_at", { count: "exact" })
      .eq("parent_id", parent).eq("child_id", child).in("workbook_id", books).or("state.in.(pending,saved),sent_at.not.is.null").order("id").range(from, to));
    const removed = rows.filter((p) => p.sent_at && p.state === "deleted");
    const marked = await byIds(removed.map((p) => p.id), (ids) => db.from("scan_marking_jobs").select("page_id")
      .eq("parent_id", parent).eq("state", "finished").or("blocked_reason.is.null,blocked_reason.eq.attempts").in("photo_id", ids));
    const kept = rows.filter((p) => p.state !== "deleted" && (p.sent_at || scanPhotoIsActive(p, now)));
    return new Set([...kept, ...marked].flatMap((p) => p.page_id ?? []));
  } catch { monitorProduct("dashboard.request_failed", { step: "stack" }); return null; }
}

export async function withSavedPhotos(db: SupabaseClient<Database>, parent: string, offers: readonly Omit<ScanReviewOffer, "retake_of">[]): Promise<ScanReviewOffer[]> {
  const rows = await byIds(offers.map((o) => o.photo_id), (ids) => db.from("scan_photos").select("id,retake_of").eq("parent_id", parent).in("id", ids));
  return offers.map((o) => ({ ...o, retake_of: rows.find((p) => p.id === o.photo_id)?.retake_of ?? null }));
}

export async function withTeamPages(db: SupabaseClient<Database>, parent: string, scanned: string[] | null | undefined, offers: readonly ScanReviewOffer[]): Promise<string[] | null> {
  const asked = offers.filter((o) => o.requested && !o.placed && o.page_number !== null).map((o) => o.photo_id);
  if (!scanned) return null;
  try {
    const rows = await byIds(asked, (ids) => db.from("scan_photos").select("page_id").eq("parent_id", parent).in("id", ids));
    return [...scanned, ...rows.flatMap((p) => p.page_id ?? [])];
  } catch { monitorProduct("dashboard.request_failed", { step: "stack" }); return null; }
}

export interface StackRead { photos: StackPhoto[]; pages: DayPage[]; scanned?: string[] | null }

export async function readScanStack(db: SupabaseClient<Database>, parent: string, child: string, checks: boolean, now = Date.now()): Promise<StackRead> {
  const newestPhotos = (limit: number) => db.from("scan_photos").select("id,page_id,workbook_id,state,created_at,expires_at,printed_revision,sent_at,send_undone_at,photo_check")
    .eq("parent_id", parent).eq("child_id", child).in("state", ["pending", "saved"])
    .order("sent_at", { ascending: false, nullsFirst: true }).order("created_at", { ascending: false }).limit(limit);
  let rows = await newestPhotos(CHUNK);
  if (rows.data?.length === CHUNK && !rows.data[CHUNK - 1].sent_at) rows = await newestPhotos(MAX_SEND);
  if (rows.error) throw new Error("scan_stack_read");
  const live = rows.data.filter((p) => p.page_id && p.workbook_id && scanPhotoIsActive(p, now));
  let recentIds: string[] = [];
  try {
    const newest = await db.from("workbooks").select("id").eq("parent_id", parent).eq("child_id", child).eq("status", "shipped")
      .order("number", { ascending: false }).limit(2);
    if (newest.error) monitorProduct("dashboard.request_failed", { step: "stack" });
    if (!newest.error && newest.data) recentIds = newest.data.map((w) => w.id);
  } catch { monitorProduct("dashboard.request_failed", { step: "stack" }); }
  const books = [...new Set([...live.map((p) => p.workbook_id!), ...recentIds])];
  if (!books.length) return { photos: [], pages: [] };
  const [workbooks, printed, calibrations, scanned] = await Promise.all([
    db.from("workbooks").select("id,number,print_manifest").eq("parent_id", parent).in("id", books),
    db.from("workbook_pages").select("id,workbook_id,page_number,day_label,page_type").eq("parent_id", parent).in("workbook_id", books),
    byIds(checks ? live.map((p) => p.id) : [], (ids) => db.from("scan_calibrations").select("photo_id,state,printed_revision,reason:result->>reason,sheetCheck:result->sheetCheck,review:result->>review,retakeCause:result->details->>retakeCause,qrRead:result->details->qrRead,qrPatches:result->details->qrPatches").eq("parent_id", parent).in("photo_id", ids)),
    scannedPages(db, parent, child, books, now),
  ]);
  if (workbooks.error || printed.error) throw new Error("scan_stack_read");
  const number = new Map(workbooks.data.map((w) => [w.id, w.number]));
  const required = new Map(workbooks.data.map((w) => [w.id, new Set(w.print_manifest?.days.flatMap((d) => d.pages))]));
  const pageNumber = new Map(printed.data.map((p) => [p.id, p.page_number]));
  const calibration = new Map(calibrations.map((c) => [c.photo_id, c]));
  const sent = checks ? live.filter((p) => p.sent_at) : [];
  const marksOf = new Map<string, PageMarks>();
  if (sent.length) {
    try {
      const [marks, jobs] = await Promise.all([scanMarkingStore(db).effective(parent, child, sent.map((p) => ({ workbookId: p.workbook_id, pageId: p.page_id, printedRevision: p.printed_revision }))),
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
      ...(!p.sent_at && check === "ready" && c?.review ? { teamReview: true } : {}),
      ...(!p.sent_at && (p.send_undone_at || c?.review) ? { manualSend: true } : {}),
      id: p.id, pageId: p.page_id!, workbookId: p.workbook_id!, book: number.get(p.workbook_id!) ?? 1, pageNumber: pageNumber.get(p.page_id!) ?? 0,
      state: p.state as StackPhoto["state"], check, reason: check === "refused" ? refusal(c?.reason) : null, sentAt: p.sent_at, createdAt: p.created_at,
      ...(checks ? { photoCheck: photoCheckView(p.photo_check), photoCheckRequired } : {}),
      ...(p.sent_at ? { marks: marksOf.get(p.id) ?? null } : {}),
    };
  });
  const pages = dayPages(printed.data.map((p) => ({ id: p.id, workbookId: p.workbook_id, book: number.get(p.workbook_id) ?? 1, pageNumber: p.page_number, day: p.day_label, type: p.page_type, required: required.get(p.workbook_id)?.has(p.page_number) })));
  const shown = new Set(photos.map((p) => p.pageId));
  return { photos, pages, scanned: scanned && [...scanned].filter((id) => !shown.has(id)) };
}
