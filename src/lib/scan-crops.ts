// Scan crops (#455, S2b): makes a photo's straightened page and numbered crops behind one store seam, and reads the preview.
// The store's `put` and `finish` carry the terminal-state rules: each needs an active, unexpired photo revision and this
// job's current lease (fence_scan_object and finish_scan_calibration on the database). A job that lost either stops, and it
// cannot bring a photo back. No AI runs here, and no mark or learning event is written.
import { readRetakeCause, type RetakeCause } from "@/lib/scan-retake-cause";
import type { CoveredRegionDetails, ScanCalibrationDetails } from "@/lib/scan-calibration-details";
import { currentSheetCheck } from "@/lib/scan-marking";
import { monitorProduct } from "@/lib/product-monitoring";
import sharp from "sharp";
import { decodeScanRaster as decode } from "@/lib/scan-raster-decode";
import { sheetWriting } from "@/lib/scan-sheet-writing";
import {
  answerPlacement,
  boxDistance,
  calibratePhoto,
  calibrationForPhoto,
  cropInPhoto,
  cropMargin,
  cropPlan,
  sheetChecker,
  straightenedPage,
  type Calibration,
  type CalibrationRefusal,
  type CropQuestion,
  type Raster,
  type SheetRefusal,
} from "@/lib/scan-calibration";
import { printContractForPhoto, sha256Hex, type Box, type PagePrintContract, type Point } from "@/lib/workbook-print-contract";
import { enclosingBox, limitReachToPhoto, renderAnswerCrop } from "@/lib/scan-answer-crops";
import { answerReach, boundedAnswerArea, placedRegions, scanContentBounds } from "@/lib/scan-answer-reach";
import { cropRegions } from "@/lib/scan-crop-regions";
import { pageUrl } from "@/lib/workbook-render";

/** How long one job holds a photo's lease. A call inside it starts nothing. */
export const SCAN_LEASE_MS = 90_000;
export const STRAIGHT_PART = "straight";
export const cropPart = (n: number) => `crop-${n}`;
/** A part's name as a route gets it: only these two shapes reach Storage. */
export const isScanPart = (part: string) => part === STRAIGHT_PART || /^crop-[0-9]{1,3}$/.test(part);
/**
 * Whether a Storage error is the fence refusing a file. Storage hides the exception's text and reports its code: P0001 for
 * fence_scan_object's raise, 55000 for assert_family_writable's. Anything else is an uncertain failure.
 */
export const isFenceRefusal = (message: string) => /\bcode: (P0001|55000)\b/.test(message);

export const scanPartPath = (parent: string, photo: string, token: string, part: string) => `${parent}/${photo}/${token}-${part}.jpg`;

/**
 * Why a photo has no crops. another-page, faint: the sheet is not shown to be all this page (sheetChecker). "printed-page-changed":
 * the stored page image is not the one the contract fingerprints. "check-timeout": the child's other pages could not all be
 * compared in the time a job has; this is never stored, and the photo is tried again when its lease runs out. "failed": the job kept failing.
 */
export type ScanRefusal = CalibrationRefusal | SheetRefusal | "printed-page-changed" | "check-timeout" | "failed";

export interface ScanCrop {
  part: string;
  number: number;
  itemId: string;
  regionId: string;
  regionIds?: string[];
  box: Box;
  displayBox?: Box;
  width: number;
  height: number;
}

/** The measured offset is in native photo pixels. The adjusted box is in straightened page pixels. */
export interface AnswerSnap {
  number: number;
  regionId: string;
  box: Box;
  offset: Point;
}
export type QuestionHold = "covered" | "alignment";

