import { describe, expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { LINK } from "@/lib/scan-calibration.fixtures";
import { available } from "@/lib/scan-calibration-marked.fixtures";
import { SMALL_QR, smallQrPage, softPhoto, smallPrinted } from "@/lib/scan-calibration-small-qr.fixtures";

describe("a small QR code that the upload reads zoomed (#912)", () => {
  it("still refuses the same small code with another page's link", async () => {
    const other = "https://unicalearning.com/tutor/p/test-page-token-0002";
    const { photo } = await softPhoto(smallQrPage(SMALL_QR, other), 1, 60);
    expect(calibratePhoto({ photo, printed: smallPrinted(), contract: available, pageLink: LINK })).toMatchObject({ status: "refused", reason: "qr-mismatch", details: { qrRead: 1, placement: 1, qrCorners: expect.any(Array) } });
  }, 40_000);
});
