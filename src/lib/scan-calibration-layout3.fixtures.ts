import { calibratePhoto, cropBox, type Calibration, type Raster } from "@/lib/scan-calibration";
import { cropCut, drawBoxOutline, drawDigit, drawQr, greyRaster, photographed, rasterSharp, readDigit, shadowed } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type PagePrintContract, type PhotoContract } from "@/lib/workbook-print-contract";
import { scanLayoutPixels } from "@/lib/workbook-print-layout";
import { SCAN_LAYOUTS, TIME_FIELD } from "@/lib/workbook-v2/contract";
import { W, H, REVISION, contract, LINK, page, fill, stored, square } from "@/lib/scan-calibration.fixtures";

export const SIZE = { width: 1500, height: 1900 };
export const layout = { version: 3, side: "front" } as const;
export const { qr, marks } = scanLayoutPixels(layout, { width: W, height: H });
const { content: c, paper } = SCAN_LAYOUTS[3].front;
export const px = (n: number) => n * W / paper.w;
export const box = { x: px(c.x), y: px(c.y), width: px(c.w), height: px(c.h) };
const corners = { tl: { x: box.x, y: box.y }, tr: { x: box.x + box.width, y: box.y }, br: { x: box.x + box.width, y: box.y + box.height }, bl: { x: box.x, y: box.y + box.height } };
export const v3: PagePrintContract = {
  ...contract, layout, captures: [],
  coordinates: { ...contract.coordinates, cssPage: { width: paper.w, height: paper.h }, scale: { x: W / paper.w, y: H / paper.h }, content: box },
  marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: corners },
};
export const ready: PhotoContract = { status: "available", revision: REVISION, contract: v3 };
export const boxes = Array.from({ length: 12 }, (_, i) => ({
  box: { x: box.x + 20 + (i % 4) * 238, y: 760 + Math.floor(i / 4) * 214, width: 224, height: 200 }, digit: (i * 7 + 3) % 10,
}));
export const v3Page = (written: boolean, regions = boxes) => {
  const r = page();
  let s = 11;
  const next = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const at = (x: number, y: number, w: number, h: number) => ({ x: px(x), y: px(y), width: px(w), height: px(h) });
  const [left, right] = [box.x + 10, box.x + box.width - 10];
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
  [16, 12, 12, 12, 0, 12].forEach((w, i) => { if (w) fill(r, px(112) + i * 15, px(731), w, px(8), 60); });
  drawQr(r, qr, LINK);
  for (const a of regions) {
    drawBoxOutline(r, a.box);
    if (written) drawDigit(r, a.box, a.digit);
  }
  return r;
};
export const phoneSize = { width: 2100, height: 2800 };
export const phoneCorners = [{ x: 483, y: 838 }, { x: 1617, y: 838 }, { x: 2026, y: 2368 }, { x: 74, y: 2368 }];
export const photoPane = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
export const frontOn = square(phoneSize, 270);
export const steepCorners = [{ x: 420, y: 1040 }, { x: 1080, y: 1040 }, { x: 1465, y: 1710 }, { x: 35, y: 1710 }];

export const printedV3 = v3Page(false);
export const writtenV3 = v3Page(true);
export const read = (photo: Raster, cal: Calibration) => boxes.map(({ box: b }) => readDigit(cropBox(photo, cal, v3, b), cropCut(b), b));

const writing = boxes.map((a) => a.box);
export const at40 = async (sheet: Raster) => calibratePhoto({
  photo: await stored(photographed(sheet, phoneSize, phoneCorners, { shade: 0.3 })), printed: printedV3, contract: ready, pageLink: LINK, writing,
});
export const copy = (r: Raster): Raster => ({ ...r, data: r.data.slice() });
export const seedOf = (result: ReturnType<typeof calibratePhoto>) => ("details" in result ? result.details.qrSeed : undefined);

export const diagnosisCases = {
  shadow: async () => stored(shadowed(photographed(writtenV3, SIZE, square(SIZE, 95), { background: 45 }),
    { x: 820, y: 1700 }, { x: 910, y: 130 }, 0.75, 24)),
  angle: async () => stored(photographed(writtenV3, SIZE, steepCorners)),
  clipped: async () => stored(photographed(writtenV3, SIZE,
    [{ x: 290, y: -170 }, { x: 1480, y: 75 }, { x: 1235, y: 1690 }, { x: 45, y: 1445 }])),
  dark: async () => {
    const photo = photographed(writtenV3, SIZE, square(SIZE, 95), { background: 48 });
    return stored({ ...photo, data: photo.data.map((v) => 18 + v * 0.018) });
  },
  blur: async () => greyRaster(await rasterSharp(photographed(writtenV3, phoneSize, frontOn)).blur(3.5).jpeg().toBuffer()),
};

export async function calibrateDiagnosis(cause: keyof typeof diagnosisCases) {
  return calibratePhoto({ photo: await diagnosisCases[cause](), printed: printedV3, contract: ready, pageLink: LINK, writing });
}
