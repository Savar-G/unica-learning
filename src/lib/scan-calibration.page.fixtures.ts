import { beforeAll } from "vitest";
import { cropBox, type Calibration, type Raster } from "@/lib/scan-calibration";
import { blankPage, cropCut, drawBoxOutline, drawDigit, drawMark, drawPrintedContent, drawQr, fillBox, greyRaster, photoJpeg, readDigit, rotatedCorners, uprightCorners } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type Box, type PagePrintContract, type PhotoContract, type Point } from "@/lib/workbook-print-contract";

// Scan calibration through its public functions, on synthetic pages. Each answer is a seven-segment digit "written" in
// its box (scan-synthetic.ts), and each crop must read back as its own digit. Adjacent boxes hold other digits, so a map that is off reads
// the neighbour's digit or nothing. Synthetic ink proves the geometry; it says nothing about reading real handwriting.

export const W = 1275, H = 1650;
export const REVISION = "a".repeat(28);
export const POINTS: Record<(typeof SCAN_MARKS)[number], Point> = {
  tl: { x: 34.375, y: 34.375 }, tr: { x: 1240.625, y: 34.375 }, br: { x: 1240.625, y: 1615.625 }, bl: { x: 34.375, y: 1615.625 },
};
export const contract: PagePrintContract = {
  version: 1, workbookId: "w", page: 3, label: "D1-P1", day: 1, pageOfDay: 1,
  coordinates: { units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait", image: { width: W, height: H }, cssPage: { width: 816, height: 1056 }, scale: { x: W / 816, y: H / 1056 } },
  marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: POINTS },
  fingerprints: { content: "c", image: "f".repeat(64) },
};
export const available: PhotoContract = { status: "available", revision: REVISION, contract };

export const LINK = "https://unicalearning.com/tutor/p/test-page-token-0001";
export const page = () => blankPage(W, H);
export const fill = fillBox;
export const mark = (r: Raster, m: (typeof SCAN_MARKS)[number]) => drawMark(r, m, POINTS[m]);

/** Where these pages print their QR code. */
export const QR_BOX: Box = { x: 1020, y: 1440, width: 170, height: 170 };

export const ANSWERS: { box: Box; digit: number }[] = Array.from({ length: 12 }, (_, i) => ({
  // Twelve boxes in tight rows: a neighbour is 14 pixels away.
  box: { x: 120 + (i % 4) * 268, y: 760 + Math.floor(i / 4) * 214, width: 254, height: 200 }, digit: (i * 7 + 3) % 10,
}));

export function printedPage(): Raster {
  const r = page();
  for (const m of SCAN_MARKS) mark(r, m);
  drawPrintedContent(r);
  drawQr(r, QR_BOX, LINK);
  for (const a of ANSWERS) drawBoxOutline(r, a.box);
  return r;
}

export function writtenPage(): Raster {
  const r = printedPage();
  for (const a of ANSWERS) drawDigit(r, a.box, a.digit);
  return r;
}

export const stored = async (r: Raster) => greyRaster(await photoJpeg(r));

export function digitsRead(photo: Raster, c: Calibration): (number | null)[] {
  return ANSWERS.map(({ box }) => readDigit(cropBox(photo, c, contract, box), cropCut(box), box));
}

export const wanted = ANSWERS.map((a) => a.digit);

export let printed: Raster, written: Raster;
beforeAll(() => { printed = printedPage(); written = writtenPage(); });

export const square = (size: { width: number; height: number }, margin: number, centre?: Point) => uprightCorners(size, { width: W, height: H }, margin, centre);
export const rotated = rotatedCorners;
