import { afterAll, describe, expect, it } from "vitest";
import type { Raster } from "@/lib/scan-calibration";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { drawDigit, greyRaster, photoJpeg, photographed, rotatedCorners, uprightCorners } from "@/lib/scan-synthetic";
import { calibrate, chromium, createScanBindingContext, PAGE_SIZE, photoOf, rounded, SIZE, written } from "@/lib/scan-binding-chromium-harness";

const ctx = createScanBindingContext();
afterAll(() => ctx.close());

describe.skipIf(!chromium)("comparison across scale", () => {
  it.each([{ margin: 160 }, { margin: 220 }])("the right page calibrates when it fills less of the photo: margin $margin", async ({ margin }) => {
    const pages = await ctx.realPages("U16", ["Day 1"], 2);
    const page4 = pages.find((p) => p.number === 4)!;
    const written4: Raster = { ...page4.grey, data: page4.grey.data.slice() };
    page4.plan.crops.forEach((c) => drawDigit(written4, c.box, 3, 20));
    const photo = await greyRaster(await photoJpeg(photographed(written4, SIZE, uprightCorners(SIZE, PAGE_SIZE, margin), { shade: 0.2 })));
    expect(calibrate(photo, page4).status).toBe("calibrated");
  }, 120_000);

  it("a small QR code that the upload read is read in place too", async () => {
    const pages = (await ctx.realPages("U16", ["Day 1"], 2)).filter((p) => p.number === 3 || p.number === 4);
    expect(pages).toHaveLength(2);
    const taken: string[] = [];
    for (const p of pages) {
      const page = { ...p, grey: rounded(p, 0, 2) };
      for (const share of [0.7, 0.75, 0.8, 0.85, 0.9]) {
        const bytes = await photoJpeg(photographed(written(page, (i) => (i * 3 + 1) % 10), SIZE, uprightCorners(SIZE, PAGE_SIZE, ((1 - share) / 2) * SIZE.height), { shade: 0.2 }));
        const stored = await normalizeScanPhoto(bytes).catch(() => null);
        if (!stored) continue;
        expect(stored.token).toBe(p.token);
        expect(calibrate(await greyRaster(stored.bytes), page).status, `${p.key} at ${share}`).toBe("calibrated");
        taken.push(`${p.key} at ${share}`);
        break;
      }
    }
    expect(taken, `taken: ${taken.join(", ")}`).toHaveLength(2);
  }, 240_000);

  it("the right page's code reads in place however the printer rounded its modules, from each angle", async () => {
    const pages = [...await ctx.realPages("U4", ["Day 1"], 4), ...await ctx.realPages("U16", ["Day 1"], 4)].filter((p) => p.plan.crops.length > 0);
    const angles = {
      "straight on": uprightCorners(SIZE, PAGE_SIZE, 60),
      "rotated 7 degrees": rotatedCorners(uprightCorners(SIZE, PAGE_SIZE, 170), 7, { x: 750, y: 950 }),
      tilted: [{ x: 280, y: 110 }, { x: 1240, y: 150 }, { x: 1390, y: 1790 }, { x: 110, y: 1760 }],
      "upside down": rotatedCorners(uprightCorners(SIZE, PAGE_SIZE, 60), 180, { x: 750, y: 950 }),
    };
    const refused: string[] = [];
    for (const [n, p] of pages.entries()) for (const [m, phase] of [0.25, 0.5, 0.75].entries()) {
      const page = { ...p, grey: rounded(p, phase) };
      for (const [angle, corners] of Object.entries(angles).filter((_, k) => (n + m + k) % 2 === 0)) {
        const r = calibrate(await photoOf(written(page, (i) => (i * 3 + 1) % 10), SIZE, corners), page);
        if (r.status !== "calibrated") refused.push(`${p.key} rounded at ${phase}, ${angle}: ${r.reason}`);
      }
    }
    expect(refused).toEqual([]);
  }, 400_000);
});
