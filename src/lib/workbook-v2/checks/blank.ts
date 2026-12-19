import { IMAGE_PIXELS_PER_INCH, PRINT_RULES, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { roleOverhang } from "../layout/text-width";
import { PRINTED_ROLES, TYPE_ROLES } from "../type-roles";
import type { PageImage } from "./page-image";
import { regionName } from "./page-rules";
import { outlineLines } from "./rects";

const SCALE = IMAGE_PIXELS_PER_INCH / 72;
const INK = 245;
const WHITE = 255;
export const GREY_ROOM = 2;
const ROUNDING = 1e-6;

export interface Box { left: number; top: number; right: number; bottom: number }

export const outer = ({ x, y, w, h }: Rect): Box => ({ left: Math.floor(x * SCALE + ROUNDING), top: Math.floor(y * SCALE + ROUNDING), right: Math.ceil((x + w) * SCALE - ROUNDING), bottom: Math.ceil((y + h) * SCALE - ROUNDING) });
export const inner = ({ x, y, w, h }: Rect): Box => ({ left: Math.ceil(x * SCALE - ROUNDING), top: Math.ceil(y * SCALE - ROUNDING), right: Math.floor((x + w) * SCALE + ROUNDING), bottom: Math.floor((y + h) * SCALE + ROUNDING) });

const middles = ({ x, y, w, h }: Rect): Box => ({ left: Math.ceil(x * SCALE - 0.5), top: Math.ceil(y * SCALE - 0.5), right: Math.ceil((x + w) * SCALE - 0.5), bottom: Math.ceil((y + h) * SCALE - 0.5) });

const inImage = ({ left, top, right, bottom }: Box, { width, height }: PageImage): Box => ({ left: Math.max(0, left), top: Math.max(0, top), right: Math.min(width, right), bottom: Math.min(height, bottom) });

export interface Stray { place: string; slot: string; x: number; y: number }

export const tailOf = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

export const inkRects = (ink: Ink): Rect[] => {
  if (ink.kind === "flow" && ink.role === PRINTED_ROLES.story) {
    const overhang = TYPE_ROLES[ink.role].size * 0.015;
    const { x, w } = ink.rect;
    return [{ ...ink.rect, x: x - overhang, w: w + overhang }];
  }
  if (ink.kind !== "outline") return [ink.rect];
  const lines = outlineLines(ink.rect, ink.width);
  const r = ink.radius ?? 0;
  if (r <= 0) return lines;
  const { x, y, w, h } = ink.rect;
  const side = r + ink.width;
  const corners = [[x, y], [x + w - r, y], [x, y + h - r], [x + w - r, y + h - r]].map(([cx, cy]) => ({ x: cx - ink.width / 2, y: cy - ink.width / 2, w: side, h: side }));
  return [...lines, ...corners];
};

// External (Geist TTF font metrics): glyphs with negative sidebearings (e.g., 'j') paint ink outside their advance box.
const overhangRects = (ink: Ink): Rect[] => {
  if (ink.kind !== "text" && ink.kind !== "flow" && ink.kind !== "math") return [];
  const roles = ink.kind === "flow" ? [ink.role, ...ink.tokens.flatMap((t) => t.role ?? [])] : [ink.role];
  // External (STIX Two Math): italic y extends 17 font units to the left of its advance box.
  const reach = ink.kind === "math" ? TYPE_ROLES[ink.role].size * 0.017 : Math.max(...roles.map(roleOverhang));
  if (!(reach > 0)) return [];
  const { x, y, w, h } = ink.rect;
  return [{ x: x - reach, y, w: reach, h }, { x: x + w, y, w: reach, h }];
};

interface Zone { name: string; slot: string; rect: Rect; region: Region | null; written?: boolean }

const ZONE_ROLES: readonly Region["role"][] = ["answer", "reach", "work", "qr"];

function zonesOf(page: PageModel): Zone[] {
  const { w, h } = page.size;
  const { spineZone: spine, outerMargin: margin } = PRINT_RULES;
  const front = page.side === "front";
  const edge = (name: string, slot: string, rect: Rect): Zone => ({ name, slot, rect, region: null });
  const own = ZONE_ROLES.flatMap((role) => page.regions.filter((r) => r.role === role));
  const written = (region: Region) => region.role === "answer" || region.role === "work" || region.role === "reach";
  const captured = page.captures.flatMap((capture) => capture.fields.flatMap(({ name, rect, reach }): Zone[] => [
    { name: `the box "${name}" of the ${capture.kind}`, slot: `${tailOf(capture.id)}-${name}`, rect, region: null, written: true },
    { name: `the reach of the box "${name}" of the ${capture.kind}`, slot: `${tailOf(capture.id)}-${name}`, rect: reach, region: null, written: true },
  ]));
  return [
    ...own.map((region) => ({ name: regionName(region), slot: tailOf(region.id), rect: region.rect, region, written: written(region) })),
    ...captured,
    edge("the spine zone", "spine-zone", { x: front ? 0 : w - spine, y: 0, w: spine, h }),
    edge("the margin", "margin", { x: front ? w - margin : 0, y: 0, w: margin, h }),
    edge("the margin", "margin", { x: 0, y: 0, w, h: margin }),
    edge("the margin", "margin", { x: 0, y: h - margin, w, h: margin }),
  ];
}

function nextOff(low: Uint8Array, from: number): number {
  const fours = new Uint32Array(low.buffer, 0, low.length >> 2);
  for (let at = from; at < low.length; at++) {
    if ((at & 3) === 0) {
      let four = at >> 2;
      while (four < fours.length && fours[four] === 0xffffffff) four++;
      at = four << 2;
    }
    if (at < low.length && low[at] !== WHITE) return at;
  }
  return -1;
}

class Remains {
  readonly low: Uint8Array;
  constructor(private readonly image: PageImage) {
    this.low = image.low.slice();
  }

  clear(box: Box): void {
    const { left, top, right, bottom } = inImage(box, this.image);
    for (let y = top; y < bottom && left < right; y++) this.low.fill(WHITE, y * this.image.width + left, y * this.image.width + right);
  }

  clearBesides(box: Box, kept: readonly Box[]): void {
    const { left, top, right, bottom } = inImage(box, this.image);
    const near = kept.filter((k) => k.left < right && k.right > left && k.top < bottom && k.bottom > top);
    for (let y = top; y < bottom && left < right; y++) {
      const spans = near.filter((k) => k.top <= y && y < k.bottom).sort((a, b) => a.left - b.left);
      let x = left;
      for (const span of spans) {
        if (span.left > x) this.low.fill(WHITE, y * this.image.width + x, y * this.image.width + Math.min(span.left, right));
        x = Math.max(x, span.right);
        if (x >= right) break;
      }
      if (x < right) this.low.fill(WHITE, y * this.image.width + x, y * this.image.width + right);
    }
  }

  restore(box: Box): void {
    const { width, low } = this.image;
    const { left, top, right, bottom } = inImage(box, this.image);
    for (let y = top; y < bottom && left < right; y++) this.low.set(low.subarray(y * width + left, y * width + right), y * width + left);
  }

  nextInk(from: number): number {
    for (let at = nextOff(this.low, from); at >= 0; at = nextOff(this.low, at + 1)) if (this.low[at] < INK) return at;
    return -1;
  }

  takeInk(box: Box): number {
    const { left, top, right, bottom } = inImage(box, this.image);
    let first = -1;
    for (let y = top; y < bottom && left < right && first < 0; y++) {
      const at = this.nextInk(y * this.image.width + left);
      if (at < 0) break;
      const line = Math.floor(at / this.image.width);
      const x = at % this.image.width;
      if (line === y && x < right) first = at;
      else if (line > y) y = line - (x < right ? 1 : 0);
    }
    if (first >= 0) this.clear(box);
    return first;
  }

  pointOf(at: number): { x: number; y: number } {
    return { x: (at % this.image.width) / SCALE, y: Math.floor(at / this.image.width) / SCALE };
  }
}

export function strayInk(page: PageModel, image: PageImage): Stray[] {
  const left = new Remains(image);
  const clearInk = (inks: readonly Ink[]) => inks.flatMap(inkRects).forEach((rect) => left.clear(outer(rect)));
  const inks = page.regions.flatMap((r) => r.ink);
  clearInk(inks);
  const zones = zonesOf(page);
  for (const { rect } of zones) left.restore(inner(rect));
  const kept = [...zones.filter((z) => z.written).map((z) => middles(z.rect)), ...zones.map((z) => inner(z.rect))];
  for (const rect of inks.flatMap(overhangRects)) left.clearBesides(outer(rect), kept);
  for (const region of page.regions) if (region.role === "answer" || region.role === "qr") clearInk(region.role === "qr" ? region.ink : region.ink.filter((i) => i.kind === "outline"));
  clearInk(page.regions.filter((r) => r.role === "capture").flatMap((r) => r.ink));

  const places: Zone[] = [
    ...zones,
    ...page.regions.filter((r) => r.role !== "slot"), ...page.regions.filter((r) => r.role === "slot"),
  ].map((p) => ("name" in p ? p : { name: regionName(p), slot: tailOf(p.id), rect: p.rect, region: p }));
  const found: Stray[] = [];
  let rest = left.nextInk(0);
  for (const { name, slot, rect } of places) {
    if (rest < 0) break;
    const at = left.takeInk(middles(rect));
    if (at < 0) continue;
    if (!found.some((s) => s.place === name)) found.push({ place: name, slot, ...left.pointOf(at) });
    rest = left.nextInk(rest);
  }
  if (rest >= 0) found.push({ place: "no rectangle of the page", slot: "page", ...left.pointOf(rest) });
  return found.sort((a, b) => a.y - b.y || a.x - b.x);
}

export function inkOutside(image: PageImage, rect: Rect): { x: number; y: number } | null {
  const left = new Remains(image);
  left.clear(outer(rect));
  const at = left.nextInk(0);
  return at < 0 ? null : left.pointOf(at);
}

export function flatGrey({ width, height, low: given }: PageImage, greys: readonly number[], inText: (grey: number, at: number) => boolean = () => false): { x: number; y: number; grey: number } | null {
  const isGood = new Uint8Array(256);
  for (const grey of greys) isGood.fill(1, Math.max(0, grey - GREY_ROOM), grey + GREY_ROOM + 1);
  const low = given.byteOffset === 0 ? given : given.slice();
  const last = (height - 2) * width;
  for (let at = nextOff(low, 0); at >= 0 && at < last; at = low[at + 1] === WHITE ? nextOff(low, at + 2) : at + 1) {
    const grey = low[at];
    if (isGood[grey] || low[at + 1] !== grey || low[at + 2] !== grey || at % width > width - 3) continue;
    const [one, two] = [at + width, at + 2 * width];
    const flat = low[one] === grey && low[one + 1] === grey && low[one + 2] === grey && low[two] === grey && low[two + 1] === grey && low[two + 2] === grey;
    if (flat && !inText(grey, at)) return { x: (at % width) / SCALE, y: Math.floor(at / width) / SCALE, grey };
  }
  return null;
}
