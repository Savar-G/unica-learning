import { IMAGE_PIXELS_PER_INCH, isOpenTemplate, PRINT_RULES, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { isTypeRole, TEXT_INKS, TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { flatGrey, GREY_ROOM, inkOutside, inkRects, inner, outer, strayInk, tailOf, type Box } from "./blank";
import { readQr, strayQrTexts } from "./find-qr";
import { readPageImage, type PageImage } from "./page-image";
import { regionName } from "./page-rules";
import { bottom, outlineLines, right } from "./rects";
import { GRAPH_GREY, INK_GREYS } from "../line-graph";

const SCALE = IMAGE_PIXELS_PER_INCH / 72;
const QR_CORNER_ROOM = 4;

export interface ImageProblem { rule: "image" | "drawn-ink" | "colour" | "qr" | "blank-zone-ink"; slot: string; problem: string }

type Tell = (problem: string, slot?: string, rule?: ImageProblem["rule"]) => void;

type TextLike = Extract<Ink, { kind: "text" | "flow" | "math" }>;
const isTextLike = (ink: Ink): ink is TextLike => ink.kind === "text" || ink.kind === "flow" || ink.kind === "math";
const textGrey = (ink: TextLike): number | null => (isTypeRole(ink.role) ? TEXT_INKS[TYPE_ROLES[ink.role].ink] : null);
const PAPER_WHITE = 255;

const SOLID = 72;
const DASH_PAPER = 0.1;

function hasInk({ width, height, low }: PageImage, box: Box, grey = 0): boolean {
  for (let y = Math.max(0, box.top); y < Math.min(height, box.bottom); y++) for (let x = Math.max(0, box.left); x < Math.min(width, box.right); x++) if (low[y * width + x] < grey + SOLID) return true;
  return false;
}

interface NotOfFill { corner: (x: number, y: number) => boolean; under: (x: number, y: number) => boolean }

function isFilled({ width, low }: PageImage, box: Box, grey: number, { corner, under }: NotOfFill = { corner: () => false, under: () => false }): boolean {
  for (let y = box.top; y < box.bottom; y++) {
    for (let x = box.left; x < box.right; x++) {
      const pixel = low[y * width + x];
      if (pixel !== grey && !corner(x, y) && !(under(x, y) && pixel <= grey)) return false;
    }
  }
  return box.right > box.left && box.bottom > box.top;
}

function notOfFill(fill: Box, radius: number, over: readonly Rect[]): NotOfFill {
  const r = Math.ceil(radius * SCALE) + 1;
  const boxes = over.map(inner).map((b) => ({ left: b.left - 1, top: b.top - 1, right: b.right + 1, bottom: b.bottom + 1 }));
  return {
    corner: (x, y) => radius > 0 && (x < fill.left + r || x >= fill.right - r) && (y < fill.top + r || y >= fill.bottom - r),
    under: (x, y) => boxes.some((b) => x >= b.left && x < b.right && y >= b.top && y < b.bottom),
  };
}

function isWholeLine(image: PageImage, box: Box, grey: number): boolean {
  if (box.right - box.left > box.bottom - box.top) {
    for (let x = box.left; x < box.right; x++) if (!hasInk(image, { ...box, left: x, right: x + 1 }, grey)) return false;
  } else {
    for (let y = box.top; y < box.bottom; y++) if (!hasInk(image, { ...box, top: y, bottom: y + 1 }, grey)) return false;
  }
  return true;
}

const DASH_ROOM = 0.75;

function dashesIn({ width, height, low }: PageImage, box: Box, grey: number): { dashes: { length: number; middle: number }[]; cover: number } | null {
  const along = box.right - box.left > box.bottom - box.top;
  const [from, to] = along ? [box.left, box.right] : [box.top, box.bottom];
  const ink = Array.from({ length: Math.max(0, to - from) }, (_, i) => {
    let most = 0;
    for (let across = along ? box.top : box.left; across < (along ? box.bottom : box.right); across++) {
      const [x, y] = along ? [from + i, across] : [across, from + i];
      if (x >= 0 && y >= 0 && x < width && y < height) most = Math.max(most, (PAPER_WHITE - low[y * width + x]) / (PAPER_WHITE - grey));
    }
    return Math.min(1, most);
  });
  const dashes: { length: number; middle: number }[] = [];
  let paper = false;
  for (let i = 0; i < ink.length; i++) {
    if (ink[i] <= DASH_PAPER) { paper = true; continue; }
    let end = i;
    while (end < ink.length && ink[end] > DASH_PAPER) end++;
    if (i > 0 && end < ink.length) {
      const piece = ink.slice(i, end);
      const length = piece.reduce((sum, v) => sum + v, 0);
      dashes.push({ length, middle: i + piece.reduce((sum, v, k) => sum + v * (k + 0.5), 0) / length });
    }
    i = end - 1;
  }
  const cover = ink.length > 0 ? ink.reduce((sum, v) => sum + v, 0) / ink.length : 0;
  return paper ? { dashes, cover } : null;
}

function isDashed(image: PageImage, ink: Extract<Ink, { kind: "outline" }>, [dash, gap]: readonly [number, number]): boolean {
  const sides = dashedSidesOf(ink.rect, ink.width, ink.radius ?? 0).map((side) => dashesIn(image, outer(side), INK_GREYS[ink.color]));
  const near = (found: number, wanted: number) => Math.abs(found - wanted * SCALE) <= DASH_ROOM;
  const leastCover = dash / (dash + gap) / 2;
  return sides.every((d) => d !== null && d.cover >= leastCover) && sides.some((d) => d!.dashes.length > 0)
    && sides.every((d) => d!.dashes.every((one, k, all) => near(one.length, dash) && (k === 0 || near(one.middle - all[k - 1].middle, dash + gap))));
}

function dashedSidesOf({ x, y, w, h }: Rect, line: number, radius: number): Rect[] {
  const end = Math.max(radius, line) + line;
  return [
    { x: x + end, y: y - line / 2, w: w - 2 * end, h: line },
    { x: x + end, y: y + h - line / 2, w: w - 2 * end, h: line },
    { x: x - line / 2, y: y + end, w: line, h: h - 2 * end },
    { x: x + w - line / 2, y: y + end, w: line, h: h - 2 * end },
  ];
}

function sidesOf({ x, y, w, h }: Rect, line: number): Rect[] {
  return [
    { x: x + w / 4, y: y - line / 2, w: w / 2, h: line },
    { x: x + w / 4, y: y + h - line / 2, w: w / 2, h: line },
    { x: x - line / 2, y: y + h / 4, w: line, h: h / 2 },
    { x: x + w - line / 2, y: y + h / 4, w: line, h: h / 2 },
  ];
}

function isDrawn(image: PageImage, ink: Ink, over: readonly Rect[] = []): boolean {
  if (ink.kind === "outline" && ink.dash) return isDashed(image, ink, ink.dash);
  if (ink.kind === "outline") return sidesOf(ink.rect, ink.width).every((side) => isWholeLine(image, outer(side), INK_GREYS[ink.color]));
  if (ink.kind !== "fill") return hasInk(image, inner(ink.rect), textGrey(ink) ?? 0);
  const box = inner(ink.rect);
  return isFilled(image, box, INK_GREYS[ink.color], notOfFill(box, ink.radius ?? 0, over));
}

function checkInk(image: PageImage, region: Region, open: boolean, tell: Tell): void {
  const slot = tailOf(region.id);
  if (region.role === "answer" && region.response !== "choice" && !open && !isDrawn(image, { kind: "outline", rect: region.rect, color: "black", width: PRINT_RULES.answer.outline })) tell(`the image has no outline of ${regionName(region)}`, slot, "drawn-ink");
  for (const ink of region.ink) {
    if (ink.kind !== "fill" || INK_GREYS[ink.color] === 0) {
      if (isDrawn(image, ink)) continue;
    } else {
      const after = region.ink.indexOf(ink);
      const over = region.ink.flatMap((other, i) => (other === ink ? [] : isTextLike(other) ? [other.rect] : other.kind === "outline" ? outlineLines(other.rect, other.width) : other.kind === "fill" && i > after ? [other.rect] : []));
      if (isDrawn(image, ink, over)) continue;
    }
    if (ink.kind === "text") tell(`${regionName(region)} must print "${ink.text}" and the image has no ink there`, slot, "drawn-ink");
    else tell(`the image has no ink for a part of ${regionName(region)}`, slot, "drawn-ink");
  }
}

function fills(box: Box, ink: readonly Ink[]): boolean {
  const rects = ink.map((i) => i.rect);
  const wanted = [Math.min(...rects.map((r) => r.x)), Math.min(...rects.map((r) => r.y)), Math.max(...rects.map(right)), Math.max(...rects.map(bottom))];
  return [box.left, box.top, box.right, box.bottom].every((at, i) => Math.abs(at - wanted[i] * SCALE) <= QR_CORNER_ROOM);
}

function checkQr(image: PageImage, page: PageModel, tell: Tell): void {
  const region = page.regions.find((r) => r.role === "qr");
  if (!region) return tell("there is no place for a QR code", "qr", "qr");
  const slot = tailOf(region.id);
  const box = outer(region.rect);
  const found = readQr(image, box);
  if (!found) tell("the image has no QR code that can be read in its box", slot, "qr");
  else if (found.text !== page.qr) tell(`the QR code reads "${found.text}" and must read "${page.qr}"`, slot, "qr");
  else if (!fills(found.box, region.ink)) tell("the QR code does not fill its box", slot, "qr");
  for (const text of strayQrTexts(image, box)) tell(`the image has a second QR code, which reads "${text}"`, "page", "qr");
}

const points = (at: { x: number; y: number }) => `(${Math.round(at.x)}, ${Math.round(at.y)})`;

function inImage(rect: Rect, { width, height }: Pick<PageImage, "width" | "height">): Box {
  const box = outer(rect);
  return { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(width, box.right), bottom: Math.min(height, box.bottom) };
}

// External (Typst 0.15.1 rasterizer): anti-aliased 9.5 pt thin strokes have no fully covered interior pixel and rasterize up to 33 grey levels lighter.
const REACH_ROOM = 8;

const holds = (box: Box, x: number, y: number) => x >= box.left && x < box.right && y >= box.top && y < box.bottom;
const INK = 245;

function checkTextGreys(image: PageImage, page: PageModel, tell: Tell): void {
  const { width, low } = image;
  const inks = page.regions.flatMap((region) => region.ink.flatMap((ink) => {
    const grey = isTextLike(ink) ? textGrey(ink) : INK_GREYS[ink.color];
    return grey === null ? [] : [{ region, ink, grey }];
  })).sort((a, b) => b.grey - a.grey);
  const painted = inks.flatMap(({ ink, grey }) => inkRects(ink).map((rect) => ({ box: inImage(rect, image), grey })));
  const permitted = (x: number, y: number) => painted.reduce((least, { box, grey }) => (grey < least && holds(box, x, y) ? grey : least), PAPER_WHITE);
  const covered = (at: number) => low[at - 1] < INK && low[at + 1] < INK && low[at - width] < INK && low[at + width] < INK;
  const roles = new Map<TypeRoleName, { grey: number; region: Region; darkest: number }>();
  for (const { region, ink, grey } of inks) {
    if (!isTextLike(ink) || !isTypeRole(ink.role)) continue;
    const role = roles.get(ink.role) ?? { grey, region, darkest: PAPER_WHITE };
    roles.set(ink.role, role);
    const { left, top, right, bottom } = inImage(ink.rect, image);
    const whole = inner(ink.rect);
    const core = { left: Math.max(1, whole.left), top: Math.max(1, whole.top), right: Math.min(width - 1, whole.right), bottom: Math.min(image.height - 1, whole.bottom) };
    const least = grey - GREY_ROOM;
    let [darkest, solid, found] = [role.darkest, PAPER_WHITE, false];
    for (let y = top; y < bottom; y++) {
      const row = y * width;
      for (let x = left; x < right; x++) {
        const value = low[row + x];
        if (value >= least) {
          if (value < darkest && holds(whole, x, y)) darkest = value;
          if (value < solid && value < INK && holds(core, x, y) && covered(row + x)) solid = value;
        } else if (!found && value < permitted(x, y) - GREY_ROOM) {
          tell(`the image has ink darker than the role "${ink.role}" permits in ${regionName(region)}, at ${points({ x: x / SCALE, y: y / SCALE })}`, tailOf(region.id), "colour");
          found = true;
        }
      }
    }
    role.darkest = darkest;
    if (!found && solid > grey + REACH_ROOM && solid < PAPER_WHITE) {
      const what = ink.kind === "text" ? `"${ink.text}"` : ink.kind === "flow" ? "the text" : "the notation";
      tell(`${what} of ${regionName(region)} prints lighter than the grey ${grey} of its role "${ink.role}": its darkest ink is ${solid}`, tailOf(region.id), "colour");
    }
  }
  for (const [name, { grey, region, darkest }] of roles) {
    if (darkest > grey + REACH_ROOM && darkest < grey + SOLID) tell(`the texts of the role "${name}" print lighter than its grey ${grey}: their darkest ink is ${darkest}, from ${regionName(region)} on`, tailOf(region.id), "colour");
  }
}

function textAreas(image: PageImage, page: PageModel): (grey: number, at: number) => boolean {
  const { width, height } = image;
  const bits = new Map<number, number>();
  const mask = new Uint8Array(width * height);
  for (const ink of page.regions.flatMap((r) => r.ink)) {
    const grey = isTextLike(ink) ? textGrey(ink) : null;
    if (grey === null) continue;
    const bit = bits.get(grey) ?? 1 << Math.min(bits.size, 7);
    bits.set(grey, bit);
    const { left, top, right, bottom } = inImage(ink.rect, image);
    for (let y = top; y < bottom; y++) for (let at = y * width + left; at < y * width + right; at++) mask[at] |= bit;
  }
  const near = new Uint8Array(256);
  for (const [grey, bit] of bits) for (let g = Math.max(0, grey - GREY_ROOM); g <= Math.min(PAPER_WHITE, grey + GREY_ROOM); g++) near[g] |= bit;
  return (grey, at) => (mask[at] & near[grey]) !== 0;
}

function checkColours(image: PageImage, page: PageModel, tell: Tell): void {
  if (image.colour) tell(`the image has a colour that is not a grey, at ${points({ x: image.colour.x / SCALE, y: image.colour.y / SCALE })}`, "page", "colour");
  checkTextGreys(image, page, tell);
  const allowed = page.regions.some(r => r.role === "graph") ? [0, PAPER_WHITE, GRAPH_GREY] : [0, PAPER_WHITE];
  const fillAreas = page.regions.flatMap((r) => r.ink).flatMap((ink) => (ink.kind === "fill" || ink.kind === "outline" ? inkRects(ink).map((rect) => ({ box: inImage(rect, image), grey: INK_GREYS[ink.color] })) : []));
  const inText = textAreas(image, page);
  const inFill = (grey: number, at: number) => fillAreas.some((f) => Math.abs(grey - f.grey) <= GREY_ROOM && holds(f.box, at % image.width, Math.floor(at / image.width)));
  const grey = flatGrey(image, allowed, (g, at) => inText(g, at) || inFill(g, at));
  if (grey) tell(`the image has the grey ${grey.grey}, which the model does not use, at ${points(grey)}`, "page", "colour");
}

function readInk(page: PageModel, png: Uint8Array, tell: Tell): PageImage | null {
  const image = readPageImage(png);
  if (typeof image === "string") {
    tell(image, "page", "image");
    return null;
  }
  const [width, height] = [Math.round(page.size.w * SCALE), Math.round(page.size.h * SCALE)];
  if (image.width !== width || image.height !== height) {
    tell(`the page image is ${image.width} by ${image.height} pixels and must be ${width} by ${height}`, "page", "image");
    return null;
  }
  for (const region of page.regions) checkInk(image, region, isOpenTemplate(page.template), tell);
  checkColours(image, page, tell);
  return image;
}

function checkImage(page: PageModel, png: Uint8Array, tell: Tell): void {
  const image = readInk(page, png, tell);
  if (!image) return;
  checkQr(image, page, tell);
  for (const { place, slot, ...at } of strayInk(page, image)) tell(`the image has ink that the model does not have, at ${points(at)} in ${place}`, slot, "blank-zone-ink");
}

export function checkItemImage(page: PageModel, slot: Region, png: Uint8Array): string[] {
  const problems: string[] = [];
  const tell: Tell = (problem) => problems.push(problem);
  const image = readInk(page, png, tell);
  const stray = image && inkOutside(image, slot.rect);
  if (stray) tell(`it has ink outside ${regionName(slot)}`);
  return [...new Set(problems)];
}

export function pageImageProblems(page: PageModel, png: Uint8Array): ImageProblem[] {
  const found = new Map<string, ImageProblem>();
  checkImage(page, png, (problem, slot = "page", rule = "image") => { if (!found.has(problem)) found.set(problem, { rule, slot, problem }); });
  return [...found.values()];
}

export function checkImages(pages: readonly PageModel[], images: readonly Uint8Array[]): string[] {
  const problems = new Set<string>();
  pages.forEach((page, i) => { for (const { problem } of pageImageProblems(page, images[i])) problems.add(`Page ${page.page}: ${problem}.`); });
  return [...problems];
}
