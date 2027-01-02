import { calibratePhoto, cropBox, type Calibration, type Raster } from "@/lib/scan-calibration";
import { cropCut, drawBoxOutline, drawDigit, drawQr, drawTextContent, readDigit } from "@/lib/scan-synthetic";
import { SCAN_MARKS } from "@/lib/workbook-print-contract";
import { contract, LINK, page, fill } from "@/lib/scan-calibration.fixtures";
import { available, mark, QR_BOX, ANSWERS } from "@/lib/scan-calibration-marked.fixtures";

export const SIZE = { width: 1500, height: 1900 };
export const textPage = (answers: boolean) => {
  const r = page();
  for (const m of SCAN_MARKS) mark(r, m);
  drawTextContent(r);
  drawQr(r, QR_BOX, LINK);
  for (const a of ANSWERS) { drawBoxOutline(r, a.box); if (answers) drawDigit(r, a.box, a.digit); }
  return r;
};

export const textPrinted = textPage(false);
export const textWritten = textPage(true);

export const otherPage = () => {
  const other = page();
  for (const m of SCAN_MARKS) mark(other, m);
  for (let i = 0; i < 40; i++) fill(other, 200 + (i * 37) % 800, 500 + (i * 71) % 900, 60, 14);
  drawQr(other, QR_BOX, LINK);
  return other;
};
export const calibrate = (photo: Raster) => calibratePhoto({ photo, printed: textPrinted, contract: available, pageLink: LINK });
export const calibrateWithAnswers = (photo: Raster) => calibratePhoto({ photo, printed: textPrinted, contract: available, pageLink: LINK, writing: ANSWERS.map((a) => a.box) });
export const brightened = (r: Raster): Raster => {
  const sorted = [...r.data].sort((p, q) => p - q), paper = sorted[Math.floor(sorted.length * 0.9)] || 1;
  return { ...r, data: r.data.map((v) => Math.min(255, Math.round((v * 248) / paper))) };
};
export const answersRead = (photo: Raster, c: Calibration) => ANSWERS.map(({ box }) => readDigit(brightened(cropBox(photo, c, contract, box)), cropCut(box), box));
