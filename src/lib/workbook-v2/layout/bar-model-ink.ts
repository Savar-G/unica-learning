import { PRINT_RULES, type Ink, type Rect } from "../contract";
import { PRINTED_ROLES } from "../type-roles";

/** The labelled bars and the bracket that joins them, shared by practice and worked Solutions. */
export function barModelInk(parts: readonly string[], frame: Rect, bracket: Rect): Ink[] {
  const { inset, outline } = PRINT_RULES.figure;
  const height = PRINT_RULES.textHeight;
  const width = frame.w / parts.length;
  const bars = parts.flatMap((part, i): Ink[] => {
    const bar = { ...frame, x: frame.x + i * width, w: width };
    return [
      { kind: "outline", rect: bar, color: "black", width: outline },
      { kind: "text", rect: { x: bar.x + inset, y: bar.y + (bar.h - height) / 2, w: width - 2 * inset, h: height },
        text: part, role: PRINTED_ROLES.figure, align: "center" },
    ];
  });
  const line = PRINT_RULES.line.height;
  return [
    ...bars,
    { kind: "fill", rect: { ...bracket, w: line }, color: "black" },
    { kind: "fill", rect: { ...bracket, x: bracket.x + bracket.w - line, w: line }, color: "black" },
    { kind: "fill", rect: { ...bracket, y: bracket.y + bracket.h - line, h: line }, color: "black" },
  ];
}
