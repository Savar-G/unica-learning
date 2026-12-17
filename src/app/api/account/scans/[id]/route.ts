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
import { retakeCandidate, retakePlacement } from "@/lib/scan-retake";
import { SCAN_REJECT_REASONS, type ScanRejectReason } from "@/lib/scan-states";
import type { Database } from "@/lib/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { scanSession, scanJson, scanView, scanPath, SCAN_BUCKET, cleanupScanPhoto } from "@/lib/scan-photo-server";

export const maxDuration = 60;
/** The most a request may have used before it starts the page check itself (#915 review: the check needs about 40 s). */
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
  // "Use this new photo instead" (scan edge sweep #4): the page's ready photo, not sent, that this new photo replaces.
  const replace = new URL(request.url).searchParams.get("replace");
  const start = await admin.rpc("start_scan_photo", { p_parent: parent, p_id: id });
  if (start.error) { monitorProduct("scan.upload_failed", { photoId: id }); return scanJson({ error: "unavailable" }, 503); }
  if (["pending", "saved"].includes(start.data)) return scanJson({ photo: await scanView(admin, parent, id) });
  if (start.data !== "started") return scanJson({ error: start.data }, 409);
  // The page a duplicate refusal names, and the photo it may replace (#4): the parent is told "Page 27 is already scanned".
  let duplicate: Awaited<ReturnType<typeof duplicateOf>> = null;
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
    // A photo of an open book (#915) has two pages: this photo takes the first one its own code binds, and the other
    // becomes a photo of its own below. A single page is one page, exactly as before.
    const candidates = normalized.alternateToken ? [normalized.token, normalized.alternateToken] : [normalized.token];
    const pages: SpreadPage[] = normalized.spread ?? candidates.map((token) => ({
      bytes: normalized.bytes, token, width: normalized.width, height: normalized.height,
    }));
    let bound = false, unmatchedCodes = 0;
    let mine = -1, refusal: string | null = null, refusedToken: string | null = null, replaces: Awaited<ReturnType<typeof retakeCandidate>> = null;
    for (const [i, page] of pages.entries()) {
      if (!page.token) { refusal = "qr"; break; }
      // Skip a closed sibling before binding. Unfinished-photo replacement needs an unbound reservation.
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
      // Only a page that already has a photo, or is not this child's, lets the other page of a spread take this photo.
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
        if (await offerScanManualReview(admin, parent, id, replaces, page)) return scanJson({ error: "flat", ...retakeDetails(placement.retakeCause) }, 422);
        throw new Error("flat", { cause: placement.retakeCause });
      }
      const staged = await admin.rpc("stage_scan_retake", { p_parent: parent, p_id: id, p_old: replaces.id });
      if (staged.error || !staged.data) throw new Error("refused");
    }
    const uploaded = await admin.storage.from(SCAN_BUCKET).upload(scanPath(parent, id), page.bytes, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
    // A lost Storage response is uncertain. Keep the reservation and reconcile on GET/retry/expiry.
    if (uploaded.error) { monitorProduct("scan.upload_failed", { photoId: id }); return scanJson({ error: "uncertain" }, 503); }
    // The earlier photo goes only after the object is stored and the candidate passed placement.
    const finished = replaces
      ? await commitRetake(admin, parent, id, page, replaces)
      : await admin.rpc("finish_scan_photo", { p_parent: parent, p_id: id, p_bytes: page.bytes.length });
    // A lost answer (of the swap too) is reconciled by the GET: a swap that ran left this photo pending; one that did not
    // leaves the old photo, and this one (never bound to the page) is refused.
    if (finished.error) { monitorProduct("scan.upload_failed", { photoId: id }); return scanJson({ error: "uncertain" }, 503); }
    if (finished.data !== "pending") throw new Error(finished.data);
    monitorProduct("scan.upload_committed", { photoId: id, count: 1 });
    if (replaces) await cleanupScanPhoto(admin, parent, replaces.id);
    // Speed (#915): the page check starts here, as soon as the photo is stored, instead of waiting for the page to save
    // the photo, list the stack again and ask. The job is the same one the preview route runs, under the same lease: a
    // later ask gets its result, a busy family slot leaves it to that ask, and any error leaves the photo as it was.
    // Only when most of this request's time is left: the job shares the upload's time limit (maxDuration), and a job
    // cut off mid-run would hold the family's check slot until its lease ends. Otherwise the page's ask runs it.
    if (Date.now() - received < UPLOAD_CHECK_BUDGET_MS) productAfter(after, async () => {
      try { if (await scanChecksAccess(admin, parent, process.env, { photo: id })) await runScanCrops(scanCropStore(admin), { parent, photo: id }, randomUUID()); }
      catch { monitorProduct("scan.check_failed", { photoId: id }); }
    }, "scan.check_failed", { photoId: id });
    const photo = await scanView(admin, parent, id);
    // The other page of a spread: only when this photo took the first page (a first page already scanned leaves nothing).
    let other = mine === 0 && normalized.spread?.length === 2 && photo ? await spreadPhoto(admin, parent, photo.child_id, normalized.spread[1], received, session.childOpen) : null;
    // A second page not saved (other than one that already has a photo): name it, so the parent can photograph it alone.
    if (other && !["saved", "duplicate"].includes(other.state)) {
      const named = await admin.from("workbook_pages").select("page_number").eq("parent_id", parent).eq("qr_token", pages[1].token).maybeSingle();
      if (!named.error && named.data) other = { ...other, page: named.data.page_number };
    }
    return scanJson(other ? { photo, spread: other } : { photo });
  } catch (error) {
    if (!(error instanceof Error) || !["qr", "size", "page", "duplicate", "flat", "image", "expired", "refused", "deleted"].includes(error.message)) monitorProduct("scan.upload_failed", { photoId: id });
    await rejectPhoto(admin, parent, id, scanRejectReason(error));
    const code = error instanceof Error && ["qr", "size", "page", "duplicate", "flat"].includes(error.message) ? error.message : "image";
    // A duplicate names its page, and the photo the new one may replace (a ready photo not sent): never a problem (#4).
    return scanJson(code === "duplicate" && duplicate ? { error: code, ...duplicate } : { error: code, ...retakeDetails(error instanceof Error ? error.cause : undefined) }, 422);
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
  // The old endpoint is still available before the migration and while PostgREST reloads its schema cache.
  const error = result.error?.code === "PGRST202"
    ? (await admin.rpc("change_scan_photo", { ...args, p_action: "reject" })).error
    : result.error;
  if (error) monitorProduct("scan.upload_failed", { photoId: id });
  await cleanupScanPhoto(admin, parent, id);
}

