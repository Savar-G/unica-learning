import type { GlyphSet, Point } from "@/lib/board/glyphs";
import type { LocalStroke, LocalTarget, RefusalBody } from "@/lib/board/representation";
import type { Ink, Rect } from "@/lib/board/types";

export interface Pen {
  objectId: string;
  ink: Ink;
  seq: number;
}

export interface ModelKind<S> {
  parse(raw: Fields): S;
  layout(spec: S, glyphs: GlyphSet): { w: number; h: number } | RefusalBody;
  names?(spec: S): { piece: string; text: string }[];
  targets(spec: S, objectId: string): LocalTarget[];
  draw(spec: S, pen: Pen, glyphs: GlyphSet): LocalStroke[];
}

export class ModelInvalid extends Error {}
export const invalid = (reason: string): never => {
  throw new ModelInvalid(reason);
};

export type Fields = Record<string, unknown>;

export function fields(v: unknown, what: string, required: readonly string[], optional: readonly string[] = []): Fields {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return invalid(`${what} must be an object.`);
  const o = v as Fields;
  for (const k of required) if (o[k] === undefined) invalid(`${what} needs "${k}".`);
  for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) invalid(`${what} has an unknown field "${k}".`);
  return o;
}

export function int(v: unknown, what: string, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) return invalid(`${what} must be a whole number from ${min} to ${max}.`);
  return v as number;
}

export function choice<T extends string>(v: unknown, values: readonly T[], what: string): T {
  if (!values.includes(v as T)) return invalid(`${what} must be one of ${values.join(", ")}.`);
  return v as T;
}

export function list(v: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) return invalid(`${what} must be a list of up to ${max}.`);
  return v;
}

export const r3 = (n: number) => Math.round(n * 1000) / 1000;

export const rectOutline = (r: Rect): Point[] => [
  [r.x, r.y],
  [r.x + r.w, r.y],
  [r.x + r.w, r.y + r.h],
  [r.x, r.y + r.h],
  [r.x, r.y],
];

export function serpentine(lines: readonly [Point, Point][]): Point[] {
  return lines.flatMap(([a, b], i) => (i % 2 === 0 ? [a, b] : [b, a]));
}

export function ellipse(cx: number, cy: number, rx: number, ry: number, steps: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / steps;
    pts.push([r3(cx + rx * Math.cos(a)), r3(cy + ry * Math.sin(a))]);
  }
  return pts;
}

export const around = ([x, y]: Point, size: number): Rect => ({ x: x - size / 2, y: y - size / 2, w: size, h: size });

export function union(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
