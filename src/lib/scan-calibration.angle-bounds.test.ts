import { describe } from "vitest";
import { checkAngles } from "./scan-calibration.angles.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  checkAngles([
    { name: "two bounds", columns: [152, 270], names: ["blank-1", "blank-2"] },
  ]);
});
