import sharp from "sharp";
import jsQR from "jsqr";
import { QR_ZOOM_PASSES } from "@/lib/scan-qr-windows";
import { diagnoseUnreadablePhoto } from "@/lib/scan-retake-diagnosis";
import type { RetakeCause } from "@/lib/scan-retake-cause";
import { outlinePhotoCodes } from "@/lib/scan-qr-outline";
import type { Raster } from "@/lib/scan-raster";
import { SCAN_MARKS, type Box, type PagePrintContract } from "@/lib/workbook-print-contract";
import { isScanLayout } from "@/lib/workbook-print-layout";
import { SCAN_LAYOUTS, SCAN_QR_QUIET_MODULES, type ScanLayoutId } from "@/lib/workbook-v2/contract";

export const SCAN_INPUT_BYTES = 20 * 1024 * 1024;
export const SCAN_PIXELS = 48_000_000;

/** A 2.5× close-up of the straightened page inside one reach. */
export async function zoomScanAnswerReach(image: Uint8Array, reach: Box, page?: { width: number; height: number }): Promise<Uint8Array | null> {
  // Inward rounding keeps the crop inside the reach when a midpoint is fractional.
  const left = Math.ceil(reach.x), top = Math.ceil(reach.y);
  const width = Math.floor(reach.x + reach.width) - left, height = Math.floor(reach.y + reach.height) - top;
  if (width < 1 || height < 1) return null;
  const source = sharp(image, page ? { limitInputPixels: SCAN_PIXELS, failOn: "warning" } : undefined);
  if (page) {
    const actual = await source.metadata();
    if (actual.width !== page.width || actual.height !== page.height || (actual.orientation ?? 1) !== 1 ||
      left < 0 || top < 0 || left + width > page.width || top + height > page.height) return null;
  }
  return source.extract({ left, top, width, height })
    .resize(Math.round(width * 2.5), Math.round(height * 2.5), { fit: "fill" }).jpeg().toBuffer();
}

