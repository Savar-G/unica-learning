import { describe, expect, it } from "vitest";
import { readAuthoredExample } from "./authored-example";
import { FieldReader } from "./fields";

describe("authored Solution examples", () => {
  it.each(["7 × 3 = 21", "1/2 + 1/4 = 2/4 + 1/4 = 3/4", "LCM(8, 12) = 24"])("keeps a checked equation %s", equation => {
    const value = { equation, explanation: "Work through each step." };
    expect(readAuthoredExample(new FieldReader(), "front", value)).toEqual(value);
  });

  it.each(["7 × 3 = 24", "1/2 + 1/4 = 2/4", "LCM(8, 12) = 48", "7 × 3", "5 ÷ 0 = 5"])("refuses an incorrect equation %s", equation => {
    const r = new FieldReader();
    expect(readAuthoredExample(r, "front", { equation, explanation: "Work through each step." })).toBeNull();
    expect(r.problems).toEqual(["front, authored example: the written equalities must evaluate to the same value."]);
  });
});
