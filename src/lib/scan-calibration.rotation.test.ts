import { describe, expect, it } from "vitest";
import { square, rotated } from "./scan-calibration.page.fixtures";
import { SIZE, layout, marks, v3 } from "./scan-calibration.markless.fixtures";
import { checkViews } from "./scan-calibration.views.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  it("has no marks to find, and its code stands where the layout prints it", () => {
    expect(marks).toEqual([]);
    expect(v3.layout).toEqual(layout);
  });

  checkViews([
    { name: "straight on", size: SIZE, corners: square(SIZE, 60), turns: 0 },
    { name: "a page 600 px wide, off centre", size: SIZE, corners: square(SIZE, 450, { x: 620, y: 880 }), turns: 0 },
    { name: "twice the pixels", size: { width: 2800, height: 2800 }, corners: square({ width: 2800, height: 2800 }, 80), turns: 0 },
    { name: "rotated 8 degrees", size: SIZE, corners: rotated(square(SIZE, 170), 8, { x: 750, y: 950 }), turns: 0 },
    { name: "rotated -20 degrees", size: SIZE, corners: rotated(square(SIZE, 300), -20, { x: 750, y: 950 }), turns: 0 },
    { name: "tilted away at the top", size: SIZE, corners: [{ x: 300, y: 120 }, { x: 1200, y: 120 }, { x: 1400, y: 1780 }, { x: 100, y: 1780 }], turns: 0 },
    { name: "tilted to the side", size: SIZE, corners: [{ x: 120, y: 90 }, { x: 1300, y: 260 }, { x: 1300, y: 1640 }, { x: 120, y: 1810 }], turns: 0 },
    { name: "rotated and tilted", size: SIZE, corners: [{ x: 300, y: 80 }, { x: 1380, y: 240 }, { x: 1180, y: 1800 }, { x: 60, y: 1560 }], turns: 0 },
    { name: "upside down", size: SIZE, corners: rotated(square(SIZE, 60), 180, { x: 750, y: 950 }), turns: 2 },
  ]);
});
