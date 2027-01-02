import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { LINK } from "@/lib/scan-calibration.fixtures";
import { available } from "@/lib/scan-calibration-marked.fixtures";
import { SMALL_QR, smallQrPage, softPhoto, smallPrinted } from "@/lib/scan-calibration-small-qr.fixtures";

describe("a small QR code that the upload reads zoomed (#912)", () => {
  it.each([{ blur: 1, margin: 60 }, { blur: 0.6, margin: 250 }])("a code the upload read only zoomed is read in place too: blur $blur, margin $margin", async ({ blur, margin }) => {
    const { token, photo } = await softPhoto(smallPrinted(), blur, margin);
    expect(LINK.endsWith(`/${token}`)).toBe(true);
    const rgba = new Uint8ClampedArray(photo.width * photo.height * 4);
    for (let i = 0; i < photo.data.length; i++) { rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = photo.data[i]; rgba[4 * i + 3] = 255; }
    expect(jsQR(rgba, photo.width, photo.height, { inversionAttempts: "attemptBoth" })).toBeNull();
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK }).status).toBe("calibrated");
  }, 40_000);

  it("holds this page for review when its code moved", async () => {
    const { photo } = await softPhoto(smallQrPage({ ...SMALL_QR, x: SMALL_QR.x + SMALL_QR.width }, LINK), 1, 60);
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "qr-mismatch", details: { qrRead: 2, placement: 1, qrCorners: expect.any(Array) } });
  }, 40_000);
});