/** What a finished calibration stores: geometry and identities, never image bytes or answer text. */
export interface ScanCalibrationResult {
  calibration?: Calibration;
  /** A readable page code filed the photo. Review uses the saved photo without automatic marking. */
  review?: CalibrationRefusal | SheetRefusal;
  held?: { number: number; issue: QuestionHold }[];
  snaps?: AnswerSnap[];
  /** Every file this calibration made, by part name. */
  parts?: string[];
  straight?: { width: number; height: number };
  crops?: ScanCrop[];
  notSupported?: number[];
  /**
   * Questions whose answer the photo's edge cuts off (#912), on a page placed by its QR code: no crop is made, and marking
   * leaves them to our team. This list also carries held questions for older marking workers during rollout.
   * Current readers use the more specific reason from `held` and exclude it from retake guidance.
   */
  cutOff?: number[];
  reason?: ScanRefusal;
  details?: ScanCalibrationDetails;
  /**
   * The sheet check a ready result passed (SHEET_CHECK_VERSION). A ready result with an older or no version was made before
   * that check: it is not taken as ready anywhere, and is checked again (#456).
   */
  sheetCheck?: number;
}

/** The sheet check's version: raise it when the rule that decides a photo is all its own page gets stricter. */
export const SHEET_CHECK_VERSION = 2;

/** Whether a stored result is a ready page under today's sheet check. */
export const checkedReady = (result: { sheetCheck?: unknown } | null | undefined) =>
  typeof result?.sheetCheck === "number" && result.sheetCheck >= SHEET_CHECK_VERSION;

export type ScanPreview =
  | { status: "ready"; straight: { part: string; width: number; height: number }; crops: { part: string; number: number; width: number; height: number }[]; notSupported: number[]; cutOff?: number[]; original?: true }
  /** `retryInMs`, only for check-timeout: how long until the job's lease is over and another call can check again. */
  | { status: "refused"; reason: ScanRefusal; retryInMs?: number; retakeCause?: RetakeCause }
  /** Checking is not available: a legacy book, an older revision, or a photo that is no longer active. The photo keeps its place unless it ended. */
  | { status: "unavailable"; reason: "no-contract" | "other-revision" | "photo-ended" }
  | { status: "not-started" }
  | { status: "busy" };

export interface ScanFrame {
  photo: { id: string; printedRevision: string | null; active: boolean; sent?: boolean };
  book: { printedRevision: string | null };
  page: {
    printContract: PagePrintContract | null; imagePath: string | null; qrToken: string | null; questions: CropQuestion[];
    /**
     * The page images of the child's other printed pages of the same kind, in any of the child's printed books: the pages
     * this photo could show instead, such as a page that differs by a few digits (#456). Mismatched print holds the
     * affected questions for team review.
     */
    others: string[];
  };
}

export interface StoredScanCalibration {
  state: "running" | "ready" | "refused";
  token: string;
  revision: string;
  result: ScanCalibrationResult | null;
}

export type BeginAnswer =
  /** `previous`: the lease this one replaced, whose files this job removes. */
  | { status: "started"; previous: string | null }
  | { status: "busy" | "ready" | "refused" | "terminal" | "unknown" }
  | { status: "unavailable"; reason: "no-contract" | "other-revision" };

export type FinishAnswer = "ready" | "refused" | "terminal" | "stale" | "missing" | "unknown" | "invalid";

export interface PhotoRef { parent: string; photo: string }

