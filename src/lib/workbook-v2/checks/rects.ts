import type { Rect, Region } from "../contract";

/** Lengths are sums of decimals, so equal positions can differ in the last digits. */
export const EPSILON = 0.01;

export const right = (r: Rect) => r.x + r.w;
export const bottom = (r: Rect) => r.y + r.h;

export const overlaps = (a: Rect, b: Rect): boolean =>
  Math.min(right(a), right(b)) - Math.max(a.x, b.x) > EPSILON && Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > EPSILON;

export const inside = (a: Rect, outer: Rect): boolean =>
  a.x >= outer.x - EPSILON && a.y >= outer.y - EPSILON && right(a) <= right(outer) + EPSILON && bottom(a) <= bottom(outer) + EPSILON;

export const near = (a: number, b: number): boolean => Math.abs(a - b) <= EPSILON;

/** Whether a reader comes to one rectangle before the other: it is in a line above, or on the left in the same line. */
export const isBefore = (a: Rect, b: Rect): boolean => bottom(a) <= b.y + EPSILON || (b.y < bottom(a) && a.y < bottom(b) && right(a) <= b.x + EPSILON);

/** The four lines of an outline of this width, with their corners: an outline inks only these. */
export function outlineLines({ x, y, w, h }: Rect, line: number): Rect[] {
  const [left, top, width, height] = [x - line / 2, y - line / 2, w + line, h + line];
  return [{ x: left, y: top, w: width, h: line }, { x: left, y: y + h - line / 2, w: width, h: line }, { x: left, y: top, w: line, h: height }, { x: x + w - line / 2, y: top, w: line, h: height }];
}

/** The last part of the id of a region, as problems show it. */
export const regionName = (region: Region) => `"${region.id.slice(region.id.lastIndexOf("/") + 1)}"`;

const size = (n: number) => Math.round(n * 100) / 100;

export const regionLocation = (region: Region): string => {
  const { x, y, w, h } = region.rect;
  return `${regionName(region)} at (${size(x)}, ${size(y)}, ${size(w)} by ${size(h)})`;
};

export const sameRect = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
