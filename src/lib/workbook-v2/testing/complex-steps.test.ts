// The checker of complex working, with steps written by hand. The shapes are not used here.
import { describe, expect, it } from "vitest";
import { complexStepProblem } from "./complex-steps";

describe("complexStepProblem", () => {
  it("accepts a chain of equal complex numbers", () => {
    expect(complexStepProblem("(3+4i) + (-2+5i) = 1+9i")).toBeNull();
    expect(complexStepProblem("(1+i)(1-i) = 2")).toBeNull();
    expect(complexStepProblem("(5+5i)/(1-2i) = -1+3i")).toBeNull();
  });

  it("refuses a chain with a different value", () => {
    expect(complexStepProblem("(3+4i) + (-2+5i) = 1+8i")).toEqual({ wrong: "(3+4i) + (-2+5i) = 1+8i" });
  });

  it("does not read a space between digits as a product", () => {
    expect(complexStepProblem("1 2/3 = 4")).toEqual({ unread: "1 2/3 = 4" });
    expect(complexStepProblem("1 2 = 12")).toEqual({ unread: "1 2 = 12" });
  });
});
