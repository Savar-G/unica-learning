import { beforeAll, expect } from "vitest";
import { applyTransform, calibratePhoto, cropBox, perspectiveTransform, type Calibration, type Raster } from "@/lib/scan-calibration";
import { cropCut, cutOut, drawBoxOutline, drawDigit, drawQr, drawTextContent, photographed, readDigit } from "@/lib/scan-synthetic";
import { SCAN_MARKS } from "@/lib/workbook-print-contract";
import { W, H, POINTS, contract, available, LINK, page, fill, mark, QR_BOX, ANSWERS, stored, square, rotated } from "./scan-calibration.page.fixtures";

export const SIZE = { width: 1500, height: 1900 };
/** This page as real text sets it (drawTextContent): uneven words, so no part repeats another a line or a word away. */
export const textPage = (answers: boolean) => {
  const r = page();
  for (const m of SCAN_MARKS) mark(r, m);
  drawTextContent(r);
  drawQr(r, QR_BOX, LINK);
  for (const a of ANSWERS) { drawBoxOutline(r, a.box); if (answers) drawDigit(r, a.box, a.digit); }
  return r;
};
export let textPrinted: Raster, textWritten: Raster;
beforeAll(() => { textPrinted = textPage(false); textWritten = textPage(true); });
/** Another page with this page's marks and QR code: bars where this page prints text and answer boxes. */
export const otherPage = () => {
  const other = page();
  for (const m of SCAN_MARKS) mark(other, m);
  for (let i = 0; i < 40; i++) fill(other, 200 + (i * 37) % 800, 500 + (i * 71) % 900, 60, 14);
  drawQr(other, QR_BOX, LINK);
  return other;
};
export const calibrate = (photo: Raster) => calibratePhoto({ photo, printed: textPrinted, contract: available, pageLink: LINK });
/** As the crop job calls it: with the page's answer boxes, so a hidden corner's answers are checked (#966 review). */
export const calibrateWithAnswers = (photo: Raster) => calibratePhoto({ photo, printed: textPrinted, contract: available, pageLink: LINK, writing: ANSWERS.map((a) => a.box) });
/** A crop's grey brought back to paper white: a shadow darkens paper past readDigit's fixed threshold. */
export const brightened = (r: Raster): Raster => {
  const sorted = [...r.data].sort((p, q) => p - q), paper = sorted[Math.floor(sorted.length * 0.9)] || 1;
  return { ...r, data: r.data.map((v) => Math.min(255, Math.round((v * 248) / paper))) };
};
export const answersRead = (photo: Raster, c: Calibration) => ANSWERS.map(({ box }) => readDigit(brightened(cropBox(photo, c, contract, box)), cropCut(box), box));

/** A photo of this sheet turned 4 degrees, with the photo's top edge just below the top-left mark: that mark is cut off. */
export const cornerCut = async (sheet: Raster) => {
  const big = { width: 1500, height: 2000 };
  const corners = rotated(square(big, 160), 4, { x: 750, y: 1000 });
  const t = perspectiveTransform([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], corners)!;
  const tl = applyTransform(t, POINTS.tl), tr = applyTransform(t, POINTS.tr);
  const top = Math.round(tl.y + 12);
  // (The top-right mark stays well inside the photo: only one corner is cut.)
  expect(tr.y - top).toBeGreaterThan(60);
  return stored(cutOut(photographed(sheet, big, corners, { shade: 0.2 }), { x: 0, y: top, width: big.width, height: big.height - top }));
};

/** This written page with its bottom-left mark gone from view, as a hand or a sheet over it leaves it. */
export const blHidden = () => {
  const sheet = { ...textWritten, data: new Uint8Array(textWritten.data) };
  fill(sheet, POINTS.bl.x - 4, POINTS.bl.y - 34, 38, 38, 248);
  return sheet;
};
/** The answer box nearest the bottom-left mark. */
export const nearBl = ANSWERS[8];
