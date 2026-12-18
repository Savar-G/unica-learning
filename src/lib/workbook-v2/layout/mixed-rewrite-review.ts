import { MIXED_REWRITE_TEMPLATE, type Side } from "../contract";
import type { RewritePlace } from "./fraction-rewrite-place";
import type { ItemPlace, PageTemplate, TokenPlace } from "./template-types";

export const MIXED_REWRITE_ROWS = [{ shape: "lcm.pair", count: 2 }, { shape: "frac.rewrite", count: 6 }] as const;
export const MIXED_REWRITE_NUMERATOR_DIGITS = 3;

export function mixedRewriteReview(template: PageTemplate<TokenPlace>): PageTemplate {
  const [lcm] = MIXED_REWRITE_ROWS;
  const sideOf = (side: Side) => ({
    ...template.sides[side], places: template.sides[side].places.map((place, i): ItemPlace =>
      i < lcm.count ? place : {
        slot: place.slot, label: place.label, question: place.slot, rewrite: "pair", pairedOnLine: true,
        maxNumeratorDigits: MIXED_REWRITE_NUMERATOR_DIGITS,
      } satisfies RewritePlace),
  });
  return {
    ...template, id: MIXED_REWRITE_TEMPLATE,
    holds: { ...template.holds, "places in its line": 10, "characters in a number": "LCM(99,99)".length },
    sides: { front: sideOf("front"), back: sideOf("back") },
  };
}
