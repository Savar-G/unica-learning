import { describe, expect, it } from "vitest";
import { pairCoordinate } from "./pair-response";

describe("pairCoordinate", () => {
  it.each([
    ["3", "3"],
    ["003", "3"],
    ["-003", "-3"],
    ["0.50", "1/2"],
    [".5", "1/2"],
    ["-0", "0"],
    ["-0.0", "0"],
    ["2/4", "1/2"],
    ["01/01", "1"],
    ["002/04", "1/2"],
    ["0/5", "0"],
    ["1/-3", "-1/3"],
    ["-1/-3", "1/3"],
    ["+1/-3", "-1/3"],
    ["1 / - 3", "-1/3"],
    ["−1/−3", "1/3"],
    ["0/-5", "0"],
    ["3/2", "1 1/2"],
    ["1 1/2", "1 1/2"],
    ["-1 1/2", "-1 1/2"],
  ])("reads %j as %j", (raw, value) => {
    expect(pairCoordinate(raw)).toBe(value);
  });

  it.each(["", "-", "1/0", "1/-0", "-1/-0", "0/0", "1 1/-2", "+-3", "--3", "1//3", "1/3/4", "1.2.3", "1e5", "x", "1/2x", "1/+-3", "9".repeat(65)])(
    "refuses %j",
    (raw) => {
      expect(pairCoordinate(raw)).toBeNull();
    },
  );

  it("keeps canonical values fixed", () => {
    for (const value of ["0", "-2", "1/2", "-1/3", "1 1/2", "-2 3/4"]) expect(pairCoordinate(value)).toBe(value);
  });
});