/** How often, and how far apart, the second page of a spread asks again for an upload slot the phone's own uploads fill. */
const SPREAD_ADMIT_TRIES = 4, SPREAD_ADMIT_WAIT_MS = 1000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function commitRetake(admin: SupabaseClient<Database>, parent: string, id: string, page: SpreadPage, old: NonNullable<Awaited<ReturnType<typeof retakeCandidate>>>) {
  return admin.rpc("commit_scan_retake", {
    p_parent: parent, p_id: id, p_old: old.id, p_page: old.page, p_kind: old.kind,
    p_token: page.token, p_width: page.width, p_height: page.height, p_bytes: page.bytes.length,
  });
}

/**
 * The page a duplicate is of (#4): its printed number, and `replaceable`, the id of the page's photo when that photo is
 * ready and not sent, so the parent may use the new photo instead. Null on a failed read: a plain duplicate.
 */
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

/** Whether the child a photo is filed with now has scanning open (#915 sibling filing). A failed read is closed. */
async function filedChildOpen(admin: SupabaseClient<Database>, parent: string, id: string, childOpen: (child: string) => Promise<boolean>) {
  const filed = await admin.from("scan_photos").select("child_id").eq("id", id).eq("parent_id", parent).maybeSingle();
  return !filed.error && !!filed.data && childOpen(filed.data.child_id);
}

/**
 * The second page of a spread (#915), as its own photo: admitted, bound by its own code, stored and saved like any upload,
 * then checked. Any refusal leaves the first page as it is and is answered as the second page's state, with its page
 * number when known, so the parent is told which page needs its own photo; a page that already has a photo is left
 * alone. Never thrown.
 */
async function spreadPhoto(admin: SupabaseClient<Database>, parent: string, child: string, page: SpreadPage, received: number, childOpen: (child: string) => Promise<boolean>): Promise<{ id: string; state: string; page?: number }> {
  const id = randomUUID();
  const fail = async (state: string, reason = scanRejectReason(state)) => {
    await rejectPhoto(admin, parent, id, reason);
    return { id, state };
  };
  try {
    // The phone sends two photos at a time, and both count against the family's upload slots while they run: this page
    // asks again a few times, a second apart, instead of being dropped as busy (#965 review). Other refusals stand.
    let admitted = await admin.rpc("admit_scan_photo_v2", { p_parent: parent, p_child: child, p_id: id, p_bytes: page.bytes.length });
    for (let tries = 1; !admitted.error && admitted.data === "busy" && tries < SPREAD_ADMIT_TRIES && Date.now() - received < UPLOAD_CHECK_BUDGET_MS; tries++) {
      await pause(SPREAD_ADMIT_WAIT_MS);
      admitted = await admin.rpc("admit_scan_photo_v2", { p_parent: parent, p_child: child, p_id: id, p_bytes: page.bytes.length });
    }
    if (admitted.error || admitted.data !== "reserved") return { id, state: admitted.error ? "unavailable" : admitted.data };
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
    // A lost answer, from Storage or from the finish: the photo may be stored all the same. Nobody's page asks about this
    // photo later, so it is reconciled here, as the first photo's GET does (recover_scan_photo); still unknown, it expires.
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
    // Nobody else saves this photo, so it is saved here, as the page saves the photo it uploaded.
    const saved = await admin.rpc("change_scan_photo", { p_parent: parent, p_id: id, p_action: "save" });
    if (saved.error || saved.data !== "saved") return { id, state: "pending" };
    if (Date.now() - received < UPLOAD_CHECK_BUDGET_MS) productAfter(after, async () => {
      try {
        if (!await scanChecksAccess(admin, parent, process.env, { photo: id })) return;
        if ((await runScanCrops(scanCropStore(admin), { parent, photo: id }, randomUUID())).status === "ready") await startPhotoCheck(admin, parent, id, (run) => run());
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
  if (result.error || result.data !== "saved") return scanJson({ error: "refused" }, 409);
  // #915 (Savar's review): a page check that finished at upload, before the page first listed the photo, leaves the
  // page nothing to ask, so the photo check starts here once the photo is saved. A claim is taken once per photo.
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
