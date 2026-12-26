import { expect, it } from "vitest";
import { familyMonthly } from "@/lib/family-pricing";

it("adds the sibling rate for every child after the first and returns two decimal places", () => {
  expect([1, 2, 3, 10].map((n) => familyMonthly(n))).toEqual(["79.99", "139.98", "199.97", "619.90"]);
  expect([1, 2, 3].map((n) => familyMonthly(n, "USD"))).toEqual(["55.99", "95.98", "135.97"]);
});

it.each([0, -1, 1.5, NaN])("rejects a child count of %s", count => {
  expect(() => familyMonthly(count)).toThrow(RangeError);
});
