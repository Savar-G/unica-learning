import { describe, expect, it } from "vitest";
import { calibratePhoto, perspectiveTransform } from "@/lib/scan-calibration";
import { retakeGuidance } from "@/lib/scan-refusal-copy";
import { diagnoseRetake } from "@/lib/scan-retake-diagnosis";
import { photographed, shadowed } from "@/lib/scan-synthetic";
import { W, H, LINK, stored } from "./scan-calibration.page.fixtures";
import { SIZE, ready, boxes, printedV3, writtenV3, photoPane } from "./scan-calibration.markless.fixtures";
import { steepCorners, checkRefusals } from "./scan-calibration.diagnosis.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  checkRefusals(["angle", "clipped", "shadow"]);

  it("keeps the generic retake when a steep synthetic photo also has a strong shadow", async () => {
    const pageSize = { width: W, height: H };
    const pixels = photographed(writtenV3, SIZE, steepCorners, { background: 45 });
    const photo = await stored(shadowed(pixels, { x: 620, y: 1030 }, { x: 650, y: 1730 }, 0.75, 24));
    const map = perspectiveTransform(photoPane, steepCorners)!;
    // The known map establishes both physical signals, independent of the refusal's approximate placement.
    expect(diagnoseRetake({ ...photo, grey: photo.data }, pageSize, { map, corners: steepCorners })).toBe("unknown");
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
    if (result.status !== "refused") throw new Error("Expected a refused photo");
    expect(retakeGuidance(result.details.retakeCause)).toBeUndefined();
  }, 40_000);
});