/** The straightened page as one grey channel, for code that checks drawn ink in pixels. Null when it cannot be decoded. */
export async function scanGreyRaster(image: Uint8Array): Promise<Raster | null> {
  try {
    const { data, info } = await sharp(image, { limitInputPixels: SCAN_PIXELS, failOn: "warning" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, channels: 1 };
  } catch { return null; }
}

/** Decode actual bytes before persistence. Sharp strips metadata unless explicitly asked to keep it. */
type SpreadContract = (token: string) => Promise<PagePrintContract | "unsupported" | null>;

export async function normalizeScanPhoto(input: Uint8Array, limits = { inputBytes: SCAN_INPUT_BYTES, pixels: SCAN_PIXELS, outputBytes: SCAN_INPUT_BYTES }, contractFor?: SpreadContract, allowUnreadable = false) {
  if (!input.length || input.length > limits.inputBytes) throw new Error("size");
  const source = sharp(input, { limitInputPixels: limits.pixels, failOn: "warning", animated: false });
  const metadata = await source.metadata();
  if (!metadata.width || !metadata.height || metadata.width * metadata.height > limits.pixels || (metadata.pages ?? 1) > 1
    || !["jpeg", "png", "webp", "heif"].includes(metadata.format ?? "")) throw new Error("image");
  const normalized = await source.autoOrient().resize({ width: 2800, height: 2800, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
  if (normalized.data.length > limits.outputBytes) throw new Error("size");
  const first = await pageCode(normalized.data, normalized.info);
  if (!first || "retakeCause" in first) {
    const retakeCause = first?.retakeCause;
    if (allowUnreadable) return { bytes: normalized.data, width: normalized.info.width, height: normalized.info.height, token: "", spread: null, alternateToken: undefined, retakeCause };
    throw new Error("qr", { cause: retakeCause });
  }
  const { spread, token, alternateToken } = await spreadPages(normalized.data, normalized.info, first, limits.outputBytes, contractFor);
  return { bytes: normalized.data, token, width: normalized.info.width, height: normalized.info.height, spread, alternateToken };
}

/** One page of a two-page photo: its own half of the photo, the other page painted white, with its own code. */
export interface SpreadPage { bytes: Buffer; token: string; width: number; height: number }

interface Point { x: number; y: number }
/** A page code read in the photo: its token, centre, side (photo pixels) and the code's own rightward direction. */
interface PageCode { token: string; center: Point; side: number; dir: Point; modules: number }

/**
 * Printed page geometry, as parts of the page's width (src/lib/workbook-template.ts): the footer code's symbol is 0.0572
 * wide, its centre 0.114 from the page's left edge (measured on the rendered Robin pages); the corner marks start 0.027 in.
 */
const CODE_SIDE = 0.0572, CODE_CENTER_X = 0.114;
/**
 * The rest of the printed page, in the same page-width units from its top-left corner (measured on straightened Robin
 * pages, 2026-11-14): the code's centre is 1.18 down; the page is 11/8.5 tall; the corner marks sit 0.027 in; the
 * printed content (questions and their boxes) lies between 0.075 and 0.925 across and 0.06 and 1.24 down.
 */
const CODE_CENTER_Y = 1.18, PAGE_HEIGHT = 11 / 8.5, CONTENT_X = [0.075, 0.925] as const, CONTENT_Y = [0.06, 1.24] as const;
/**
 * For a two-page photo, how far outside the photo, in page widths, a page's corner mark placed by its code may fall
 * (#965 review: a quarter of the next page in view is not a page in view; a sliver puts its far marks about 0.75 out).
 * The placement from the code is off by a few hundredths at the far corners: a real spread (IMG_2187, 2026-11-14) put
 * one mark 5 px inside the edge. A mark truly cut off is then refused by the page check like any other. And how far the
 * cut between the pages must stay from either page's printed content (a page curled or turned at the spine reaches over
 * the line, and its answers there would be cut).
 */
const SPREAD_MARK_OVERHANG = 0.03, SPREAD_CUT_CLEARANCE = 0.01;
/** The largest crop, in pixels a side after zooming, that the second page's code is looked for in (memory and time). */
const SECOND_CODE_MAX_SIDE = 2400;
/**
 * A two-page photo (#915): an open book flat, two pages side by side. The other page's code sits one page width (plus
 * the gutter) along the first code's own rightward direction, at the same height on its page. Real spreads measured
 * 1.01 to 1.11 page widths apart (2026-11-14); anything outside these bounds is not taken as a spread.
 */
const SPREAD_DISTANCE = [0.9, 1.3] as const, SPREAD_OFF_AXIS = 0.1, SPREAD_SIDE_RATIO = [0.8, 1.25] as const, SPREAD_ALIGN = Math.cos((12 * Math.PI) / 180);

const readQr = (data: Buffer, width: number, height: number) => jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: "attemptBoth" });

/** A code jsQR read in a crop, mapped back to photo pixels; null for a link that is not a page's. */
function codeOf(found: NonNullable<ReturnType<typeof readQr>>, left: number, top: number, zoom: number): PageCode | null {
  const token = tokenOf(found.data);
  if (!token) return null;
  const l = found.location, at = (p: Point) => ({ x: left + p.x / zoom, y: top + p.y / zoom });
  const tl = at(l.topLeftCorner), tr = at(l.topRightCorner), br = at(l.bottomRightCorner);
  const side = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  if (!(side > 0)) return null;
  return { token, center: { x: (tl.x + br.x) / 2, y: (tl.y + br.y) / 2 }, side, dir: { x: (tr.x - tl.x) / side, y: (tr.y - tl.y) / side }, modules: 17 + 4 * found.version };
}

/** The page token a QR link carries, or null for any other link. */
function tokenOf(link: string): string | null {
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  const token = /^\/tutor\/p\/([A-Za-z0-9_-]{16,64})$/.exec(url.pathname)?.[1];
  return token && url.origin === "https://unicalearning.com" && !url.username && !url.password && !url.search && !url.hash ? token : null;
}

/**
 * The page's token from its QR code: first over the whole photo, then in crops zoomed 2× and then 3× (QR_ZOOM_PASSES), where a phone photo's small
 * code reads when the whole photo's does not. The page prints its code low on the left, so the lower crops come first.
 * Calibration reads the code in place at the same zooms (`qrBound` in scan-calibration.ts), so a photo taken here for its
 * code is not refused there for it; change the two together.
 */
async function pageCode(jpeg: Buffer, size: { width: number; height: number }): Promise<PageCode | { retakeCause: RetakeCause } | null> {
  const whole = await sharp(jpeg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // A read that is not a page link (a misread, or another code in view) does not end the search: the windows still look.
  const first = readQr(whole.data, whole.info.width, whole.info.height);
  let sawCode = Boolean(first);
  const wholeCode = first && codeOf(first, 0, 0, 1);
  if (wholeCode) return wholeCode;
  if (Math.floor(size.width / 2) < 16 || Math.floor(size.height / 2) < 16) return null;
  const { data: rgb } = await sharp(jpeg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const raster = { ...size, channels: 3 as const, data: rgb };
  for (const found of outlinePhotoCodes(raster)) {
    sawCode = true;
    const token = tokenOf(found.link);
    if (!token) continue;
    const [tl, tr, br] = found.corners;
    const side = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    if (!(side > 0)) continue;
    return { token, center: { x: (tl.x + br.x) / 2, y: (tl.y + br.y) / 2 }, side,
      dir: { x: (tr.x - tl.x) / side, y: (tr.y - tl.y) / side }, modules: found.modules };
  }
  for (const [zoom, part, windows] of QR_ZOOM_PASSES) for (const [x, y] of windows) {
    const width = Math.floor(size.width * part), height = Math.floor(size.height * part);
    if (width < 16 || height < 16) continue;
    const left = Math.min(Math.round(x * size.width), size.width - width), top = Math.min(Math.round(y * size.height), size.height - height);
    const { data, info } = await sharp(jpeg).extract({ left, top, width, height })
      .resize({ width: width * zoom, height: height * zoom, fit: "fill", kernel: "lanczos3" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const found = read(data, info.width, info.height);
    sawCode ||= Boolean(found);
    const code = found && codeOf(found, left, top, zoom);
    if (code) return code;
  }
  return sawCode ? null : { retakeCause: diagnoseUnreadablePhoto(raster) };
}
const read = readQr;

/** A page code read in a square around `center` (side `size`), at 1×, 2× and 3×; null when none reads or it is outside. */
async function codeAround(jpeg: Buffer, photo: { width: number; height: number }, center: Point, size: number): Promise<PageCode | null> {
  const left = Math.max(0, Math.round(center.x - size / 2)), top = Math.max(0, Math.round(center.y - size / 2));
  const width = Math.min(photo.width, Math.round(center.x + size / 2)) - left, height = Math.min(photo.height, Math.round(center.y + size / 2)) - top;
  // The code must lie well inside the photo: a predicted place at the edge is not a page in view.
  if (width < size * 0.6 || height < size * 0.6) return null;
  for (const zoom of [1, 2, 3]) {
    // A zoom is only for a small code; a crop that would pass the cap is not read again larger.
    if (zoom > 1 && Math.max(width, height) * zoom > SECOND_CODE_MAX_SIDE) break;
    const { data, info } = await sharp(jpeg).extract({ left, top, width, height })
      .resize({ width: width * zoom, height: height * zoom, fit: "fill", kernel: "lanczos3" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const found = readQr(data, info.width, info.height);
    if (found) return codeOf(found, left, top, zoom);
  }
  return null;
}

/**
 * The two pages of an open book photographed flat, or null for a photo of one page (the usual case: then nothing changes).
 * Only where the first code's page puts a neighbouring page's code is another code looked for, and it counts only as the
 * other page of a spread: another page's token, the same size and direction, one page width away along the first code's
 * own rightward direction and at the same height. Each page then keeps its own side of the line between the two pages and
 * the other side is painted white, so its own code and corner marks are the only ones its photo shows. A page photo is
 * still bound to its page by its own code and checked against its own print like any other photo; this never decides a page.
 */
async function spreadPages(jpeg: Buffer, photo: { width: number; height: number }, first: PageCode, outputBytes: number, contractFor?: SpreadContract): Promise<{ spread: SpreadPage[] | null; token: string; alternateToken?: string }> {
  const firstContract = await contractFor?.(first.token) ?? null;
  if (firstContract === "unsupported" || (firstContract?.layout !== undefined && !isScanLayout(firstContract.layout))) throw new Error("page");
  if (firstContract?.layout && contractFor) return v2Spread(jpeg, photo, first, outputBytes, firstContract.layout, contractFor);
  const width = first.side / CODE_SIDE;
  let other: PageCode | null = null;
  for (const sign of [1, -1]) {
    const at = { x: first.center.x + sign * width * 1.08 * first.dir.x, y: first.center.y + sign * width * 1.08 * first.dir.y };
    const found = await codeAround(jpeg, photo, at, width * 0.8);
    if (found && found.token !== first.token && spreadPair(first, found, width)) { other = found; break; }
  }
  if (!other) return { spread: null, token: first.token };
  // Both pages must be in the photo, every corner mark (#965 review). Otherwise it is a photo of one page, the one more
  // of whose corners are in view (the first code read on a tie): a sliver of the next page never becomes a page photo.
  const otherContract = await contractFor?.(other.token) ?? null;
  if (otherContract === "unsupported" || otherContract?.layout !== undefined) return { spread: null, token: first.token };
  const [firstIn, otherIn] = [marksInView(first, photo, firstContract), marksInView(other, photo, otherContract)];
  if (firstIn < 4 || otherIn < 4) return { spread: null, token: otherIn > firstIn ? other.token : first.token };
  // Left and right in the pages' own direction (the photo may be turned).
  const along = (c: PageCode) => c.center.x * first.dir.x + c.center.y * first.dir.y;
  const [left, right] = along(first) < along(other) ? [first, other] : [other, first];
  const pageWidth = (left.side + right.side) / 2 / CODE_SIDE;
  // The line between the pages: halfway between the left page's right edge and the right page's left edge.
  const edge = (c: PageCode, t: number) => ({ x: c.center.x + t * pageWidth * first.dir.x, y: c.center.y + t * pageWidth * first.dir.y });
  const a = edge(left, 1 - CODE_CENTER_X), b = edge(right, -CODE_CENTER_X);
  const split = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  // The cut must pass between the two pages' printed content, top to bottom, each page placed by its own code: a page
  // curled or turned at the spine can cross the line. Keep the whole image and let admission try either code.
  const across = (p: Point) => ((p.x - split.x) * first.dir.x + (p.y - split.y) * first.dir.y) / pageWidth;
  const leftEdge = CONTENT_Y.map((y) => across(pagePoint(left, { x: CONTENT_X[1], y })));
  const rightEdge = CONTENT_Y.map((y) => across(pagePoint(right, { x: CONTENT_X[0], y })));
  if (Math.max(...leftEdge) > -SPREAD_CUT_CLEARANCE || Math.min(...rightEdge) < SPREAD_CUT_CLEARANCE) {
    return { spread: null, token: first.token, alternateToken: other.token };
  }
  return splitPhoto(jpeg, photo, first, left, right, split, outputBytes);
}

/** Place the spread's gutter from the outer codes of its back (left) and front (right) pages. */
async function v2Spread(jpeg: Buffer, photo: { width: number; height: number }, first: PageCode, outputBytes: number, layout: ScanLayoutId, contractFor: SpreadContract) {
  const layouts = SCAN_LAYOUTS[layout.version];
  const from = layouts[layout.side], sign = layout.side === "back" ? 1 : -1;
  const nextSide = layout.side === "back" ? "front" : "back", next = layouts[nextSide];
  const centerX = ({ qr }: typeof from) => qr.x + qr.w / 2;
  const pointScale = (c: PageCode, g: typeof from) => c.side * (c.modules + 2 * SCAN_QR_QUIET_MODULES) / (g.qr.w * c.modules);
  const scale = pointScale(first, from), width = from.paper.w * scale;
  const separation = 1 + Math.abs(centerX(next) - centerX(from)) / from.paper.w;
  const predict = (separation + 0.08) * width * sign;
  const at = { x: first.center.x + predict * first.dir.x, y: first.center.y + predict * first.dir.y };
  const other = await codeAround(jpeg, photo, at, width * 0.8);
  const single = { spread: null, token: first.token };
  if (!other || other.token === first.token) return single;
  const otherScale = pointScale(other, next);
  if (!spreadPair(first, other, width, [separation - 0.1, separation + 0.3], otherScale / scale)) return single;
  const dx = other.center.x - first.center.x, dy = other.center.y - first.center.y;
  if ((dx * first.dir.x + dy * first.dir.y) * sign <= 0) return single;
  const otherContract = await contractFor(other.token);
  if (!otherContract || otherContract === "unsupported" || !isScanLayout(otherContract.layout)
    || otherContract.layout.version !== layout.version || otherContract.layout.side !== nextSide) return single;
  const [left, right] = sign > 0 ? [first, other] : [other, first];
  const pagePointAt = (c: PageCode, g: typeof from, x: number, y: number): Point => {
    const s = pointScale(c, g), across = (x - centerX(g)) * s, down = (y - g.qr.y - g.qr.h / 2) * s;
    return { x: c.center.x + across * c.dir.x - down * c.dir.y, y: c.center.y + across * c.dir.y + down * c.dir.x };
  };
  const a = pagePointAt(left, layouts.back, from.paper.w, from.paper.h / 2);
  const b = pagePointAt(right, layouts.front, 0, from.paper.h / 2);
  const split = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  for (const [code, g, side] of [[left, layouts.back, -1], [right, layouts.front, 1]] as const) {
    const { x, y, w, h } = g.content;
    const mid = pagePointAt(code, g, x + w / 2, y + h / 2);
    if (mid.x < 0 || mid.y < 0 || mid.x > photo.width || mid.y > photo.height) return single;
    const edge = side < 0 ? x + w : x;
    const clear = [y, y + h].every((top) => {
      const p = pagePointAt(code, g, edge, top);
      return side * ((p.x - split.x) * first.dir.x + (p.y - split.y) * first.dir.y) >= SPREAD_CUT_CLEARANCE * width;
    });
    if (!clear) return { ...single, alternateToken: other.token };
  }
  return splitPhoto(jpeg, photo, first, left, right, split, outputBytes);
}

async function splitPhoto(jpeg: Buffer, photo: { width: number; height: number }, first: PageCode, left: PageCode, right: PageCode, split: Point, outputBytes: number) {
  const pages: SpreadPage[] = [];
  for (const [code, keep] of [[left, -1], [right, 1]] as const) {
    const page = await halfOf(jpeg, photo, split, first.dir, keep);
    if (!page || page.data.length > outputBytes) return { spread: null, token: first.token };
    pages.push({ bytes: page.data, token: code.token, width: page.info.width, height: page.info.height });
  }
  return { spread: pages, token: first.token };
}

/** Where a point of a page (page widths from its top-left corner) is in the photo, placed by that page's own code. */
function pagePoint(c: PageCode, p: Point): Point {
  const w = c.side / CODE_SIDE, down = { x: -c.dir.y, y: c.dir.x };
  const dx = (p.x - CODE_CENTER_X) * w, dy = (p.y - CODE_CENTER_Y) * w;
  return { x: c.center.x + dx * c.dir.x + dy * down.x, y: c.center.y + dx * c.dir.y + dy * down.y };
}

/** How many of a page's four corner marks, placed by its code, are in the photo (at most SPREAD_MARK_OVERHANG out). */
function marksInView(c: PageCode, photo: { width: number; height: number }, contract: PagePrintContract | null): number {
  const m = -SPREAD_MARK_OVERHANG * (c.side / CODE_SIDE);
  const legacyInset = 0.027;
  // Older prints without a contract used the same inset on both sides.
  const points = contract ? SCAN_MARKS.map((mark) => {
    const { x, y } = contract.marks.points[mark], width = contract.coordinates.image.width;
    return { x: x / width, y: y / width };
  }) : [legacyInset, 1 - legacyInset].flatMap((x) => [legacyInset, PAGE_HEIGHT - legacyInset].map((y) => ({ x, y })));
  return points.map((p) => pagePoint(c, p))
    .filter((q) => q.x >= m && q.y >= m && q.x <= photo.width - m && q.y <= photo.height - m).length;
}

/** Two codes are the two pages of one spread: same size and direction, one page width apart along it, at one height. */
function spreadPair(a: PageCode, b: PageCode, width: number, range: readonly [number, number] = SPREAD_DISTANCE, ratio = b.side / a.side): boolean {
  if (ratio < SPREAD_SIDE_RATIO[0] || ratio > SPREAD_SIDE_RATIO[1]) return false;
  if (a.dir.x * b.dir.x + a.dir.y * b.dir.y < SPREAD_ALIGN) return false;
  const dx = b.center.x - a.center.x, dy = b.center.y - a.center.y;
  const alongAxis = Math.abs(dx * a.dir.x + dy * a.dir.y) / width, offAxis = Math.abs(-dx * a.dir.y + dy * a.dir.x) / width;
  return alongAxis >= range[0] && alongAxis <= range[1] && offAxis <= SPREAD_OFF_AXIS;
}

/**
 * One side of the line through `split` across `dir` (keep -1: before it, 1: after it), cropped to that side's part of
 * the photo with the other side painted white, as a JPEG.
 */
async function halfOf(jpeg: Buffer, photo: { width: number; height: number }, split: Point, dir: Point, keep: -1 | 1) {
  const side = (p: Point) => Math.sign((p.x - split.x) * dir.x + (p.y - split.y) * dir.y) || keep;
  const corners = [{ x: 0, y: 0 }, { x: photo.width, y: 0 }, { x: photo.width, y: photo.height }, { x: 0, y: photo.height }];
  // The kept polygon: the photo's corners on the kept side and where the line crosses the photo's edges.
  const kept: Point[] = [], dropped: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4], sp = side(p), sq = side(q);
    if (sp === keep) kept.push(p); else dropped.push(p);
    if (sp !== sq) {
      const dp = (p.x - split.x) * dir.x + (p.y - split.y) * dir.y, dq = (q.x - split.x) * dir.x + (q.y - split.y) * dir.y;
      const t = dp / (dp - dq), cross = { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
      kept.push(cross); dropped.push(cross);
    }
  }
  if (kept.length < 3) return null;
  const left = Math.max(0, Math.floor(Math.min(...kept.map((p) => p.x)))), top = Math.max(0, Math.floor(Math.min(...kept.map((p) => p.y))));
  const width = Math.min(photo.width, Math.ceil(Math.max(...kept.map((p) => p.x)))) - left, height = Math.min(photo.height, Math.ceil(Math.max(...kept.map((p) => p.y)))) - top;
  if (width < 16 || height < 16) return null;
  const mask = dropped.length >= 3
    ? `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><polygon fill="#ffffff" points="${dropped.map((p) => `${(p.x - left).toFixed(1)},${(p.y - top).toFixed(1)}`).join(" ")}"/></svg>`
    : null;
  let image = sharp(jpeg).extract({ left, top, width, height });
  if (mask) image = sharp(await image.toBuffer()).composite([{ input: Buffer.from(mask), left: 0, top: 0 }]);
  return image.flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
}

/** Read with a hard byte bound even when Content-Length is missing or forged. Never store the camera original. */
export async function readScanBody(request: Request, limit: number): Promise<Uint8Array> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("image");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error("size"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}
