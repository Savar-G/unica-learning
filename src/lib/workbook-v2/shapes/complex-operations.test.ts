import { describe, expect, it } from "vitest";
import { complexOperations } from "./complex-operations";

describe("complex.operations space", () => {
  const read = complexOperations.readLimits({ operation: "arithmetic", size: { min: 2, max: 4 } });
  if (!read.ok) throw new Error(read.problem);
  const found = complexOperations.space!(read.limits);

  it("gives a question for every place from 0 to the count", () => {
    expect(found.at(0, "seed")).toBeDefined();
    expect(found.at(found.count - 1, "seed")).toBeDefined();
    expect(() => found.at(found.count, "seed")).toThrow(RangeError);
  });

  it("refuses a place that is negative or not a whole number", () => {
    for (const place of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => found.at(place, "seed")).toThrow(RangeError);
  });
});
