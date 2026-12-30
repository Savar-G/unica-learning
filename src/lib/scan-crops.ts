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

export const SCAN_LEASE_MS = 90_000;
export const STRAIGHT_PART = "straight";
export const cropPart = (n: number) => `crop-${n}`;
export const isScanPart = (part: string) => part === STRAIGHT_PART || /^crop-[0-9]{1,3}$/.test(part);
export const isFenceRefusal = (message: string) => /\bcode: (P0001|55000)\b/.test(message);

export const scanPartPath = (parent: string, photo: string, token: string, part: string) => `${parent}/${photo}/${token}-${part}.jpg`;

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

export interface AnswerSnap {
  number: number;
  regionId: string;
  box: Box;
  offset: Point;
}
export type QuestionHold = "covered" | "alignment";

export interface ScanCalibrationResult {
  calibration?: Calibration;
  review?: CalibrationRefusal | SheetRefusal;
  held?: { number: number; issue: QuestionHold }[];
  snaps?: AnswerSnap[];
  parts?: string[];
  straight?: { width: number; height: number };
  crops?: ScanCrop[];
  notSupported?: number[];
  cutOff?: number[];
  reason?: ScanRefusal;
  details?: ScanCalibrationDetails;
  sheetCheck?: number;
}

export const SHEET_CHECK_VERSION = 2;

export const checkedReady = (result: { sheetCheck?: unknown } | null | undefined) =>
  typeof result?.sheetCheck === "number" && result.sheetCheck >= SHEET_CHECK_VERSION;

export function reviewableRetake(reason: unknown, details?: { qrRead?: unknown; qrPatches?: unknown; retakeCause?: unknown }) {
  return reason === "retake" && details?.qrRead === 2 && details.retakeCause === "unknown"
    && typeof details.qrPatches === "number" && details.qrPatches >= 20;
}

export type ScanPreview =
  | { status: "ready"; straight: { part: string; width: number; height: number }; crops: { part: string; number: number; width: number; height: number }[]; notSupported: number[]; cutOff?: number[]; original?: true }
  | { status: "refused"; reason: ScanRefusal; retryInMs?: number; retakeCause?: RetakeCause }
  | { status: "unavailable"; reason: "no-contract" | "other-revision" | "photo-ended" }
  | { status: "not-started" }
  | { status: "busy" };

export interface ScanFrame {
  photo: { id: string; printedRevision: string | null; active: boolean; sent?: boolean };
  book: { printedRevision: string | null };
  page: {
    printContract: PagePrintContract | null; imagePath: string | null; qrToken: string | null; questions: CropQuestion[];
    others: string[];
  };
}

type ScanPreviewFrame = Pick<ScanFrame, "photo" | "book"> & { page: Pick<ScanFrame["page"], "printContract"> };

export interface StoredScanCalibration {
  state: "running" | "ready" | "refused";
  token: string;
  revision: string;
  result: ScanCalibrationResult | null;
}

export type BeginAnswer =
  | { status: "started"; previous: string | null }
  | { status: "busy" | "ready" | "refused" | "terminal" | "unknown" }
  | { status: "unavailable"; reason: "no-contract" | "other-revision" };

export type FinishAnswer = "ready" | "refused" | "terminal" | "stale" | "missing" | "unknown" | "invalid";

export interface PhotoRef { parent: string; photo: string }

export interface ScanCropStore {
  begin(o: PhotoRef & { token: string }): Promise<BeginAnswer>;
  reopenRefusal(o: PhotoRef & { token: string; revision: string }): Promise<void>;
  reopen(o: PhotoRef & { token: string; sheetCheck: number }): Promise<BeginAnswer>;
  releaseTimeout(o: PhotoRef & { token: string }): Promise<boolean>;
  previewFrame(o: PhotoRef): Promise<ScanPreviewFrame | null>;
  frame(o: PhotoRef): Promise<ScanFrame | null>;
  calibration(o: PhotoRef): Promise<StoredScanCalibration | null>;
  photoBytes(o: PhotoRef): Promise<Uint8Array>;
  printedBytes(path: string): Promise<Uint8Array | null>;
  put(o: PhotoRef & { token: string; part: string; bytes: Uint8Array }): Promise<boolean>;
  clearLease(o: PhotoRef & { token: string }): Promise<void>;
  clearAll(o: PhotoRef): Promise<void>;
  finish(o: PhotoRef & { token: string; state: "ready" | "refused"; result: ScanCalibrationResult; bytes: number }): Promise<FinishAnswer>;
}

const UPLOADS_AT_ONCE = 8;

