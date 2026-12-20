import type { Ink, Region } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { roleAdvanceWidth, roleTextWidth } from "./text-width";
import { worksheetMathWidth } from "./worksheet-math-ink";

export const VARIABLE_X = /\bx\b/u;

export function isMathVariableX(ink: Ink): ink is Extract<Ink, { kind: "math" }> {
  return ink.kind === "math" && ink.notation.kind === "var" && ink.notation.name === "x";
}

export function mathVariableInk(ink: Ink): Ink[] {
  if (ink.kind !== "text" || !VARIABLE_X.test(ink.text)) return [ink];
  const pieces = ink.text.split(/(\bx\b)/u).filter(Boolean);
  const advance = ink.role === PRINTED_ROLES.tokens ? worksheetMathWidth
    : (text: string) => ink.role === PRINTED_ROLES.exampleStep ? roleTextWidth(text, ink.role) : roleAdvanceWidth(text, ink.role);
  let x = ink.rect.x;
  return pieces.map((text, index) => {
    const w = index === pieces.length - 1 ? ink.rect.x + ink.rect.w - x : advance(text);
    const rect = { ...ink.rect, x, w };
    x += w;
    return text === "x"
      ? { kind: "math", rect, role: ink.role, align: "left", notation: { kind: "var", name: "x" } }
      : { ...ink, rect, text, align: "left" };
  });
}

export function mathVariableQuestion(region: Region): Region {
  return region.role === "question" ? { ...region, ink: region.ink.flatMap(mathVariableInk) } : region;
}
