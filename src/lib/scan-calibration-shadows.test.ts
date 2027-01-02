import { beforeAll, describe, expect, it } from "vitest";
import { calibratePhoto, type Raster } from "@/lib/scan-calibration";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { drawBoxOutline, drawDigit, drawQr, drawTextContent, greyRaster, photoJpeg, photographed, shadowed } from "@/lib/scan-synthetic";
import { SCAN_MARKS, type Box } from "@/lib/workbook-print-contract";
import { W, H, LINK, page, fill, stored, square } from "@/lib/scan-calibration.fixtures";
import { available, mark, ANSWERS, wanted } from "@/lib/scan-calibration-marked.fixtures";
import { SIZE, textWritten, otherPage, calibrate, answersRead } from "@/lib/scan-calibration-sheet.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
  const SHADOWS = [
    { name: "over a third of the page, across its text", from: { x: 1500, y: 260 }, to: { x: 0, y: 1000 } },
    { name: "over the QR code and the last row of answers", from: { x: 0, y: 1330 }, to: { x: 1500, y: 1250 } },
  ];

  it.each(SHADOWS)("a page with a shadow $name calibrates, every crop holds its own answer, and the upload reads it", async ({ from, to }) => {
    for (const darkness of [0.4, 0.6]) {
      const bytes = await photoJpeg(shadowed(photographed(textWritten, SIZE, square(SIZE, 60), { shade: 0.2 }), from, to, darkness, 8));
      const upload = await normalizeScanPhoto(bytes);
      expect(LINK.endsWith(`/${upload.token}`), `darkness ${darkness}`).toBe(true);
      const photo = await greyRaster(upload.bytes);
      const result = calibrate(photo);
      if (result.status !== "calibrated") throw new Error(`darkness ${darkness}: ${JSON.stringify(result)}`);
      expect(answersRead(photo, result.calibration), `darkness ${darkness}`).toEqual(wanted);
    }
  }, 60_000);

  it.each(SHADOWS)("holds other print for review with a shadow $name", async ({ from, to }) => {
    const photo = await stored(shadowed(photographed(otherPage(), SIZE, square(SIZE, 60)), from, to, 0.5, 8));
    expect(calibrate(photo)).toMatchObject({ status: "review", reason: "page-mismatch" });
  }, 60_000);

  const QR_LEFT: Box = { x: 90, y: 1440, width: 170, height: 170 };
  const PAPER = 205, SHINE = 252, BEND = 640;
  const coilPage = (o: { shine: boolean; cover?: boolean }) => {
    const r = page();
    for (const m of SCAN_MARKS) if (m === "tl" || m === "bl") mark(r, m);
    drawTextContent(r);
    fill(r, QR_LEFT.x - 10, QR_LEFT.y - 10, QR_LEFT.width + 20, QR_LEFT.height + 20, 248);
    drawQr(r, QR_LEFT, LINK);
    for (const a of ANSWERS) drawBoxOutline(r, a.box);
    const ink = (x: number, y: number) => r.data[y * W + x] < 128;
    const out = new Uint8Array(r.data);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const at = y * W + x;
      if (r.data[at] >= 240) { out[at] = PAPER; continue; }
      if (!ink(x, y)) continue;
      const inner = ink(x - 1, y) && ink(x + 1, y) && ink(x, y - 1) && ink(x, y + 1);
      if (o.shine && x > BEND && inner) out[at] = SHINE;
    }
    const sheet: Raster = { ...r, data: out };
    if (o.cover) {
      fill(sheet, BEND, 0, W - BEND, H, PAPER);
      for (let i = 0; i < 30; i++) {
        const x = BEND + 40 + (i * 53) % 520, y = 120 + (i * 97) % 1350;
        fill(sheet, x, y, 70, 14);
        if (o.shine) fill(sheet, x + 2, y + 2, 66, 10, SHINE);
      }
      for (const a of ANSWERS) if (a.box.x + a.box.width / 2 > BEND) drawDigit(sheet, a.box, (a.digit + 5) % 10);
    }
    for (let y = 10; y < H - 10; y += 22) fill(sheet, W - 60, y, 60, 9, 20);
    for (const a of ANSWERS) if (!o.cover || a.box.x + a.box.width / 2 <= BEND) drawDigit(sheet, a.box, a.digit);
    return sheet;
  };
  let coilPrinted: Raster;
  beforeAll(() => {
    coilPrinted = page();
    for (const m of SCAN_MARKS) mark(coilPrinted, m);
    drawTextContent(coilPrinted);
    fill(coilPrinted, QR_LEFT.x - 10, QR_LEFT.y - 10, QR_LEFT.width + 20, QR_LEFT.height + 20, 248);
    drawQr(coilPrinted, QR_LEFT, LINK);
    for (const a of ANSWERS) drawBoxOutline(coilPrinted, a.box);
  });
  const calibrateCoil = (photo: Raster) => calibratePhoto({ photo, printed: coilPrinted, contract: available, pageLink: LINK, writing: ANSWERS.map((a) => a.box) });

  it("a coil-bound page with its right-hand marks under the coil and its toner shining is placed by its code, every crop its own answer", async () => {
    const photo = await stored(photographed(coilPage({ shine: true }), SIZE, square(SIZE, 60)));
    const result = calibrateCoil(photo);
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration).toMatchObject({ placedBy: "qr", missingMarks: [], hiddenMarks: ["tr", "br"] });
    expect(answersRead(photo, result.calibration)).toEqual(wanted);
  }, 60_000);

  it.each([false, true])("holds a coil-bound page when the other sheet prevents a print fit (toner shining: %s)", async (shine) => {
    const photo = await stored(photographed(coilPage({ shine, cover: true }), SIZE, square(SIZE, 60)));
    expect(calibrateCoil(photo).status).toBe("review");
  }, 60_000);
});
