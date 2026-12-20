import { tokenText, type FlowToken, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES as ROLE } from "../type-roles";
import { roleTextWidth } from "./text-width";

type PromptInk = Extract<Ink, { kind: "math" | "text" }>;
const SPACE = 4;
export function fieldMathPrompt(rect: Rect, tokens: readonly FlowToken[]): PromptInk[] {
  let x = rect.x;
  return tokens.map(token => {
    const text = tokenText(token);
    const width = roleTextWidth(text, ROLE.expression);
    const w = token.notation ? Math.max(width, text.length * 7) : width;
    const position = { rect: { x, y: rect.y, w, h: rect.h }, role: ROLE.expression, align: "left" as const };
    x += w + SPACE;
    return token.notation ? { ...position, kind: "math", notation: token.notation } : { ...position, kind: "text", text };
  });
}