const LEASE_MARGIN_MS = 2_000;
const OTHERS_AT_ONCE = 4;
const FETCH_AHEAD = 3;
const SHEET_CHECK_MS = 35_000;
const CHECK_TIMEOUT = Symbol("check-timeout");
const TIMEOUT_RECOVERY_MS = 10_000;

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

type OtherBatch = Promise<Uint8Array[]>;
function fetchOthers(store: ScanCropStore, paths: readonly string[], from: number): OtherBatch {
  const batch = Promise.all(paths.slice(from, from + OTHERS_AT_ONCE).map(async (path) => {
    const bytes = await store.printedBytes(path);
    if (!bytes) throw new Error("scan crops: another page's image");
    return bytes;
  }));
  // External (Node.js): attach a no-op catch handler to prefetched page batches to avoid unhandledRejection if abandoned.
  batch.catch(() => undefined);
  return batch;
}

async function sheetVerdict(store: ScanCropStore, ask: ReturnType<typeof sheetChecker>, paths: readonly string[], deadline: number, localize: (spot: Box, isolatedFaint: boolean) => boolean, first?: OtherBatch): Promise<SheetRefusal | "this-page" | "timeout"> {
  let reason: SheetRefusal | undefined;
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

export async function readScanPreview(store: Pick<ScanCropStore, "previewFrame" | "calibration">, ref: PhotoRef): Promise<ScanPreview> {
  const [frame, stored] = await Promise.all([store.previewFrame(ref), store.calibration(ref)]);
  return previewOf(frame, stored);
}

function previewOf(frame: ScanPreviewFrame | null, stored: StoredScanCalibration | null): ScanPreview {
  if (!frame || !frame.photo.active) return { status: "unavailable", reason: "photo-ended" };
  const contract = printContractForPhoto(frame.book, frame.page, frame.photo);
  if (contract.status !== "available") return { status: "unavailable", reason: contract.reason };
  if (!stored) return { status: "not-started" };
  if (stored.revision !== frame.photo.printedRevision) return { status: "unavailable", reason: "other-revision" };
  if (stored.state === "running") return { status: "busy" };
  if (stored.state === "refused") {
    const reason = stored.result?.reason ?? "failed";
    if (!frame.photo.sent && reviewableRetake(reason, stored.result?.details)) return { status: "not-started" };
    const retakeCause = reason === "retake" ? readRetakeCause(stored.result?.details?.retakeCause) : undefined;
    return { status: "refused", reason, ...(retakeCause ? { retakeCause } : {}) };
  }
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

export async function runScanCrops(store: ScanCropStore, ref: PhotoRef, token: string, o: { sheetCheckMs?: number; manualPlacement?: boolean; photoBytes?: Uint8Array } = {}): Promise<ScanPreview> {
  const started = Date.now(), deadline = started + (o.sheetCheckMs ?? SHEET_CHECK_MS);
  let lease = await store.begin({ ...ref, token });
  if (lease.status === "refused") {
    const [frame, stored] = await Promise.all([store.previewFrame(ref), store.calibration(ref)]);
    const preview = previewOf(frame, stored);
    if (stored?.state !== "refused" || preview.status !== "not-started") return preview;
    await store.reopenRefusal({ ...ref, token: stored.token, revision: stored.revision });
    lease = await store.begin({ ...ref, token });
  }
  if (lease.status === "ready" && !checkedReady((await store.calibration(ref))?.result)) {
    lease = await store.reopen({ ...ref, token, sheetCheck: SHEET_CHECK_VERSION });
  }
  if (lease.status === "unavailable") return { status: "unavailable", reason: lease.reason };
  if (lease.status === "busy") return { status: "busy" };
  if (lease.status === "terminal" || lease.status === "unknown") return { status: "unavailable", reason: "photo-ended" };
  if (lease.status !== "started") return readScanPreview(store, ref);
  const previous = lease.previous, leased = Date.now();
  const timedOut = async (): Promise<ScanPreview> => {
    monitorProduct("scan.check_failed", { photoId: ref.photo });
    const recovery = Date.now() + TIMEOUT_RECOVERY_MS;
    const released = (await beforeDeadline(() => store.releaseTimeout({ ...ref, token }), recovery).catch(() => false)) === true;
    if (released && previous) {
      const cleared = await beforeDeadline(() => store.clearLease({ ...ref, token: previous }), recovery).catch(() => CHECK_TIMEOUT);
      if (cleared === CHECK_TIMEOUT) monitorProduct("scan.recovery_failed", { photoId: ref.photo });
    }
    const retryInMs = released ? 0 : Math.max(0, leased + SCAN_LEASE_MS + LEASE_MARGIN_MS - Date.now());
    return { status: "refused", reason: "check-timeout", retryInMs };
  };

  const frame = await beforeDeadline(() => store.frame(ref), deadline);
  if (frame === CHECK_TIMEOUT) return timedOut();
  if (!frame || !frame.photo.active) return { status: "unavailable", reason: "photo-ended" };
  const contract = printContractForPhoto(frame.book, frame.page, frame.photo);
  if (contract.status !== "available") return { status: "unavailable", reason: contract.reason };

  const finished = async (state: "ready" | "refused", result: ScanCalibrationResult, bytes: number): Promise<ScanPreview> => {
    if (state === "refused" && previous) await store.clearLease({ ...ref, token: previous });
    const answer = await store.finish({ ...ref, token, state, result, bytes });
    if (answer === "terminal" || answer === "unknown") { await store.clearAll(ref); return { status: "unavailable", reason: "photo-ended" }; }
    if (answer === "stale") return readScanPreview(store, ref);
    if (answer !== state) throw new Error(`scan crops: finish answered ${answer}`);
    return previewOf(frame, { state, token, revision: frame.photo.printedRevision!, result });
  };

  const firstOthers = frame.page.others.length ? fetchOthers(store, frame.page.others, 0) : undefined;
  const input = await beforeDeadline(async () => {
    const photo = (o.photoBytes ? Promise.resolve(o.photoBytes) : store.photoBytes(ref)).then((bytes) => decode(bytes, 3));
    photo.catch(() => undefined);
    const printedBytes = frame.page.imagePath ? await store.printedBytes(frame.page.imagePath) : null;
    if (!printedBytes || await sha256Hex(printedBytes) !== contract.contract.fingerprints.image) return null;
    return Promise.all([photo, decode(printedBytes, 1)]);
  }, deadline);
  if (input === CHECK_TIMEOUT) return timedOut();
  if (!input) return finished("refused", { reason: "printed-page-changed" }, 0);
  const [photo, printed] = input;
  if (!frame.page.qrToken) return finished("refused", { reason: "qr-mismatch", details: { qrRead: 0 } }, 0);
  const { layout } = contract.contract;
  const v2 = layout !== undefined;
  const writing = sheetWriting(frame.page.questions, contract.contract);
  const result = calibratePhoto({ photo, printed, contract, pageLink: pageUrl(frame.page.qrToken), writing, manualPlacement: o.manualPlacement });
  if (Date.now() >= deadline) return timedOut();
  if (result.status === "unavailable") return { status: "unavailable", reason: result.reason };
  if (result.status === "refused" && !o.manualPlacement && !reviewableRetake(result.reason, result.details)) {
    return finished("refused", { reason: result.reason, details: result.details }, 0);
  }
  const calibration = result.status === "calibrated" ? result.calibration : null;
  let review: ScanCalibrationResult["review"] = result.status === "review" || result.status === "refused" ? result.reason : undefined;
  const planned = cropPlan(frame.page.questions, v2);
  const cutOff: number[] = [];
  const held = new Map<number, QuestionHold>();
  const covered: CoveredRegionDetails[] = [];
  const snaps: AnswerSnap[] = [];
  const crops: (typeof planned.crops[number] & { display?: { box: Box; areas: Box[] } })[] = [];
  if (calibration) {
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
  const parts = [
    { part: STRAIGHT_PART, quality: 78, render: () => straight },
    ...(calibration ? crops.map((c) => ({ part: cropPart(c.number), quality: 85, render: () => renderAnswerCrop(photo, calibration, contract.contract, c.box, c.display) })) : []),
  ];
  let bytes = 0, next = 0, fenced = false;
  const rasters = new Map<string, { width: number; height: number }>();
  await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, async () => {
    for (let u = parts[next++]; u && !fenced; u = parts[next++]) {
      const raster = u.render();
      rasters.set(u.part, { width: raster.width, height: raster.height });
      const data = await encode(raster, u.quality);
      bytes += data.length;
      if (!await store.put({ ...ref, token, part: u.part, bytes: data })) fenced = true;
    }
  }));
  if (fenced) return finished("ready", {}, 1);
  return finished("ready", {
    sheetCheck: SHEET_CHECK_VERSION, ...(calibration && !review ? { calibration } : {}), ...(review ? { review } : {}),
    parts: parts.map((u) => u.part), straight: { width: straight.width, height: straight.height }, notSupported: planned.notSupported,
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

