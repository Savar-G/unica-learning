import { describe } from "vitest";
import { checkAngles } from "./scan-calibration.angles.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  checkAngles([
    { name: "single arithmetic box", columns: [236], names: ["answer"] },
    { name: "quotient and remainder", columns: [260, 124], names: ["quotient", "remainder"] },
  ]);
});
