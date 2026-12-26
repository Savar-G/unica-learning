import type { Raster } from "@/lib/scan-calibration";
import { blankPage, fillBox, greyRaster, photoJpeg, rotatedCorners, uprightCorners } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type PagePrintContract, type Point } from "@/lib/workbook-print-contract";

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
export const LINK = "https://unicalearning.com/tutor/p/test-page-token-0001";
export const page = () => blankPage(W, H);
export const fill = fillBox;
export const stored = async (r: Raster) => greyRaster(await photoJpeg(r));
export const square = (size: { width: number; height: number }, margin: number, centre?: Point) => uprightCorners(size, { width: W, height: H }, margin, centre);
export const rotated = rotatedCorners;