export interface ScanCropStore {
  begin(o: PhotoRef & { token: string }): Promise<BeginAnswer>;
  /**
   * Takes a ready result made under an older sheet check back under this job's lease, to check it again: "started" with the
   * lease it replaces, or what begin would answer when the result is current, running or refused.
   */
  reopen(o: PhotoRef & { token: string; sheetCheck: number }): Promise<BeginAnswer>;
  /** Expires and refunds the current lease if the job still owns it and the photo has refunds left. */
  releaseTimeout(o: PhotoRef & { token: string }): Promise<boolean>;
  frame(o: PhotoRef): Promise<ScanFrame | null>;
  calibration(o: PhotoRef): Promise<StoredScanCalibration | null>;
  photoBytes(o: PhotoRef): Promise<Uint8Array>;
  printedBytes(path: string): Promise<Uint8Array | null>;
  /** False when the fence refused the file: the photo ended, or this job lost its lease. */
  put(o: PhotoRef & { token: string; part: string; bytes: Uint8Array }): Promise<boolean>;
  /** Removes one lease's files. Never another lease's: a stalled job must not remove the files of the job that replaced it. */
  clearLease(o: PhotoRef & { token: string }): Promise<void>;
  /** Removes all the photo's derived files, for a photo that has ended. */
  clearAll(o: PhotoRef): Promise<void>;
  finish(o: PhotoRef & { token: string; state: "ready" | "refused"; result: ScanCalibrationResult; bytes: number }): Promise<FinishAnswer>;
}

/** The largest number of crops at a time. Uploads of one job only. */
const UPLOADS_AT_ONCE = 4;

const LEASE_MARGIN_MS = 2_000;
/** How many of the child's other pages one step holds at a time: a child's whole history does not fit in a function's memory. */
const OTHERS_AT_ONCE = 4;
/** How many batches of other pages are downloading ahead of the one being compared: their bytes only, not their pixels. */
const FETCH_AHEAD = 3;
/**
 * The time one job may take up to the end of the sheet check, in ms. The route has 60 s, the lease 90 s, and the files
 * still have to be made and stored after it.
 */
const SHEET_CHECK_MS = 35_000;
const CHECK_TIMEOUT = Symbol("check-timeout");
/** The time a timed-out job may spend giving its attempt back, in ms: 35 s + 10 s stays inside the route's 60 s. */
const TIMEOUT_RECOVERY_MS = 10_000;

/** Bounds reads and decoding without letting a late answer resume the job. Reads make no stored changes. */
async function beforeDeadline<T>(read: () => Promise<T>, deadline: number): Promise<T | typeof CHECK_TIMEOUT> {
  const left = deadline - Date.now();
  if (left <= 0) return CHECK_TIMEOUT;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([
      read(),
      new Promise<typeof CHECK_TIMEOUT>((resolve) => { timer = setTimeout(() => resolve(CHECK_TIMEOUT), left); }),
    ]);
    return Date.now() >= deadline ? CHECK_TIMEOUT : answer;
  } finally { clearTimeout(timer); }
}

/**
 * Asks about the child's other pages a few at a time, and lets go of each batch before reading the next. Another page's
 * print ends it at once. A spot too faint to read refuses only once no other page's print has been found. "timeout": out
 * of time, and nothing can be said about the sheet.
 */
/** The bytes of one batch of the child's other pages. A page that cannot be read fails the job, which a later call tries again. */
type OtherBatch = Promise<Uint8Array[]>;
function fetchOthers(store: ScanCropStore, paths: readonly string[], from: number): OtherBatch {
  const batch = Promise.all(paths.slice(from, from + OTHERS_AT_ONCE).map(async (path) => {
    const bytes = await store.printedBytes(path);
    if (!bytes) throw new Error("scan crops: another page's image");
    return bytes;
  }));
  // A batch fetched ahead and never used (the photo was refused first) must not fail the process.
  batch.catch(() => undefined);
  return batch;
}

/**
 * Speed (#915): each batch's download overlaps the work before it. The first batch is fetched while the photo is
 * calibrated (`first`), and the next FETCH_AHEAD batches while one is compared. Suspect print is localized per batch.
 */
