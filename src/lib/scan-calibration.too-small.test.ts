import { describe, expect, it } from "vitest";
import { calibratePhoto } from "@/lib/scan-calibration";
import { photographed } from "@/lib/scan-synthetic";
import { LINK, stored, square } from "./scan-calibration.page.fixtures";
import { SIZE, ready, boxes, printedV3, writtenV3 } from "./scan-calibration.markless.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it("refuses for a retake, never marks, when the page is too small to read its code or confirm its anchors", async () => {
    // Disproved if a page 500 px wide is calibrated: its code is not read and no placement can be confirmed.
    const photo = await stored(photographed(writtenV3, SIZE, square(SIZE, 500, { x: 620, y: 880 }), { shade: 0.3 }));
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
  }, 40_000);
});
