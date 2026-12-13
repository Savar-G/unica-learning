import type { AuthoredExample } from "../bank/authored-example";
import { BRACKET_SIGN, PRINT_RULES, wordToken, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES as ROLE, TYPE_ROLES } from "../type-roles";
import { onBaseline } from "./templates";
import { roleTextWidth } from "./text-width";

export function divisionExampleInk(box: Rect, example: NonNullable<AuthoredExample["bracketDivision"]>): Ink[] {
  const math = ROLE.exampleMaths;
  const words = ROLE.exampleStep;
  const left = box.x + 10;
  const inside = left + 55;
  const insideWidth = Math.max(roleTextWidth(example.dividend, math), roleTextWidth(example.result, math)) + 4;
  const stepsLeft = inside + insideWidth + 23;
  const text = (value: string, role: typeof math | typeof words, x: number, baseline: number, w: number): Ink => ({
    kind: "text", text: value, role, rect: onBaseline(x, box.y + baseline, w, 12, TYPE_ROLES[role].size), align: "left",
  });
  return [
    text(example.result, math, inside, 26, insideWidth),
    text(example.divisor, math, inside - 30, 45, 17),
    text(BRACKET_SIGN, math, inside - 12, 45, 9),
    text(example.dividend, math, inside, 45, insideWidth),
    { kind: "fill", color: "black", rect: { x: inside - 2, y: box.y + 30, w: insideWidth + 2, h: PRINT_RULES.line.height } },
    ...example.lines.map((line, index): Ink => ({
      kind: "flow", role: words,
      rect: { x: stepsLeft, y: box.y + 8 + index * 12, w: box.x + box.w - stepsLeft - 10, h: 12 },
      tokens: line.split(" ").map(word => word === "−"
        ? { kind: "math", pieces: [word], notation: { kind: "sign", sign: "−" } } : wordToken(word)),
    })),
  ];
}
