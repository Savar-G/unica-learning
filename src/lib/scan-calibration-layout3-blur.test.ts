import { describe, expect, it } from "vitest";
import { calibrateDiagnosis } from "@/lib/scan-calibration-layout3.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it("diagnoses a refused synthetic blur photo", async () => {
    const cause = "blur";
    const result = await calibrateDiagnosis(cause);
    expect(result).toMatchObject({ status: "refused", reason: "retake", details: { retakeCause: cause } });
  }, 40_000);
});
