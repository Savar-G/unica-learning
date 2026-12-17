import { describe, expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { available, LINK } from "./scan-calibration.page.fixtures";
import { SMALL_QR, smallQrPage, softPhoto, smallPrinted } from "./scan-calibration.small.fixtures";

describe("a small QR code that the upload reads zoomed (#912)", () => {
  it("still refuses the same small code with another page's link", async () => {
    // Disproved if the enlarged read decides by finding any code, not this page's.
    const other = "https://unicalearning.com/tutor/p/test-page-token-0002";
    const { photo } = await softPhoto(smallQrPage(SMALL_QR, other), 1, 60);
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK })).toMatchObject({ status: "refused", reason: "qr-mismatch", details: { qrRead: 1, placement: 1, qrCorners: expect.any(Array) } });
  }, 40_000);

  it("holds this page for review when its code moved", async () => {
    // Disproved if the enlarged read takes a code from anywhere near the place: moved by its own size, it is elsewhere.
    const { photo } = await softPhoto(smallQrPage({ ...SMALL_QR, x: SMALL_QR.x + SMALL_QR.width }, LINK), 1, 60);
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK })).toMatchObject({ status: "review", reason: "qr-mismatch", details: { qrRead: 2, placement: 1, qrCorners: expect.any(Array) } });
  }, 40_000);
});
