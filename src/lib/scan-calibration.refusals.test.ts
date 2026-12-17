import { describe, expect, it } from "vitest";
import { calibratePhoto, type Raster } from "@/lib/scan-calibration";
import { drawQr, photographed } from "@/lib/scan-synthetic";
import { SCAN_MARKS } from "@/lib/workbook-print-contract";
import { W, H, POINTS, available, LINK, page, fill, mark, QR_BOX, writtenPage, stored, digitsRead, wanted, printed, written, square } from "./scan-calibration.page.fixtures";

describe("refusals", () => {
  const SIZE = { width: 1500, height: 1900 };
  const covered = (m: (typeof SCAN_MARKS)[number]) => {
    const r = writtenPage();
    const p = POINTS[m];
    const x = m === "tl" || m === "bl" ? p.x - 4 : p.x - 34, y = m === "tl" || m === "tr" ? p.y - 4 : p.y - 34;
    fill(r, x, y, 38, 38, 248);
    return r;
  };

  it("places a photo with all four marks hidden using the code and print", async () => {
    // No marks pin the page. The code and matching print still place it.
    const r = covered("tl");
    for (const m of ["tr", "bl", "br"] as const) {
      const p = POINTS[m];
      fill(r, m === "bl" ? p.x - 4 : p.x - 34, m === "tr" ? p.y - 4 : p.y - 34, 38, 38, 248);
    }
    const photo = await stored(photographed(r, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo, printed, contract: available, pageLink: LINK })).toMatchObject({ status: "calibrated", calibration: { hiddenMarks: [...SCAN_MARKS] } });
  }, 20_000);

  it("refuses a blank photo", () => {
    const photo = { width: 800, height: 1000, channels: 1 as const, data: new Uint8Array(800000).fill(240) };
    expect(calibratePhoto({ photo, printed, contract: available, pageLink: LINK })).toMatchObject({ status: "refused", reason: "marks-missing", details: { markCandidates: 0, qrRead: 0 } });
  });

  /** A sheet that bows (#912): its corners stay where the marks are, its middle sits `amount` photo pixels lower. */
  const bowed = (r: Raster, amount: number): Raster => {
    const out = new Uint8Array(r.width * r.height * r.channels);
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      const from = Math.round(y - amount * Math.sin(Math.PI * x / r.width) * Math.sin(Math.PI * y / r.height));
      const sy = Math.min(r.height - 1, Math.max(0, from));
      for (let c = 0; c < r.channels; c++) out[(y * r.width + x) * r.channels + c] = r.data[(sy * r.width + x) * r.channels + c];
    }
    return { ...r, data: out };
  };

  it("takes a bowed sheet of this page, and every crop still holds its own answer (#912)", async () => {
    // Disproved if the middle of a curled page, 14 pixels from where a flat sheet would put it, reads as another page.
    const photo = await stored(bowed(photographed(written, SIZE, square(SIZE, 60), { shade: 0.3 }), 14));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(result.calibration.pageFit).toBeGreaterThanOrEqual(0.975);
    expect(digitsRead(photo, result.calibration)).toEqual(wanted);
  }, 40_000);

  it("holds a bowed photo of another page (#912)", async () => {
    // Disproved if a bend can make another page's ink follow this page.
    const other = page();
    for (const m of SCAN_MARKS) mark(other, m);
    for (let i = 0; i < 40; i++) fill(other, 200 + (i * 37) % 800, 500 + (i * 71) % 900, 60, 14);
    drawQr(other, QR_BOX, LINK);
    const photo = await stored(bowed(photographed(other, SIZE, square(SIZE, 60)), 14));
    expect(calibratePhoto({ photo, printed, contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "page-mismatch" });
  }, 20_000);

  it("keeps partial mark-fit evidence when the QR cannot place the print", async () => {
    // Four good marks put the absent print inside the photo. The moved QR cannot measure a replacement fit.
    const other = page();
    for (const m of SCAN_MARKS) mark(other, m);
    drawQr(other, { ...QR_BOX, x: 300, y: 300 }, LINK);
    const photo = await stored(photographed(other, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed, contract: available, pageLink: LINK });
    expect(result).toMatchObject({ status: "review", reason: "page-mismatch", details: { placement: 2, pageFit: { placement: 1 } } });
    if (result.status !== "review" || !result.details.pageFit) throw new Error("Expected measured mark fit");
    expect(result.details.qrPatches).toBeGreaterThan(0);
    const { examined, visible } = result.details.pageFit;
    expect(examined).toBeGreaterThan(0);
    expect(examined).toBeLessThan(visible);
  }, 20_000);

  it("holds a photo when two ways up fit alike: the marks alone cannot say which way is up", async () => {
    // A page with a point of symmetry: a half turn prints the same ink.
    const even = page();
    for (const m of SCAN_MARKS) mark(even, m);
    for (let line = 0; line < 8; line++) { fill(even, 200, 200 + line * 60, 300, 20); fill(even, W - 500, H - 220 - line * 60, 300, 20); }
    drawQr(even, QR_BOX, LINK);
    const photo = await stored(photographed(even, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo, printed: even, contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "orientation-unclear" });
  }, 20_000);
});
