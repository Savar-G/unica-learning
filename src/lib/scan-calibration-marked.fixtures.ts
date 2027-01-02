import { type Raster } from "@/lib/scan-calibration";
import { drawMark } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type Box, type PhotoContract } from "@/lib/workbook-print-contract";
import { REVISION, POINTS, contract } from "@/lib/scan-calibration.fixtures";

export const available: PhotoContract = { status: "available", revision: REVISION, contract };

export const mark = (r: Raster, m: (typeof SCAN_MARKS)[number]) => drawMark(r, m, POINTS[m]);

export const QR_BOX: Box = { x: 1020, y: 1440, width: 170, height: 170 };

export const ANSWERS: { box: Box; digit: number }[] = Array.from({ length: 12 }, (_, i) => ({
  box: { x: 120 + (i % 4) * 268, y: 760 + Math.floor(i / 4) * 214, width: 254, height: 200 }, digit: (i * 7 + 3) % 10,
}));

export const wanted = ANSWERS.map((a) => a.digit);