async function sheetVerdict(store: ScanCropStore, ask: ReturnType<typeof sheetChecker>, paths: readonly string[], deadline: number, localize: (spot: Box, isolatedFaint: boolean) => boolean, first?: OtherBatch): Promise<SheetRefusal | "this-page" | "timeout"> {
  let reason: SheetRefusal | undefined;
  // Speed (2026-12-13): a book's page images are small files that each wait on the network. FETCH_AHEAD batches are on
  // their way while one is decoded and compared; only one batch is ever decoded at a time.
  const pending = new Map<number, OtherBatch>();
  let fetched = 0;
  for (let i = 0; i < paths.length; i += OTHERS_AT_ONCE) {
    for (; fetched < paths.length && fetched <= i + FETCH_AHEAD * OTHERS_AT_ONCE; fetched += OTHERS_AT_ONCE)
      pending.set(fetched, fetched === 0 && first ? first : fetchOthers(store, paths, fetched));
    const current = pending.get(i)!;
    pending.delete(i);
    const batch = await beforeDeadline(async () => Promise.all((await current).map((bytes) => decode(bytes, 1))), deadline);
    if (batch === CHECK_TIMEOUT) return "timeout";
    for (const other of batch) {
      if (Date.now() >= deadline) return "timeout";
      const check = ask([other]);
      // A synchronous comparison runs to its end. Its late answer is not used, and the next page does not start.
      if (Date.now() >= deadline) return "timeout";
      if (check.verdict === "this-page") continue;
      const suspects = check.suspect ?? [];
      if (check.verdict === "faint" && check.isolatedFaint && suspects.length === 1) {
        if (localize(suspects[0], true)) continue;
      } else {
        suspects.forEach(spot => localize(spot, false));
      }
      if (check.verdict === "another-page" || !reason) reason = check.verdict;
    }
  }
  if (Date.now() >= deadline) return "timeout";
  return reason ?? "this-page";
}

const encode = (r: Raster, quality: number) => sharp(Buffer.from(r.data), { raw: { width: r.width, height: r.height, channels: r.channels } }).jpeg({ quality }).toBuffer();

/** The preview of a photo's stored calibration, for the photo's own revision only. */
export async function readScanPreview(store: ScanCropStore, ref: PhotoRef): Promise<ScanPreview> {
  const frame = await store.frame(ref);
  if (!frame || !frame.photo.active) return { status: "unavailable", reason: "photo-ended" };
  const contract = printContractForPhoto(frame.book, frame.page, frame.photo);
  if (contract.status !== "available") return { status: "unavailable", reason: contract.reason };
  const stored = await store.calibration(ref);
  if (!stored) return { status: "not-started" };
  if (stored.revision !== frame.photo.printedRevision) return { status: "unavailable", reason: "other-revision" };
  if (stored.state === "running") return { status: "busy" };
  if (stored.state === "refused") {
    const reason = stored.result?.reason ?? "failed";
    const retakeCause = reason === "retake" ? readRetakeCause(stored.result?.details?.retakeCause) : undefined;
    return { status: "refused", reason, ...(retakeCause ? { retakeCause } : {}) };
  }
  // Made before today's sheet check: not checked, until a job checks it again.
  const ready = frame.photo.sent ? currentSheetCheck(stored.result) : checkedReady(stored.result);
  if (!ready) return { status: "not-started" };
  const r = stored.result;
  if (!r?.straight || !r.crops || (!r.review && (!r.calibration || !calibrationForPhoto(r.calibration, frame.photo)))) return { status: "refused", reason: "failed" };
  const cutOff = r.cutOff?.filter((n) => !r.held?.some((h) => h.number === n));
  return {
    status: "ready", straight: { part: STRAIGHT_PART, ...r.straight },
    crops: r.crops.map((c) => ({ part: c.part, number: c.number, width: c.width, height: c.height })), notSupported: r.notSupported ?? [],
    ...(cutOff?.length ? { cutOff } : {}),
    ...(r.review ? { original: true } : {}),
  };
}

/**
 * Makes the photo's straightened page and crops, once, under a lease. A second caller finds the first's work or waits.
 * Throws on a failure outside the rules (a Storage or database error): the lease runs out, and a later call tries again.
 */
