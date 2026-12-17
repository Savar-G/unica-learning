import { describe, expect, it } from "vitest";
import { TIME_FIELD } from "@/lib/workbook-v2/contract";
import { W, fill } from "./scan-calibration.page.fixtures";
import { px, writtenV3 } from "./scan-calibration.markless.fixtures";
import { at40, copy, seedOf } from "./scan-calibration.paper.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  describe("the paper-edge placement still refuses evidence that does not hold", () => {
    it("a control: the untouched sheet at 40 degrees is placed by its paper edges", async () => {
      const result = await at40(writtenV3);
      if (result.status !== "calibrated") throw new Error(`refused: ${JSON.stringify(result)}`);
      expect(seedOf(result)).toBe("paper-edges");
    }, 40_000);

    it("refuses when the far top-right anchor is covered", async () => {
      // Disproved if the paper edges place a page whose top-right anchor (the Time field) the photo does not show.
      const sheet = copy(writtenV3);
      const { rule, texts } = TIME_FIELD;
      const left = px(Math.min(rule.x, ...texts.map((t) => t.rect.x))) - 12;
      fill(sheet, left, 0, W - left, px(rule.y + rule.h) + 16, 248);
      const result = await at40(sheet);
      expect(result.status).not.toBe("calibrated");
      expect(seedOf(result)).toBeUndefined();
    }, 40_000);

  });
});
