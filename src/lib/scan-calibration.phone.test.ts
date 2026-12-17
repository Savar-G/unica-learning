import { describe } from "vitest";
import { phoneSize, phoneCorners, showThrough, handShadow } from "./scan-calibration.markless.fixtures";
import { checkViews } from "./scan-calibration.views.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  checkViews([
    {
      name: "phone perspective 40 degrees from normal",
      size: phoneSize, corners: phoneCorners, turns: 0,
    },
    {
      name: "phone perspective with 90-degree pixel rotation and no EXIF",
      size: { width: phoneSize.height, height: phoneSize.width },
      corners: phoneCorners.map(({ x, y }) => ({ x: phoneSize.height - y, y: x })), turns: 1,
    },
    { name: "phone perspective with a hand shadow", size: phoneSize, corners: phoneCorners, turns: 0, shadow: handShadow },
    { name: "phone perspective with lighter mirrored print", size: phoneSize, corners: phoneCorners, turns: 0, sheet: showThrough },
    {
      name: "phone perspective at 1500 by 2000 pixels", size: { width: 1500, height: 2000 },
      corners: phoneCorners.map(({ x, y }) => ({ x: x * 5 / 7, y: y * 5 / 7 })), turns: 0,
    },
  ]);
});
