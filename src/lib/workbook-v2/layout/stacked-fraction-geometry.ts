import { PRINT_RULES, type Rect } from "../contract";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";

export const FRACTION_BOX = { w: 86.4, h: 62 };
export const NUMERATOR_BOX = { w: 42, h: 34 };
export const FRACTION_GLYPH_ROLE = PRINTED_ROLES.tokens;
export const FRACTION_RULE_HEIGHT = PRINT_RULES.line.height;
export const isFractionNumber = (text: string): boolean => /^\d+$/.test(text);

export function fractionBaseline(rect: Rect): number {
  return rect.y + 0.355 * TYPE_ROLES[FRACTION_GLYPH_ROLE].size + rect.h / 2;
}
