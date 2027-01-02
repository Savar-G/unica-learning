import { describe, expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { drawQr, photographed } from "@/lib/scan-synthetic";
import { LINK, stored, square } from "@/lib/scan-calibration.fixtures";
import { SIZE, ready, v3Page, printedV3, read, qr } from "@/lib/scan-calibration-layout3.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it("a control: the printed page with no answers reads no digit, and another page's code is refused", async () => {
    const photo = await stored(photographed(printedV3, SIZE, square(SIZE, 60)));
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK });
    if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
    expect(read(photo, result.calibration).filter((d) => d !== null)).toEqual([]);
    const other = v3Page(true);
    drawQr(other, qr, "https://unicalearning.com/tutor/p/test-page-token-0002");
    const wrong = await stored(photographed(other, SIZE, square(SIZE, 60)));
    expect(calibratePhoto({ photo: wrong, printed: printedV3, contract: ready, pageLink: LINK }).status).not.toBe("calibrated");
  }, 40_000);
});
