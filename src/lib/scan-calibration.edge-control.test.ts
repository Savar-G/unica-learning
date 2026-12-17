import { describe, expect, it } from "vitest";
import { writtenV3 } from "./scan-calibration.markless.fixtures";
import { at40, seedOf } from "./scan-calibration.paper.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  describe("the paper-edge placement still refuses evidence that does not hold", () => {
    it("a control: the untouched sheet at 40 degrees is placed by its paper edges", async () => {
      const result = await at40(writtenV3);
      if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
      expect(seedOf(result)).toBe("paper-edges");
    }, 40_000);
  });
});
