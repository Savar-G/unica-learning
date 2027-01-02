import { describe, expect, it } from "vitest";
import { calibratePhoto, perspectiveTransform } from "@/lib/scan-calibration";
import { retakeGuidance } from "@/lib/scan-refusal-copy";
import { diagnoseRetake } from "@/lib/scan-retake-diagnosis";
import { photographed, shadowed } from "@/lib/scan-synthetic";
import { W, H, LINK, stored } from "@/lib/scan-calibration.fixtures";
import { SIZE, ready, boxes, photoPane, steepCorners, printedV3, writtenV3, calibrateDiagnosis } from "@/lib/scan-calibration-layout3.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it.each(["shadow", "angle", "clipped"] as const)("diagnoses a refused synthetic %s photo", async (cause) => {
    const result = await calibrateDiagnosis(cause);
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: cause } });
  }, 40_000);

  it("keeps the generic retake when a steep synthetic photo also has a strong shadow", async () => {
    const pageSize = { width: W, height: H };
    const pixels = photographed(writtenV3, SIZE, steepCorners, { background: 45 });
    const photo = await stored(shadowed(pixels, { x: 620, y: 1030 }, { x: 650, y: 1730 }, 0.75, 24));
    const map = perspectiveTransform(photoPane, steepCorners)!;
    expect(diagnoseRetake({ ...photo, grey: photo.data }, pageSize, { map, corners: steepCorners })).toBe("unknown");
    const result = calibratePhoto({ photo, printed: printedV3, contract: ready, pageLink: LINK, writing: boxes.map((a) => a.box) });
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: "unknown" } });
    if (result.status !== "refused") throw new Error("Expected a refused photo");
    expect(retakeGuidance(result.details.retakeCause)).toBeUndefined();
  }, 40_000);
});
