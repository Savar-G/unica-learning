import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { available, LINK } from "./scan-calibration.page.fixtures";
import { softPhoto, smallPrinted } from "./scan-calibration.small.fixtures";

describe("a small QR code that the upload reads zoomed (#912)", () => {
  it.each([{ blur: 1, margin: 60 }, { blur: 0.6, margin: 250 }])("a code the upload read only zoomed is read in place too: blur $blur, margin $margin", async ({ blur, margin }) => {
    // Disproved if the upload takes a photo for its code and calibration then refuses it for that code. The whole photo's
    // read finds no code in these photos, so the upload takes them by its zoomed read, and the code reads in place only
    // from the photo's own pixels enlarged the same way.
    const { token, photo } = await softPhoto(smallPrinted(), blur, margin);
    expect(LINK.endsWith(`/${token}`)).toBe(true);
    const rgba = new Uint8ClampedArray(photo.width * photo.height * 4);
    for (let i = 0; i < photo.data.length; i++) { rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = photo.data[i]; rgba[4 * i + 3] = 255; }
    expect(jsQR(rgba, photo.width, photo.height, { inversionAttempts: "attemptBoth" })).toBeNull();
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK }).status).toBe("calibrated");
  }, 40_000);
});
