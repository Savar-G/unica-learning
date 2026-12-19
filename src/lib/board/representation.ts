import type { GlyphSet, Point } from "@/lib/board/glyphs";
import type { CreateCommand, Ink, JumpCommand, MarkStyle, PathKind, Rect, Refusal, RegroupCommand, Target, TargetInfo } from "@/lib/board/types";

export type RefusalBody = Omit<Refusal, "index">;

export const refuse = (code: Refusal["code"], reason: string): RefusalBody => ({ code, reason });
export const isRefusal = (x: unknown): x is RefusalBody => typeof x === "object" && x !== null && "code" in x && "reason" in x;

export type LocalTarget = Omit<TargetInfo, "page"> & { rect: Rect };

export interface LocalStroke {
  key: string;
  objectId: string;
  target: Target | null;
  kind: PathKind;
  glyph?: string;
  layer: "behind" | "math" | "annotation";
  ink: Ink;
  width: number;
  opacity?: number;
  pts: Point[];
  seq: number;
}

export interface Reserved {
  strokes: LocalStroke[];
  boxes: Rect[];
}

export interface WrittenDigit {
  digit: number;
  seq: number;
  ink: Ink;
}

export const DIGIT_WIDTH = 0.07;
export const SMALL_WIDTH = 0.05;

export interface Ctx {
  seq: number;
  glyphs: GlyphSet;
}

export interface Representation<S, C extends CreateCommand> {
  op: C["op"];
  create(cmd: C, ctx: Ctx): { state: S; size: { w: number; h: number } } | RefusalBody;
  targets(state: S, objectId: string): LocalTarget[];
  put?(state: S, target: Target, value: string | undefined, ink: Ink | undefined, ctx: Ctx): S | RefusalBody;
  regroup?(state: S, req: RegroupCommand, ctx: Ctx): S | RefusalBody;
  jump?(state: S, req: JumpCommand, ctx: Ctx): S | RefusalBody;
  removeOwned?(state: S, id: string): S | RefusalBody;
  reserved?(state: S, objectId: string, ctx: Ctx): Reserved;
  refuseMark?(state: S, target: Target, style: MarkStyle): RefusalBody | null;
  draw(state: S, objectId: string, ctx: Ctx): LocalStroke[];
}

export function glyphStrokes(
  glyphs: GlyphSet,
  text: string,
  box: Rect,
  base: Omit<LocalStroke, "key" | "kind" | "glyph" | "pts">,
  keyPrefix: string,
): LocalStroke[] {
  const out: LocalStroke[] = [];
  const advance = box.w / Math.max(1, text.length);
  [...text].forEach((char, i) => {
    const strokes = glyphs.strokes(char) ?? [];
    strokes.forEach((stroke, j) => {
      const pts = stroke.map(([x, y]): Point => [box.x + advance * i + x * advance, box.y + y * box.h]);
      out.push({ ...base, key: `${keyPrefix}/${i}/${j}`, kind: "glyph", glyph: char, pts });
    });
  });
  return out;
}

export const missingGlyphs = (glyphs: GlyphSet, text: string) => [...new Set([...text].filter((c) => glyphs.strokes(c) === null))];
