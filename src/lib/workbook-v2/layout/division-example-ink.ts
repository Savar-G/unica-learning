import type { AuthoredExample } from "../bank/authored-example";
import { BRACKET_SIGN, PRINT_RULES, wordToken, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES as ROLE, TYPE_ROLES } from "../type-roles";
import { onBaseline } from "./templates";
import { roleTextWidth } from "./text-width";

type BracketDivision = NonNullable<AuthoredExample["bracketDivision"]>;
const STEP_PITCH = 14;

/** Whether each step stays on its own line in this panel. A step that wraps would print over the first question. */
export function divisionStepsFit(box: Rect, example: BracketDivision): boolean {
  const steps = divisionExampleInk(box, example).filter(ink => ink.kind === "flow");
  return steps.every((ink, index) => ink.rect.y + ink.rect.h <= box.y + box.h && roleTextWidth(example.lines[index], ROLE.exampleStep) <= ink.rect.w - 4);
}

export function divisionExampleInk(box: Rect, example: BracketDivision): Ink[] {
  const math = ROLE.exampleMaths;
  const words = ROLE.exampleStep;
  const left = box.x + 10;
  const inside = left + 55;
  const [quotient, ...remainderWords] = example.result.split(" ");
  const remainder = remainderWords.join(" ");
  const digitPitch = roleTextWidth("0", math);
  const units = inside + roleTextWidth(example.dividend, math);
  const quotientWidth = roleTextWidth(quotient, math);
  const remainderLeft = units + digitPitch;
  const remainderWidth = roleTextWidth(remainder, math);
  const insideWidth = (remainder ? remainderLeft + remainderWidth : units) - inside + 4;
  const stepsLeft = inside + insideWidth + 10;
  const stepsWidth = box.x + box.w - stepsLeft - 10;
  const text = (value: string, role: typeof math | typeof words, x: number, baseline: number, w: number, h: number): Ink => ({
    kind: "text", text: value, role, rect: onBaseline(x, box.y + baseline, w, h, TYPE_ROLES[role].size), align: "left",
  });
  // Keep the divisor, bracket and dividend on the same baseline. The bracket’s descender
  // needs more height than the digits, and its pitch must hold the entire glyph in both draws.
  return [
    text(quotient, math, units - quotientWidth, 25, quotientWidth, 15),
    ...(remainder ? [text(remainder, math, remainderLeft, 25, remainderWidth, 15)] : []),
    text(example.divisor, math, inside - 31, 42, 17, 15),
    text(BRACKET_SIGN, math, inside - 14, 42, 12, 20),
    text(example.dividend, math, inside, 42, insideWidth, 15),
    { kind: "fill", color: "black", rect: { x: inside - 2, y: box.y + 27, w: units - inside + 6, h: PRINT_RULES.line.height } },
    ...example.lines.map((line, index): Ink => ({
      kind: "flow", role: words,
      rect: { x: stepsLeft, y: box.y + 3 + index * STEP_PITCH, w: stepsWidth, h: 13.5 },
      tokens: line.split(" ").map(word => word === "−"
        ? { kind: "math", pieces: [word], notation: { kind: "sign", sign: "−" } } : wordToken(word)),
    })),
  ];
}
