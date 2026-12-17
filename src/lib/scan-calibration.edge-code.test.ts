import { describe, expect, it } from "vitest";
import { drawQr } from "@/lib/scan-synthetic";
import { qr, writtenV3 } from "./scan-calibration.markless.fixtures";
import { at40, copy, seedOf } from "./scan-calibration.paper.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  describe("the paper-edge placement still refuses evidence that does not hold", () => {
    it("a control: the untouched sheet at 40 degrees is placed by its paper edges", async () => {
      const result = await at40(writtenV3);
      if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
      expect(seedOf(result)).toBe("paper-edges");
    }, 40_000);

    it("refuses another page's code on the same sheet", async () => {
      // Disproved if the paper edges place a sheet whose code links to another page, though its print matches this one.
      const sheet = copy(writtenV3);
      drawQr(sheet, qr, "https://unicalearning.com/tutor/p/test-page-token-0002");
      const result = await at40(sheet);
      expect(result.status).not.toBe("calibrated");
      expect(seedOf(result)).toBeUndefined();
    }, 40_000);
  });
});
