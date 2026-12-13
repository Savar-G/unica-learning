import { BRACKET_SIGN, type Ink } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { roleTextWidth } from "../layout/text-width";
import { near } from "./rects";

const role = PRINTED_ROLES.exampleMaths;

/** The ones of the quotient and dividend share a column, with the remainder clear to the right. */
export function divisionExamplePrintProblem(ink: readonly Ink[]): string | undefined {
  const maths = ink.filter((mark): mark is Extract<Ink, { kind: "text" }> => mark.kind === "text" && mark.role === role);
  const bracket = maths.findIndex(mark => mark.text === BRACKET_SIGN);
  if (bracket < 0) return;
  const [quotient, remainder] = maths.slice(0, bracket - 1);
  const dividend = maths[bracket + 1];
  const digits = quotient?.text.match(/^\d+/)?.[0];
  if (!dividend || !digits) return "must show the quotient above the dividend in the division example";
  const units = dividend.rect.x + roleTextWidth(dividend.text, role);
  if (!near(quotient.rect.x + roleTextWidth(digits, role), units)) {
    return "must align the units digit of the quotient above the units digit of the dividend";
  }
  if (quotient.text !== digits || (remainder && remainder.rect.x < units + roleTextWidth("0", role) - 0.01)) {
    return "must keep the remainder to the right of the quotient";
  }
}
