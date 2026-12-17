import { beforeAll } from "vitest";
import { cropBox, type Calibration, type Raster } from "@/lib/scan-calibration";
import { cropCut, drawBoxOutline, drawDigit, drawPrintedContent, drawQr, readDigit, shadowed } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type PagePrintContract, type PhotoContract } from "@/lib/workbook-print-contract";
import { scanLayoutPixels } from "@/lib/workbook-print-layout";
import { SCAN_LAYOUTS, TIME_FIELD } from "@/lib/workbook-v2/contract";
import { W, H, REVISION, contract, LINK, page, fill, square } from "./scan-calibration.page.fixtures";

// The engine prints layout 3 from s29: no corner marks, only the QR code and the printed ink place the page. The contract's
// points are the corners of the layout's content box. The bar is the one of the marked pages above: every crop reads its
// own digit, and each stored point lands within 6 pixels of where the photo put it.
export const SIZE = { width: 1500, height: 1900 };
export const layout = { version: 3, side: "front" } as const;
export const { qr, marks } = scanLayoutPixels(layout, { width: W, height: H });
export const { content: c, paper } = SCAN_LAYOUTS[3].front;
export const px = (n: number) => n * W / paper.w;
export const box = { x: px(c.x), y: px(c.y), width: px(c.w), height: px(c.h) };
export const corners = { tl: { x: box.x, y: box.y }, tr: { x: box.x + box.width, y: box.y }, br: { x: box.x + box.width, y: box.y + box.height }, bl: { x: box.x, y: box.y + box.height } };
export const v3: PagePrintContract = {
  ...contract, layout, captures: [],
  coordinates: { ...contract.coordinates, cssPage: { width: paper.w, height: paper.h }, scale: { x: W / paper.w, y: H / paper.h }, content: box },
  marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: corners },
};
export const ready: PhotoContract = { status: "available", revision: REVISION, contract: v3 };
// Four columns of three answers inside the content edges, 14 pixels apart, as tight as the marked page's.
export const boxes = Array.from({ length: 12 }, (_, i) => ({
  box: { x: box.x + 20 + (i % 4) * 238, y: 760 + Math.floor(i / 4) * 214, width: 224, height: 200 }, digit: (i * 7 + 3) % 10,
}));
/**
 * The parts of an approved front page where layout 3 prints them: the unit code and the title on the heading line, the
 * Time field with its grey rule at the top right, lines of words, "Page 3" at the bottom left, the code and the boxes.
 */
export const v3Page = (written: boolean, regions = boxes) => {
  const r = page();
  let s = 11;
  const next = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const at = (x: number, y: number, w: number, h: number) => ({ x: px(x), y: px(y), width: px(w), height: px(h) });
  const [left, right] = [box.x + 10, box.x + box.width - 10];
  // "3-20" in a heavy face, then the title in words of uneven length, on one baseline.
  [3, -1, 2, 0].forEach((digit, i) => {
    const cell = at(112 + i * 9.25, 38, 8.5, 12);
    if (digit < 0) fill(r, cell.x + 2, cell.y + cell.height / 2 - 2, cell.width - 4, 4);
    else drawDigit(r, cell, digit, 15);
  });
  for (let x = px(156.25); x < px(360);) { const word = 24 + next() * 60; fill(r, x, px(40), Math.min(word, px(360) - x), px(11)); x += word + 12; }
  const { texts, rule } = TIME_FIELD;
  for (const t of texts) { const b = at(t.rect.x, t.rect.y + 2, t.rect.w, t.rect.h - 4); fill(r, b.x + 1, b.y, Math.max(3, b.width - 2), b.height, 40); }
  const line = at(rule.x, rule.y, rule.w, rule.h);
  fill(r, line.x, line.y, line.width, line.height, 82);
  for (let line = 0; line < 12; line++) {
    for (let x = left + next() * 30; x < right - 40;) {
      const word = 30 + next() * 90;
      fill(r, x, 150 + line * 46 + next() * 2, Math.min(word, right - x), 10 + next() * 6);
      x += word + 18 + next() * 20;
    }
  }
  // "Page 3" at the inner bottom.
  [16, 12, 12, 12, 0, 12].forEach((w, i) => { if (w) fill(r, px(112) + i * 15, px(731), w, px(8), 60); });
  drawQr(r, qr, LINK);
  for (const a of regions) {
    drawBoxOutline(r, a.box);
    if (written) drawDigit(r, a.box, a.digit);
  }
  return r;
};
export let printedV3: Raster, writtenV3: Raster;
beforeAll(() => { printedV3 = v3Page(false); writtenV3 = v3Page(true); });
export const read = (photo: Raster, cal: Calibration) => boxes.map(({ box: b }) => readDigit(cropBox(photo, cal, v3, b), cropCut(b), b));
export const want = boxes.map((a) => a.digit);
export const phoneSize = { width: 2100, height: 2800 };
export const phoneCorners = [{ x: 483, y: 838 }, { x: 1617, y: 838 }, { x: 2026, y: 2368 }, { x: 74, y: 2368 }];
export const showThrough = (front: Raster): Raster => {
  const back = page();
  drawPrintedContent(back);
  const data = front.data.map((light, i) => {
    const x = i % W, y = Math.floor(i / W);
    return Math.min(light, 238 + back.data[y * W + (W - 1 - x)] * 0.065);
  });
  return { ...front, data };
};
export const handShadow = (photo: Raster) => shadowed(photo, { x: 450, y: 2500 }, { x: 950, y: 1100 }, 0.28, 44);
export const photoPane = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
export const frontOn = square(phoneSize, 270);
