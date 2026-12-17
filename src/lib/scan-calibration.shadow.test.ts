import { describe, expect, it } from "vitest";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { greyRaster, photoJpeg, photographed, shadowed } from "@/lib/scan-synthetic";
import { LINK, stored, wanted, square } from "./scan-calibration.page.fixtures";
import { SIZE, textWritten, otherPage, calibrate, answersRead } from "./scan-calibration.held.fixtures";

describe("a sheet held up, cut by the photo's edge, or in shadow (#912)", () => {
  /** A third of the page across its text under a shadow, or the bottom with the QR code, with a firm edge. */
  const SHADOWS = [
    { name: "over a third of the page, across its text", from: { x: 1500, y: 260 }, to: { x: 0, y: 1000 } },
    { name: "over the QR code and the last row of answers", from: { x: 0, y: 1330 }, to: { x: 1500, y: 1250 } },
  ];

  it.each(SHADOWS)("a page with a shadow $name calibrates, every crop holds its own answer, and the upload reads it", async ({ from, to }) => {
    // 40% and 60% darker. Disproved if the right page is refused, read wrong, or not taken at upload.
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
});
