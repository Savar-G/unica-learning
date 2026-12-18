import { describe } from "vitest";
import { checkRefusals } from "./scan-calibration.diagnosis.fixtures";

describe("a page of scan layout 3, which prints no marks (UNI-181)", () => {
  checkRefusals(["shadow"]);
});
