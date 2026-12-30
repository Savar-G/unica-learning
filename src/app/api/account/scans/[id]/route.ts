import { monitorProduct, productAfter } from "@/lib/product-monitoring";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { storedScanPrintContract } from "@/lib/workbook-print-contract";
import { isUuid } from "@/lib/workbook-content";
import { scanChecksAccess } from "@/lib/scan-marking-access";
import { readScanPreview, runScanCrops } from "@/lib/scan-crops";
import { startPhotoCheck } from "@/lib/scan-photo-check-start";
import { scanCropStore } from "@/lib/scan-crops-store";
import { normalizeScanPhoto, readScanBody, type SpreadPage } from "@/lib/scan-photo-image";
import { discardScanManualReview, offerScanManualReview, offerUnmatchedScan, scanManualReviewEnabled } from "@/lib/scan-manual-review";
import { readRetakeCause } from "@/lib/scan-retake-cause";
import type { KeptPhoto } from "@/lib/scan-stack";
import { retakeCandidate, retakePlacement } from "@/lib/scan-retake";
import { SCAN_REJECT_REASONS, type ScanRejectReason } from "@/lib/scan-states";
import { admissionObstacle, scanObstacle } from "@/lib/scan-obstacle";
import type { Database } from "@/lib/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { scanSession, scanJson, scanView, scanPath, SCAN_BUCKET, cleanupScanPhoto } from "@/lib/scan-photo-server";

export const maxDuration = 60;
const UPLOAD_CHECK_BUDGET_MS = 15_000;

export async function GET(_request: Request, { params }: RouteContext<"/api/account/scans/[id]">) {
  const session = await scanSession();
  const { id } = await params;
  if (!isUuid(id) || !await session.photoOpen(id)) return scanJson({ error: "refused" }, 404);
  await session.admin.rpc("recover_scan_photo", { p_parent: session.parent, p_id: id });
  const photo = await scanView(session.admin, session.parent, id);
  return photo ? scanJson({ photo }) : scanJson({ error: "refused" }, 404);
}

