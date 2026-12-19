import { expect, it } from "vitest";
import { closePairSlots } from "./close-pair-calibration";

it.each([
  ["(1/7 + 3/8) × 11", "(2/7 + 4/8) × 9", [1, 2, 3]],
  ["2 1/7 − (7 ÷ 2/3)", "2 2/7 − (9 ÷ 2/3)", [1, 2]],
  ["1/7 + 3/8", "2/9 + 4/10", []],
  ["1/7 + 3/8", "5/7 + 4/8", [2]],
  ["1/7 + 3/8", "2/7 × 4/8", []],
  ["(1/7 + 3/8) × 3", "2/7 + (4/8 × 4)", []],
  ["0.1 + 0.3", "0.2 + 0.4", []],
  ["x + 1/7 = 3/8", "x + 2/7 = 4/8", [1, 2]],
])("calibrates %s vs %s", (a, b, slots) => expect(closePairSlots(a, b)).toEqual(slots));
