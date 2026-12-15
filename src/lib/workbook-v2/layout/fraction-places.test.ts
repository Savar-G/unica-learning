import { describe, expect, it } from "vitest";
import type { Face } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { COMPACT_TEXT_WIDTH, needsLongPrompt } from "./fraction-places";
import { TEMPLATES, type TokenPlace } from "./templates";
import { roleTextWidth } from "./text-width";

const equation = (text: string): Face => ({ kind: "equation", tokens: [{ text }, { text: "=" }, { blank: "answer" }] });

describe("the compact place of a staggered fraction row", () => {
  it("has a text cell as wide as the measure of its prompts", () => {
    const fractions = [...TEMPLATES.values()].filter((t) => t.fractionLayout);
    expect(fractions.length).toBeGreaterThan(0);
    for (const template of fractions) {
      for (const side of ["front", "back"] as const) {
        for (const place of template.sides[side].places as TokenPlace[]) expect(place.forms[0][0].text?.w).toBeCloseTo(COMPACT_TEXT_WIDTH, 6);
      }
    }
  });

  // "2 19/20 + 1/2" has 13 letters, under the old limit of 16, and Typst draws it 78.64 points wide: more than the cell.
  it("sends a prompt wider than its text cell to the full row, and keeps a short one compact", () => {
    expect(roleTextWidth("2 19/20 + 1/2", PRINTED_ROLES.expression)).toBeGreaterThan(78.64);
    expect(needsLongPrompt(equation("2 19/20 + 1/2"))).toBe(true);
    expect(needsLongPrompt(equation("1/2 + 1/3"))).toBe(false);
    expect(roleTextWidth("1/2 + 1/3", PRINTED_ROLES.expression)).toBeLessThan(COMPACT_TEXT_WIDTH);
  });
});