export async function PUT(request: Request, { params }: RouteContext<"/api/account/scans/[id]">) {
  const received = Date.now();
  const session = await scanSession();
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  const { id } = await params;
  if (!isUuid(id) || !await session.photoOpen(id)) return scanJson({ error: "refused" }, 404);
  const { admin, parent } = session;
  const replace = new URL(request.url).searchParams.get("replace");
  const start = await admin.rpc("start_scan_photo", { p_parent: parent, p_id: id });
  if (start.error) { monitorProduct("scan.upload_failed", { photoId: id }); return scanJson({ error: "unavailable" }, 503); }
  if (["pending", "saved"].includes(start.data)) return scanJson({ photo: await scanView(admin, parent, id) });
  if (start.data !== "started") return scanJson({ error: start.data }, 409);
  let duplicate: Awaited<ReturnType<typeof duplicateOf>> = null, kept: { kept: KeptPhoto } | null = null;
  try {
    const limits = await admin.from("scan_limits").select("input_bytes,output_bytes,decoded_pixels").single();
    if (limits.error) throw new Error("unavailable");
    const input = await readScanBody(request, limits.data.input_bytes);
    const normalized = await normalizeScanPhoto(input, { inputBytes: limits.data.input_bytes, pixels: limits.data.decoded_pixels, outputBytes: limits.data.output_bytes }, async (token) => {
      const { data, error } = await admin.from("workbook_pages").select("workbook_id,page_number,image_width,image_height,print_contract,workbooks!inner(generator)")
        .eq("parent_id", parent).eq("qr_token", token).maybeSingle();
      if (error) throw new Error("unavailable");
      if (!data) return null;
      const image = data.image_width && data.image_height ? { width: data.image_width, height: data.image_height } : null;
      return storedScanPrintContract(data.print_contract, { workbookId: data.workbook_id, page: data.page_number, image }, data.workbooks.generator);
    }, scanManualReviewEnabled());
    const candidates = normalized.alternateToken ? [normalized.token, normalized.alternateToken] : [normalized.token];
    const pages: SpreadPage[] = normalized.spread ?? candidates.map((token) => ({
      bytes: normalized.bytes, token, width: normalized.width, height: normalized.height,
    }));
    let bound = false, unmatchedCodes = 0;
    let mine = -1, refusal: string | null = null, refusedToken: string | null = null, replaces: Awaited<ReturnType<typeof retakeCandidate>> = null;
    for (const [i, page] of pages.entries()) {
      if (!page.token) { refusal = "qr"; break; }
      if (pages.length > 1) {
        const { data } = await admin.from("workbook_pages").select("workbooks!inner(child_id)")
          .eq("parent_id", parent).eq("qr_token", page.token).eq("workbooks.status", "shipped").maybeSingle();
        if (data?.workbooks && !await session.childOpen(data.workbooks.child_id)) { refusal ??= "page"; continue; }
      }
      const identified = await admin.rpc("identify_scan_photo", { p_parent: parent, p_id: id, p_token: page.token, p_width: page.width, p_height: page.height });
      if (identified.error) throw new Error("unavailable");
      if (identified.data === "page") unmatchedCodes++;
      if (identified.data === "identified") {
        bound = true;
        if (await filedChildOpen(admin, parent, id, session.childOpen)) { mine = i; break; }
        refusal ??= "page";
        continue;
      }
      if (!bound && identified.data === "duplicate") {
        replaces = await retakeCandidate(admin, parent, page.token, session.childOpen, isUuid(replace) ? replace : null);
        if (replaces) { mine = i; break; }
      }
      if (refusal === null) { refusal = identified.data; refusedToken = page.token; }
      if (!["duplicate", "page"].includes(identified.data)) break;
    }
    const qrCause = refusal === "qr" && "retakeCause" in normalized ? normalized.retakeCause : undefined;
    if (mine < 0 && refusal === "duplicate" && refusedToken) duplicate = await duplicateOf(admin, parent, refusedToken);
    if (mine < 0 && !bound && scanManualReviewEnabled() && (refusal === "qr" || (refusal === "page" && unmatchedCodes === pages.length))) {
      const kept = await offerUnmatchedScan(admin, parent, id, normalized, refusal, isUuid(replace) ? replace : undefined);
      if (kept) return scanJson({ error: refusal, ...retakeDetails(qrCause) }, 422);
    }
    if (mine < 0) throw new Error(refusal ?? "image", { cause: qrCause });
    const page = pages[mine];
    if (replaces) {
      const placement = await retakePlacement(admin, parent, replaces, id, page.bytes);
      if (placement.status === "unavailable") {
        await rejectPhoto(admin, parent, id, "unavailable");
        return scanJson({ error: "unavailable" }, 503);
      }
      if (placement.status === "flat") {
        kept = { kept: { photoId: replaces.id, child: replaces.child, pageId: replaces.page, workbookId: replaces.workbookId, book: replaces.book, pageNumber: replaces.pageNumber } };
        if (await offerScanManualReview(admin, parent, id, replaces, page)) return scanJson({ error: "flat", ...kept, ...retakeDetails(placement.retakeCause) }, 422);
        throw new Error("flat", { cause: placement.retakeCause });
      }
      const staged = await admin.rpc("stage_scan_retake", { p_parent: parent, p_id: id, p_old: replaces.id });
      if (staged.error || !staged.data) throw new Error("refused");
    }
    const uploaded = await admin.storage.from(SCAN_BUCKET).upload(scanPath(parent, id), page.bytes, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
    if (uploaded.error) { monitorProduct("scan.upload_failed", { photoId: id }); return scanJson({ error: "uncertain" }, 503); }
    const finished = replaces
      ? await commitRetake(admin, parent, id, page, replaces)
      : await admin.rpc("finish_scan_photo", { p_parent: parent, p_id: id, p_bytes: page.bytes.length });
    if (finished.error) { monitorProduct("scan.upload_failed", { photoId: id }); return scanJson({ error: "uncertain" }, 503); }
    if (finished.data !== "pending") throw new Error(finished.data);
    monitorProduct("scan.upload_committed", { photoId: id, count: 1 });
    if (replaces) await cleanupScanPhoto(admin, parent, replaces.id);
    if (Date.now() - received < UPLOAD_CHECK_BUDGET_MS) productAfter(after, async () => {
      try { if (await scanChecksAccess(admin, parent, process.env, { photo: id })) await runScanCrops(scanCropStore(admin), { parent, photo: id }, randomUUID(), { photoBytes: page.bytes }); }
      catch { monitorProduct("scan.check_failed", { photoId: id }); }
    }, "scan.check_failed", { photoId: id });
    const photo = await scanView(admin, parent, id);
    let other = mine === 0 && normalized.spread?.length === 2 && photo ? await spreadPhoto(admin, parent, photo.child_id, normalized.spread[1], received, session.childOpen) : null;
    if (other && !["saved", "duplicate"].includes(other.state)) {
      const named = await admin.from("workbook_pages").select("page_number").eq("parent_id", parent).eq("qr_token", pages[1].token).maybeSingle();
      if (!named.error && named.data) other = { ...other, page: named.data.page_number };
    }
    return scanJson(other ? { photo, spread: other } : { photo });
  } catch (error) {
    if (!(error instanceof Error) || !["qr", "size", "page", "duplicate", "flat", "image", "expired", "refused", "deleted"].includes(error.message)) monitorProduct("scan.upload_failed", { photoId: id });
    await rejectPhoto(admin, parent, id, scanRejectReason(error));
    const code = error instanceof Error && ["qr", "size", "page", "duplicate", "flat"].includes(error.message) ? error.message : "image";
    return scanJson(code === "duplicate" && duplicate ? { error: code, ...duplicate } : { error: code, ...(code === "flat" ? kept : {}), ...retakeDetails(error instanceof Error ? error.cause : undefined) }, 422);
  }
}

function retakeDetails(value: unknown) {
  const retakeCause = readRetakeCause(value);
  return retakeCause && retakeCause !== "unknown" ? { retakeCause } : {};
}

function scanRejectReason(error: unknown): ScanRejectReason {
  const code = error instanceof Error ? error.message : error;
  return SCAN_REJECT_REASONS.find((reason) => reason === code) ?? "unexpected";
}

async function rejectPhoto(admin: SupabaseClient<Database>, parent: string, id: string, reason: ScanRejectReason) {
  monitorProduct("scan.upload_refused", { photoId: id, reason });
  const args = { p_parent: parent, p_id: id };
  const result = await admin.rpc("reject_scan_photo", { ...args, p_reason: reason });
  const error = result.error?.code === "PGRST202"
    ? (await admin.rpc("change_scan_photo", { ...args, p_action: "reject" })).error
    : result.error;
  if (error) monitorProduct("scan.upload_failed", { photoId: id });
  await cleanupScanPhoto(admin, parent, id);
}

const SPREAD_ADMIT_TRIES = 4, SPREAD_ADMIT_WAIT_MS = 1000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function commitRetake(admin: SupabaseClient<Database>, parent: string, id: string, page: SpreadPage, old: NonNullable<Awaited<ReturnType<typeof retakeCandidate>>>) {
  return admin.rpc("commit_scan_retake", {
    p_parent: parent, p_id: id, p_old: old.id, p_page: old.page, p_kind: old.kind,
    p_token: page.token, p_width: page.width, p_height: page.height, p_bytes: page.bytes.length,
  });
}

async function duplicateOf(admin: SupabaseClient<Database>, parent: string, token: string): Promise<{ page: number; replaceable?: string } | null> {
  try {
    const page = await admin.from("workbook_pages").select("id,page_number").eq("parent_id", parent).eq("qr_token", token).maybeSingle();
    if (page.error || !page.data) return null;
    const held = await admin.from("scan_photos").select("id,printed_revision,sent_at").eq("parent_id", parent).eq("page_id", page.data.id).eq("state", "saved").maybeSingle();
    if (held.error || !held.data || held.data.sent_at) return { page: page.data.page_number };
    const check = await admin.from("scan_calibrations").select("state,printed_revision").eq("parent_id", parent).eq("photo_id", held.data.id).maybeSingle();
    const ready = !check.error && check.data?.state === "ready" && check.data.printed_revision === held.data.printed_revision;
    return ready ? { page: page.data.page_number, replaceable: held.data.id } : { page: page.data.page_number };
  } catch { return null; }
}

async function filedChildOpen(admin: SupabaseClient<Database>, parent: string, id: string, childOpen: (child: string) => Promise<boolean>) {
  const filed = await admin.from("scan_photos").select("child_id").eq("id", id).eq("parent_id", parent).maybeSingle();
  return !filed.error && !!filed.data && childOpen(filed.data.child_id);
}

async function spreadPhoto(admin: SupabaseClient<Database>, parent: string, child: string, page: SpreadPage, received: number, childOpen: (child: string) => Promise<boolean>): Promise<{ id: string; state: string; page?: number }> {
  const id = randomUUID();
  const fail = async (state: string, reason = scanRejectReason(state)) => {
    await rejectPhoto(admin, parent, id, reason);
    return { id, state };
  };
  try {
    let admitted = await admin.rpc("admit_scan_photo_v2", { p_parent: parent, p_child: child, p_id: id, p_bytes: page.bytes.length });
    for (let tries = 1; !admitted.error && admitted.data === "busy" && tries < SPREAD_ADMIT_TRIES && Date.now() - received < UPLOAD_CHECK_BUDGET_MS; tries++) {
      await pause(SPREAD_ADMIT_WAIT_MS);
      admitted = await admin.rpc("admit_scan_photo_v2", { p_parent: parent, p_child: child, p_id: id, p_bytes: page.bytes.length });
    }
    if (admitted.error || admitted.data !== "reserved") {
      if (admitted.error) monitorProduct("scan.upload_failed");
      else scanObstacle(admin, parent, child, admissionObstacle(admitted.data));
      return { id, state: admitted.error ? "unavailable" : admitted.data };
    }
    const started = await admin.rpc("start_scan_photo", { p_parent: parent, p_id: id });
    if (started.error || started.data !== "started") return fail(started.error ? "unavailable" : started.data);
    const identified = await admin.rpc("identify_scan_photo", { p_parent: parent, p_id: id, p_token: page.token, p_width: page.width, p_height: page.height });
    if (identified.error) return fail("unavailable");
    if (identified.data === "page" && scanManualReviewEnabled() && await offerUnmatchedScan(admin, parent, id, page, "page")) return { id, state: "page" };
    const replaces = identified.data === "duplicate" ? await retakeCandidate(admin, parent, page.token, childOpen, null) : null;
    if (!replaces) {
      if (identified.data !== "identified") return fail(identified.data);
      if (!await filedChildOpen(admin, parent, id, childOpen)) return fail("page");
    } else {
      if (replaces.kind === "unfinished") return fail("duplicate");
      const placement = await retakePlacement(admin, parent, replaces, id, page.bytes);
      if (placement.status === "flat" && await offerScanManualReview(admin, parent, id, replaces, page)) return { id, state: "flat" };
      if (placement.status !== "accepted") return fail(placement.status);
      const staged = await admin.rpc("stage_scan_retake", { p_parent: parent, p_id: id, p_old: replaces.id });
      if (staged.error || !staged.data) return fail("refused");
    }
    const uploaded = await admin.storage.from(SCAN_BUCKET).upload(scanPath(parent, id), page.bytes, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
    const finished = uploaded.error ? null : replaces ? await commitRetake(admin, parent, id, page, replaces)
      : await admin.rpc("finish_scan_photo", { p_parent: parent, p_id: id, p_bytes: page.bytes.length });
    let state = finished && !finished.error ? finished.data : null;
    if (state === null) {
      const recovered = await admin.rpc("recover_scan_photo", { p_parent: parent, p_id: id });
      state = recovered.error ? null : recovered.data;
      if (state === null || state === "waiting") { monitorProduct("scan.upload_failed", { photoId: id }); return { id, state: "uncertain" }; }
    }
    if (state !== "pending") return fail(state);
    if (replaces) await cleanupScanPhoto(admin, parent, replaces.id);
    monitorProduct("scan.upload_committed", { photoId: id, count: 1 });
    const saved = await admin.rpc("change_scan_photo", { p_parent: parent, p_id: id, p_action: "save" });
    if (saved.error) monitorProduct("scan.upload_failed", { photoId: id });
    if (saved.error || saved.data !== "saved") return { id, state: "pending" };
    if (Date.now() - received < UPLOAD_CHECK_BUDGET_MS) productAfter(after, async () => {
      try {
        if (!await scanChecksAccess(admin, parent, process.env, { photo: id })) return;
        if ((await runScanCrops(scanCropStore(admin), { parent, photo: id }, randomUUID(), { photoBytes: page.bytes })).status === "ready") await startPhotoCheck(admin, parent, id, (run) => run());
      } catch { monitorProduct("scan.check_failed", { photoId: id }); }
    }, "scan.check_failed", { photoId: id });
    return { id, state: "saved" };
  } catch (error) { monitorProduct("scan.upload_failed", { photoId: id }); return fail("unavailable", scanRejectReason(error)); }
}

export async function POST(request: Request, { params }: RouteContext<"/api/account/scans/[id]">) {
  const session = await scanSession();
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  const { id } = await params;
  if (!isUuid(id) || !await session.photoOpen(id)) return scanJson({ error: "refused" }, 404);
  const result = await session.admin.rpc("change_scan_photo", { p_parent: session.parent, p_id: id, p_action: "save" });
  if (result.error) monitorProduct("scan.upload_failed", { photoId: id });
  if (result.error || result.data !== "saved") return scanJson({ error: "refused" }, 409);
  const { admin, parent } = session;
  productAfter(after, async () => {
    try {
      if (!await scanChecksAccess(admin, parent, process.env, { photo: id })) return;
      if ((await readScanPreview(scanCropStore(admin), { parent, photo: id })).status !== "ready") return;
      await startPhotoCheck(admin, parent, id, (run) => run());
    } catch { monitorProduct("scan.check_failed", { photoId: id }); }
  }, "scan.check_failed", { photoId: id });
  return scanJson({ photo: await scanView(session.admin, session.parent, id) });
}

export async function DELETE(request: Request, { params }: RouteContext<"/api/account/scans/[id]">) {
  const session = await scanSession();
  if (request.headers.get("origin") !== new URL(request.url).origin) return scanJson({ error: "refused" }, 403);
  const { id } = await params;
  if (!isUuid(id)) return scanJson({ error: "refused" }, 404);
  try {
    if (await discardScanManualReview(session.admin, session.parent, id)) return scanJson({ state: "deleted" });
  } catch { return scanJson({ error: "unavailable" }, 503); }
  const result = await session.admin.rpc("change_scan_photo", { p_parent: session.parent, p_id: id, p_action: "delete" });
  if (result.error || !["deleted", "expired", "rejected"].includes(result.data)) return scanJson({ error: "refused" }, 409);
  await cleanupScanPhoto(session.admin, session.parent, id);
  return scanJson({ state: result.data });
}
