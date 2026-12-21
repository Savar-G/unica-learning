import { describe, expect, it } from "vitest";
import { mixedEndsInBrackets, mixedReviewKinds } from "./mixed-review-bands";

describe("mixed review bands", () => {
  it.each([
    ["book-mixed-division-6-4", "IIIIIIBBBB"],
    ["book-mixed-division-10-2", "IIIIIIIIIIBB"],
    ["book-mixed-division-4-6", "BBBBIIIIII"],
    ["book-mixed-division-2-2-4-2", "IIBBIIIIBB"],
  ] as const)("lays out %s in its band order", (id, order) => {
    expect(mixedReviewKinds(id).map(kind => kind === "inline" ? "I" : "B").join("")).toBe(order);
  });

  it("knows which reviews end in brackets", () => {
    expect(mixedEndsInBrackets("book-mixed-division-6-4")).toBe(true);
    expect(mixedEndsInBrackets("book-mixed-division-2-2-4-2")).toBe(true);
    expect(mixedEndsInBrackets("book-mixed-division-4-6")).toBe(false);
  });
});