export async function runScanCrops(store: ScanCropStore, ref: PhotoRef, token: string, o: { sheetCheckMs?: number; manualPlacement?: boolean } = {}): Promise<ScanPreview> {
  const started = Date.now(), deadline = started + (o.sheetCheckMs ?? SHEET_CHECK_MS);
  const begin = await store.begin({ ...ref, token });
  if (begin.status === "unavailable") return { status: "unavailable", reason: begin.reason };
  if (begin.status === "terminal" || begin.status === "unknown") return { status: "unavailable", reason: "photo-ended" };
  if (begin.status === "busy") return { status: "busy" };
  let lease: BeginAnswer = begin;
  if (begin.status === "ready" && !checkedReady((await store.calibration(ref))?.result)) {
    // The versioned store checks whether Send beat this request under the same family lock.
    lease = await store.reopen({ ...ref, token, sheetCheck: SHEET_CHECK_VERSION });
    if (lease.status === "unavailable") return { status: "unavailable", reason: lease.reason };
    if (lease.status === "busy") return { status: "busy" };
    if (lease.status === "terminal" || lease.status === "unknown") return { status: "unavailable", reason: "photo-ended" };
  }
  if (lease.status !== "started") return readScanPreview(store, ref);
  const previous = lease.previous, leased = Date.now();
  const timedOut = async (): Promise<ScanPreview> => {
    monitorProduct("scan.check_failed", { photoId: ref.photo });
    // Use the lease-based retry delay when the refund allowance is spent or a refund cannot be confirmed.
    // Bounded: a database that stops answering must not hold the timeout answer past the route's limit. A refund that
    // lands after the bound only frees the photo sooner than the lease-based delay says.
    const recovery = Date.now() + TIMEOUT_RECOVERY_MS;
    const released = (await beforeDeadline(() => store.releaseTimeout({ ...ref, token }), recovery).catch(() => false)) === true;
    if (released && previous) {
      // A recheck can lose the previous token when its last attempt is refunded.
      const cleared = await beforeDeadline(() => store.clearLease({ ...ref, token: previous }), recovery).catch(() => CHECK_TIMEOUT);
      if (cleared === CHECK_TIMEOUT) monitorProduct("scan.recovery_failed", { photoId: ref.photo });
    }
    const retryInMs = released ? 0 : Math.max(0, leased + SCAN_LEASE_MS + LEASE_MARGIN_MS - Date.now());
    return { status: "refused", reason: "check-timeout", retryInMs };
  };

  const finished = async (state: "ready" | "refused", result: ScanCalibrationResult, bytes: number): Promise<ScanPreview> => {
    // A refusal leaves no file: not of this job, nor of the lease it replaced (a reopened ready result's files).
    if (state === "refused" && previous) await store.clearLease({ ...ref, token: previous });
    const answer = await store.finish({ ...ref, token, state, result, bytes });
    if (answer === "terminal" || answer === "unknown") { await store.clearAll(ref); return { status: "unavailable", reason: "photo-ended" }; }
    // Another job took over: its work is the answer.
    if (answer === "stale") return readScanPreview(store, ref);
    if (answer !== state) throw new Error(`scan crops: finish answered ${answer}`);
    return readScanPreview(store, ref);
  };

  const frame = await beforeDeadline(() => store.frame(ref), deadline);
  if (frame === CHECK_TIMEOUT) return timedOut();
  if (!frame || !frame.photo.active) return { status: "unavailable", reason: "photo-ended" };
  const contract = printContractForPhoto(frame.book, frame.page, frame.photo);
  if (contract.status !== "available") return { status: "unavailable", reason: contract.reason };

  const input = await beforeDeadline(async () => {
    const printedBytes = frame.page.imagePath ? await store.printedBytes(frame.page.imagePath) : null;
    if (!printedBytes || await sha256Hex(printedBytes) !== contract.contract.fingerprints.image) return null;
    return Promise.all([store.photoBytes(ref).then((bytes) => decode(bytes, 3)), decode(printedBytes, 1)]);
  }, deadline);
  if (input === CHECK_TIMEOUT) return timedOut();
  if (!input) return finished("refused", { reason: "printed-page-changed" }, 0);
  const [photo, printed] = input;
  if (!frame.page.qrToken) return finished("refused", { reason: "qr-mismatch", details: { qrRead: 0 } }, 0);
  const { layout } = contract.contract;
  const v2 = layout !== undefined;
  const writing = sheetWriting(frame.page.questions, contract.contract);
  const firstOthers = frame.page.others.length ? fetchOthers(store, frame.page.others, 0) : undefined;
  const result = calibratePhoto({ photo, printed, contract, pageLink: pageUrl(frame.page.qrToken), writing, manualPlacement: o.manualPlacement });
  if (Date.now() >= deadline) return timedOut();
  if (result.status === "unavailable") return { status: "unavailable", reason: result.reason };
  if (result.status === "refused" && !o.manualPlacement) return finished("refused", { reason: result.reason, details: result.details }, 0);
  const calibration = result.status === "calibrated" ? result.calibration : null;
  let review: ScanCalibrationResult["review"] = result.status === "review" || result.status === "refused" ? result.reason : undefined;
  const planned = cropPlan(frame.page.questions, v2);
  const cutOff: number[] = [];
  const held = new Map<number, QuestionHold>();
  const covered: CoveredRegionDetails[] = [];
  const snaps: AnswerSnap[] = [];
  const crops: (typeof planned.crops[number] & { display?: { box: Box; areas: Box[] } })[] = [];
  if (calibration) {
    // Compare distinctive print wherever another page of this book differs (#456, #975).
    const ask = sheetChecker({ photo, printed, transform: calibration.transform, writing, sheet: calibration, layout });
    const boxes = frame.page.questions.flatMap((q) => {
      const box = q.box ?? planned.crops.find((c) => c.number === q.number)?.box;
      return box ? [{ number: q.number, box }] : [];
    });
    let unclaimed = false;
    const localize = (spot: Box, isolatedFaint: boolean) => {
      const near = boxes.map(({ number, box }) => ({ number, distance: boxDistance(box, spot) }));
      const nearest = Math.min(...near.map(q => q.distance));
      if (nearest > 96) { unclaimed = true; return false; }
      const closest = near.filter(q => q.distance === nearest);
      // A single cell outside one question can be print noise. The answer regions still pass their normal placement check.
      if (isolatedFaint && nearest > 0 && closest.length === 1) return true;
      for (const q of closest) held.set(q.number, "covered");
      return false;
    };
    const sheet = await sheetVerdict(store, ask, frame.page.others, deadline, localize, firstOthers);
    if (sheet === "timeout") return timedOut();
    if (sheet !== "this-page" && (unclaimed || !held.size)) review = sheet;

    if (!review) {
      const place = answerPlacement({ photo, printed, calibration, writing, layout });
      const page = contract.contract.coordinates.image;
      const hidden = calibration.hiddenMarks?.map((m) => contract.contract.marks.points[m]) ?? [];
      for (const crop of planned.crops) {
        if (held.has(crop.number)) continue;
        if (!cropInPhoto(calibration, contract.contract, crop.box)) { cutOff.push(crop.number); continue; }
        const question = frame.page.questions.find((q) => q.number === crop.number)!;
        const regions = cropRegions(question, v2).map((region) => {
          const x = region.box.x + region.box.width / 2, y = region.box.y + region.box.height / 2;
          const check = hidden.some((m) => (m.x < page.width / 2) === (x < page.width / 2) && (m.y < page.height / 2) === (y < page.height / 2));
          return { regionId: region.id, ...place(region.box, check) };
        });
        for (const region of regions) {
          if (region.issue === "covered") {
            const index = question.regions?.findIndex(r => r.id === region.regionId) ?? -1;
            if (index >= 0) covered.push({ question: crop.number, region: index + 1, ...region.ring });
          }
        }
        snaps.push(...regions.map(({ regionId, box, offset }) => ({ number: crop.number, regionId, box, offset })));
        const issue = regions.find((r) => r.issue === "covered")?.issue ?? regions.find((r) => r.issue)?.issue;
        if (issue) { held.set(crop.number, issue); continue; }
        const box = enclosingBox(regions.map(r => r.box));
        if (cropInPhoto(calibration, contract.contract, box)) crops.push({ ...crop, box });
        else cutOff.push(crop.number);
      }
    }
  }

  const content = scanContentBounds(contract.contract);
  const questions = frame.page.questions.map(q => ({ ...q, regions: placedRegions(q, snaps) }));
  if (calibration) for (const crop of crops) {
    const question = questions.find(q => q.number === crop.number)!;
    const regions = cropRegions(question, v2);
    const reaches = regions.map(region => {
      const reach = region.kind === "box" ? region.reach : answerReach(region, question.number, questions, content);
      return reach && limitReachToPhoto(calibration, contract.contract, region.box, reach);
    });
    if (!reaches.some(Boolean)) continue;
    const margin = cropMargin(crop.box);
    const page = { x: 0, y: 0, ...contract.contract.coordinates.image };
    const areas = regions.map((region, index) => {
      const reach = reaches[index];
      if (reach) return reach;
      if (region.kind !== "choice") return region.box;
      const padded = boundedAnswerArea(region, question.number, questions, page, margin, margin);
      return limitReachToPhoto(calibration, contract.contract, region.box, padded);
    });
    crop.display = { box: enclosingBox(areas), areas };
  }
  if (Date.now() >= deadline) return timedOut();
  if (previous) await store.clearLease({ ...ref, token: previous });
  const straight = calibration && !review ? straightenedPage(photo, calibration, contract.contract) : photo;
  const uploads = [
    { part: STRAIGHT_PART, raster: straight, quality: 78 },
    ...(calibration ? crops.map((c) => ({ part: cropPart(c.number), raster: renderAnswerCrop(photo, calibration, contract.contract, c.box, c.display), quality: 85 })) : []),
  ];
  let bytes = 0;
  for (let i = 0; i < uploads.length; i += UPLOADS_AT_ONCE) {
    const stored = await Promise.all(uploads.slice(i, i + UPLOADS_AT_ONCE).map(async (u) => {
      const data = await encode(u.raster, u.quality);
      bytes += data.length;
      return store.put({ ...ref, token, part: u.part, bytes: data });
    }));
    // Refused: the photo ended or the lease went. Ask finish which, without writing anything more.
    if (stored.includes(false)) return finished("ready", {}, 1);
  }
  const rasters = new Map(uploads.map((u) => [u.part, u.raster]));
  return finished("ready", {
    sheetCheck: SHEET_CHECK_VERSION, ...(calibration && !review ? { calibration } : {}), ...(review ? { review } : {}),
    parts: uploads.map((u) => u.part), straight: { width: straight.width, height: straight.height }, notSupported: planned.notSupported,
    ...(review || held.size ? { details: { ...result.details, ...(covered.length ? { covered } : {}) } } : {}),
    ...(held.size ? { held: Array.from(held, ([number, issue]) => ({ number, issue })).sort((a, b) => a.number - b.number) } : {}),
    ...(snaps.length ? { snaps } : {}),
    ...(cutOff.length || held.size ? { cutOff: [...cutOff, ...held.keys()] } : {}),
    crops: crops.map((c) => {
      const part = cropPart(c.number), r = rasters.get(part)!;
      return { part, number: c.number, itemId: c.itemId, regionId: c.regionId, ...(c.regionIds ? { regionIds: c.regionIds } : {}), box: c.box, ...(c.display ? { displayBox: c.display.box } : {}), width: r.width, height: r.height };
    }),
  }, bytes);
}

