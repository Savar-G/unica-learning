import { inflateSync } from "node:zlib";
import type { Rect } from "../contract";
import { TYPE_ROLES } from "../type-roles";
import { CffError, openTypeTable, readCff, type CffFont } from "./cff";

export const MATH_FONT = "STIXTwoMath";
// External (Typst 0.15.1 PDF export): emits ToUnicode mappings only for the first piece of multi-piece delimiters, leaving continuation pieces as U+FFFD.
export const UNNAMED = "\uFFFD";

export interface GlyphPaint { top: number; bottom: number; left: number; right: number }

export type PdfInk =
  | { kind: "fill"; rect: Rect; grey: number; radius: number }
  | { kind: "outline"; rect: Rect; grey: number; width: number; radius: number; dash: readonly number[] }
  | { kind: "text"; x: number; y: number; w: number; glyphs: number; text: string; size: number; font: string; grey: number; paint?: readonly (GlyphPaint | null)[]; prints?: readonly string[] }
  | { kind: "line"; from: { x: number; y: number }; to: { x: number; y: number }; grey: number; width: number };

export interface PdfPage { size: { w: number; h: number }; ink: PdfInk[] }

class Refused extends Error {}
const CANNOT_READ = "cannot be read";
const refuse = (what: string): never => { throw new Refused(what); };
const must = <T>(value: T | null | undefined): T => value ?? refuse(CANNOT_READ);

interface Name { name: string }
interface Ref { ref: number }
interface Text { text: string }
type Dict = Map<string, Value>;
type Value = number | Name | Ref | Text | Value[] | Dict | null;

const isNumber = (v: Value | undefined): v is number => typeof v === "number";
const isName = (v: Value | undefined): v is Name => typeof v === "object" && v !== null && "name" in v;
const isRef = (v: Value | undefined): v is Ref => typeof v === "object" && v !== null && "ref" in v;
const isText = (v: Value | undefined): v is Text => typeof v === "object" && v !== null && "text" in v;

const TOKEN = /[\0\t\n\f\r ]*(?:(<<|>>|\[|\]|\()|\/([^\0\t\n\f\r ()<>[\]{}/%]*)|([+-]?(?:\d+\.?\d*|\.\d+)(?![\d.]))|<([0-9A-Fa-f\s]*)>|([A-Za-z'"][A-Za-z0-9*'"]*))/y;
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

function readText(source: string, from: number): { text: string; end: number } {
  let text = "";
  let depth = 1;
  for (let at = from; at < source.length; at++) {
    const c = source[at];
    if (c === "\\") {
      const octal = /^[0-7]{1,3}/.exec(source.slice(at + 1, at + 4));
      const next = source[at + 1];
      if (octal) text += String.fromCharCode(parseInt(octal[0], 8) & 255);
      else if (next !== "\n") text += ESCAPES[next] ?? next;
      at += octal ? octal[0].length : 1;
      continue;
    }
    depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (depth === 0) return { text, end: at + 1 };
    text += c;
  }
  return refuse(CANNOT_READ);
}

const hexText = (hex: string): string => (hex.replace(/\s/g, "").match(/../g) ?? []).map((b) => String.fromCharCode(parseInt(b, 16))).join("");

function dictOf(values: readonly Value[]): Dict {
  const dict: Dict = new Map();
  for (let i = 0; i < values.length; i += 2) {
    const key = values[i];
    if (!isName(key) || i + 1 >= values.length) return refuse(CANNOT_READ);
    dict.set(key.name, values[i + 1]);
  }
  return dict;
}

function readCommands(source: string, from: number, command: (name: string, values: Value[]) => boolean): number {
  const open: { values: Value[]; close: string }[] = [{ values: [], close: "" }];
  let at = from;
  for (;;) {
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(source);
    if (!token) {
      if (source.slice(at).trim() !== "" || open.length !== 1 || open[0].values.length > 0) refuse(CANNOT_READ);
      return source.length;
    }
    at = TOKEN.lastIndex;
    const [, sign, name, number, hex, word] = token;
    const top = open[open.length - 1];
    if (sign === "<<" || sign === "[") open.push({ values: [], close: sign === "[" ? "]" : ">>" });
    else if (sign === "(") {
      const { text, end } = readText(source, at);
      top.values.push({ text });
      at = end;
    } else if (sign !== undefined) {
      if (top.close !== sign) refuse(CANNOT_READ);
      open.pop();
      open[open.length - 1].values.push(sign === "]" ? top.values : dictOf(top.values));
    } else if (name !== undefined) top.values.push({ name });
    else if (number !== undefined) top.values.push(Number(number));
    else if (hex !== undefined) top.values.push({ text: hexText(hex) });
    else if (word === "R") {
      const [object, generation] = top.values.splice(-2);
      if (!isNumber(object) || generation !== 0) refuse(CANNOT_READ);
      else top.values.push({ ref: object });
    } else if (["true", "false", "null"].includes(word)) top.values.push(null);
    else {
      if (open.length !== 1) refuse(CANNOT_READ);
      if (command(word, top.values.splice(0))) return at;
    }
  }
}

const MAX_STREAM_BYTES = 64 * 1024 * 1024;

class PdfFile {
  private readonly source: string;
  private readonly places: number[];
  readonly root: Value;

  constructor(private readonly bytes: Uint8Array) {
    this.source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("latin1");
    const [, start] = must(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(this.source.slice(-64)));
    const table = must(/^xref\n0 (\d+)\n((?:\d{10} \d{5} [fn]\r\n)+)trailer/.exec(this.source.slice(Number(start))));
    this.places = table[2].trim().split("\r\n").map((line) => Number(line.slice(0, 10)));
    if (this.places.length !== Number(table[1])) refuse(CANNOT_READ);
    let trailer: Value = null;
    readCommands(this.source, Number(start) + table[0].length, (word, values) => { [trailer] = values; return word === "startxref"; });
    this.root = this.dict(trailer).get("Root") ?? null;
  }

  private object(number: number): { value: Value; end: number; hasStream: boolean } {
    const place = must(this.places[number]);
    const head = `${number} 0 obj`;
    if (number < 1 || !this.source.startsWith(head, place)) refuse(CANNOT_READ);
    let value: Value = null;
    let hasStream = false;
    const end = readCommands(this.source, place + head.length, (word, values) => {
      if ((word !== "endobj" && word !== "stream") || values.length !== 1) refuse(CANNOT_READ);
      [value] = values;
      hasStream = word === "stream";
      return true;
    });
    return { value, end, hasStream };
  }

  value(given: Value | undefined): Value {
    return isRef(given) ? this.object(given.ref).value : given ?? null;
  }

  dict(given: Value | undefined): Dict {
    const value = this.value(given);
    return value instanceof Map ? value : refuse(CANNOT_READ);
  }

  list(given: Value | undefined): Value[] {
    const value = this.value(given);
    return Array.isArray(value) ? value : refuse(CANNOT_READ);
  }

  stream(given: Value | undefined): { dict: Dict; text: string } {
    const { value, end, hasStream } = isRef(given) ? this.object(given.ref) : refuse(CANNOT_READ);
    const dict = this.dict(value);
    const length = dict.get("Length");
    const filter = dict.get("Filter");
    if (!hasStream || !isNumber(length) || this.source[end] !== "\n" || !/^\s*endstream/.test(this.source.slice(end + 1 + length, end + 21 + length))) return refuse(CANNOT_READ);
    const packed = this.bytes.subarray(end + 1, end + 1 + length);
    if (filter === undefined) return { dict, text: this.source.slice(end + 1, end + 1 + length) };
    if (!isName(filter) || filter.name !== "FlateDecode") return refuse(CANNOT_READ);
    return { dict, text: Buffer.from(inflateSync(packed, { maxOutputLength: MAX_STREAM_BYTES })).toString("latin1") };
  }
}

function checkKeys(what: string, dict: Dict, known: readonly string[]): void {
  const other = [...dict.keys()].find((key) => !known.includes(key));
  if (other !== undefined) refuse(`has a ${what} with "${other}", which no page of a book has`);
}

interface Font { name: string; textOf: ReadonlyMap<number, string>; widthOf(code: number): number; outlines: CffFont | null }

function readWidths(list: readonly Value[], fallback: number): (code: number) => number {
  const ranges: { first: number; last: number; width: number }[] = [];
  for (let i = 0; i < list.length;) {
    const [first, next, width] = list.slice(i, i + 3);
    if (!isNumber(first)) return refuse(CANNOT_READ);
    if (Array.isArray(next)) {
      next.forEach((w, k) => ranges.push({ first: first + k, last: first + k, width: isNumber(w) ? w : refuse(CANNOT_READ) }));
      i += 2;
    } else if (isNumber(next) && isNumber(width)) {
      ranges.push({ first, last: next, width });
      i += 3;
    } else return refuse(CANNOT_READ);
  }
  return (code) => ranges.find((r) => code >= r.first && code <= r.last)?.width ?? fallback;
}

function readFont(file: PdfFile, given: Value | undefined): Font {
  const font = file.dict(given);
  const base = font.get("BaseFont");
  const [own] = file.list(font.get("DescendantFonts"));
  const { text } = file.stream(font.get("ToUnicode"));
  const textOf = new Map<number, string>();
  for (const [, block] of text.matchAll(/beginbfchar([^]*?)endbfchar/g)) {
    for (const [, code, value] of block.matchAll(/<([0-9A-Fa-f]{4})>\s*<((?:[0-9A-Fa-f]{4})+)>/g)) textOf.set(parseInt(code, 16), (value.match(/.{4}/g) ?? []).map((c) => String.fromCharCode(parseInt(c, 16))).join(""));
  }
  if (/beginbfrange/.test(text)) refuse(CANNOT_READ);
  const widths = file.dict(own);
  const fallback = widths.get("DW");
  const name = isName(base) ? base.name.replace(/^[A-Z]{6}\+/, "") : refuse(CANNOT_READ);
  return { name, textOf, widthOf: readWidths(file.list(widths.get("W")), isNumber(fallback) ? fallback : refuse(CANNOT_READ)), outlines: name.startsWith(MATH_FONT) ? readOutlines(file, font, widths) : null };
}

// External (Typst 0.15.1 PDF export): embeds the math font as bare CID-keyed CFF (FontFile3, Identity-H) rather than a full OpenType container.
function readOutlines(file: PdfFile, font: Dict, own: Dict): CffFont {
  const encoding = font.get("Encoding");
  if (!isName(encoding) || encoding.name !== "Identity-H") return refuse("has a math font with an encoding that no book has");
  const descriptor = own.has("FontDescriptor") ? file.dict(own.get("FontDescriptor")) : refuse("has a math font that it does not embed");
  if (!descriptor.has("FontFile3")) return refuse("has a math font that it does not embed");
  const { dict, text } = file.stream(descriptor.get("FontFile3"));
  const kind = dict.get("Subtype");
  const bytes = new Uint8Array(Buffer.from(text, "latin1"));
  if (!isName(kind) || !["CIDFontType0C", "Type1C", "OpenType"].includes(kind.name)) return refuse("has a math font with outlines that no book has");
  const outlines = cffRead(() => readCff(kind.name === "OpenType" ? openTypeTable(bytes, "CFF ") ?? refuse("has a math font with no CFF outlines") : bytes));
  return { ...outlines, glyphOfCode: (code) => cffRead(() => outlines.glyphOfCode(code)) };
}

function cffRead<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof CffError) return refuse(error.message.replace(/^has a/, "has a math font with a"));
    throw error;
  }
}

interface Graphics { x: number; y: number; flipped: boolean; fill: number; stroke: number; width: number; dash: readonly number[]; font: Font | null; size: number }

const CLOSE = 0.001;

function rectOf(path: readonly (readonly [number, number])[], closed: boolean): Rect {
  const [xs, ys] = [path.map(([x]) => x), path.map(([, y]) => y)];
  const [x, y, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const corners = [[x, y], [r, y], [r, b], [x, b]];
  const is = (from: number, step: number) => path.every((p, i) => Math.abs(p[0] - corners[(from + step * i + 8) % 4][0]) < CLOSE && Math.abs(p[1] - corners[(from + step * i + 8) % 4][1]) < CLOSE);
  const isRect = closed && path.length === 4 && [0, 1, 2, 3].some((from) => is(from, 1) || is(from, -1));
  return isRect ? { x, y, w: r - x, h: b - y } : refuse("has a shape that is not a rectangle");
}

function roundRectOf(path: readonly (readonly [number, number])[], curves: readonly (readonly [number, number])[][], closed: boolean): { rect: Rect; radius: number } {
  const points = [...path, ...curves.flat()];
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [x, y, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const onEdge = ([px, py]: readonly [number, number]) => Math.min(Math.abs(px - x), Math.abs(px - r), Math.abs(py - y), Math.abs(py - b)) < CLOSE;
  const radii = curves.map(([from, , , to]) => [Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1])]);
  const [radius] = radii[0] ?? [Number.NaN];
  const [first, last] = [path[0], path[path.length - 1]];
  const ends = closed || (first !== undefined && Math.abs(first[0] - last[0]) < CLOSE && Math.abs(first[1] - last[1]) < CLOSE);
  const isRound = ends && curves.length === 4 && path.every(onEdge) && curves.every(([from, , , to]) => onEdge(from) && onEdge(to))
    && radii.every(([w, h]) => Math.abs(w - radius) < CLOSE && Math.abs(h - radius) < CLOSE) && radius > 0 && 2 * radius <= Math.min(r - x, b - y) + CLOSE
    && curves.every((curve) => isQuarterCircle(curve, { x, y, r, b }));
  return isRound ? { rect: { x, y, w: r - x, h: b - y }, radius } : refuse("has a shape that is not a rectangle");
}

const QUARTER = 0.5523;
function isQuarterCircle([from, c1, c2, to]: readonly (readonly [number, number])[], box: { x: number; y: number; r: number; b: number }): boolean {
  const radius = Math.abs(to[0] - from[0]);
  const along = (end: readonly [number, number], c: readonly [number, number], other: readonly [number, number]) => {
    const dx = c[0] - end[0], dy = c[1] - end[1];
    const onX = Math.abs(dy) < CLOSE, onY = Math.abs(dx) < CLOSE;
    if (onX === onY) return null;
    const d = onX ? dx : dy, toward = onX ? other[0] - end[0] : other[1] - end[1];
    return Math.sign(d) === Math.sign(toward) && Math.abs(Math.abs(d) / radius - QUARTER) < 0.01 ? (onX ? "x" : "y") : null;
  };
  const edge = ([px, py]: readonly [number, number]) => (Math.abs(py - box.y) < CLOSE || Math.abs(py - box.b) < CLOSE ? "x" : Math.abs(px - box.x) < CLOSE || Math.abs(px - box.r) < CLOSE ? "y" : null);
  const a = along(from, c1, to), b = along(to, c2, from);
  return a !== null && b !== null && a !== b && a === edge(from) && b === edge(to);
}

const IGNORED = new Set(["BMC", "BDC", "EMC"]);
const BETWEEN = new Set(["q", "Q", "cm", "cs", "CS", "scn", "SCN", "w", "d", "M", "BT", "ET", "Tr", "Tf", "Tm", "Tj", "TJ", "BMC", "BDC", "EMC"]);

const KERNING = { least: -33, most: 301 };

const TRACKING = new Map<string, number[]>();
for (const { font, size, tracking } of Object.values(TYPE_ROLES)) {
  const key = `${font}:${size}`;
  const offsets = TRACKING.get(key) ?? [];
  offsets.push(1000 * tracking / size);
  TRACKING.set(key, offsets);
}

function readDrawing(content: string, height: number, fonts: ReadonlyMap<string, Font>, greys: ReadonlySet<string>): PdfInk[] {
  const ink: PdfInk[] = [];
  let now: Graphics = { x: 0, y: 0, flipped: false, fill: 0, stroke: 0, width: 1, dash: [], font: null, size: 0 };
  const saved: Graphics[] = [];
  let path: [number, number][] = [];
  let curves: [number, number][][] = [];
  let closed = false;
  let text: { placed: boolean; dx: number; dy: number } | null = null;
  const point = (x: number, y: number): [number, number] => [now.x + x, height - (now.y + (now.flipped ? -y : y))];
  const shape = (): { rect: Rect; radius: number } => {
    const corners = path.map(([x, y]) => point(x, y));
    const found = curves.length > 0 ? roundRectOf(corners, curves.map((curve) => curve.map(([x, y]) => point(x, y))), closed) : { rect: rectOf(corners, closed), radius: 0 };
    path = [];
    curves = [];
    closed = false;
    return found;
  };
  const write = (parts: readonly Value[]) => {
    const font = text ? now.font ?? refuse("has a font that it does not name") : refuse(CANNOT_READ);
    if (!text?.placed || !now.flipped) return refuse(TURNED);
    const offsets = TRACKING.get(`${font.name}:${now.size}`) ?? [0];
    let written = "";
    let width = 0;
    let move = 0;
    let glyphs = 0;
    const [x, y] = point(text.dx, text.dy);
    const paint: (GlyphPaint | null)[] = [];
    const prints: string[] = [];
    for (const part of parts) {
      if (isNumber(part)) {
        move -= part;
        continue;
      }
      if (!isText(part) || part.text.length % 2 !== 0) return refuse(CANNOT_READ);
      if (part.text === "") continue;
      if (glyphs === 0 && move !== 0) return refuse("moves the start of a text");
      if (glyphs > 0 && !offsets.some((offset) => -move + offset >= KERNING.least && -move + offset <= KERNING.most)) return refuse(`moves a letter ${-move} thousandths of its size, which no font of a book does`);
      width += move;
      move = 0;
      glyphs += part.text.length / 2;
      for (let i = 0; i < part.text.length; i += 2) {
        const code = part.text.charCodeAt(i) * 256 + part.text.charCodeAt(i + 1);
        written += font.textOf.get(code) ?? (font.name.startsWith(MATH_FONT) ? UNNAMED : refuse("has a character that it does not name"));
        if (font.outlines) {
          const glyph = font.outlines.glyphOfCode(code) ?? refuse("has a glyph that its math font does not draw");
          const scale = now.size / font.outlines.unitsPerEm;
          const left = x + (width * now.size) / 1000;
          const box = glyph.bounds;
          paint.push(box && { top: y - box.yMax * scale, bottom: y - box.yMin * scale, left: left + box.xMin * scale, right: left + box.xMax * scale });
          prints.push(glyph.print);
        }
        width += font.widthOf(code);
      }
    }
    if (move !== 0) return refuse("moves the end of a text");
    if (written.trim() !== "") ink.push({ kind: "text", x, y, w: (width * now.size) / 1000, glyphs, text: written, size: now.size, font: font.name, grey: now.fill, ...(font.outlines ? { paint, prints } : {}) });
    text.placed = false;
  };
  const TURNED = "turns, tilts or scales what it draws";
  const upright = (v: readonly number[]) => v.length === 6 && v[0] === 1 && v[1] === 0 && v[2] === 0 && v[3] === -1;

  readCommands(content, 0, (name, values) => {
    const numbers = values.filter(isNumber);
    const [first] = values;
    if (path.length > 0 && BETWEEN.has(name)) refuse("has a shape that is not painted at once");
    const unknown = () => refuse(`has the drawing command "${name}"${numbers.length > 0 && name === "Tr" ? ` with ${numbers.join(" ")}` : ""}, which no page of a book has`);
    const count = (n: number) => { if (numbers.length !== n || values.length !== n) refuse(CANNOT_READ); };
    const colour = () => (numbers.length === 1 && values.length === 1 ? numbers[0] : refuse("has a colour that is not a grey"));
    switch (name) {
      case "q": saved.push({ ...now }); break;
      case "Q": now = must(saved.pop()); break;
      case "cm": {
        if (now.flipped || !upright(numbers)) refuse(TURNED);
        now = { ...now, x: now.x + numbers[4], y: now.y + numbers[5], flipped: true };
        break;
      }
      case "cs": case "CS":
        if (!isName(first) || !greys.has(first.name)) refuse("has a colour that is not a grey");
        if (name === "cs") now.fill = 0;
        else now.stroke = 0;
        break;
      case "scn": now.fill = colour(); break;
      case "SCN": now.stroke = colour(); break;
      case "w": count(1); [now.width] = numbers; break;
      case "d": {
        const lengths = Array.isArray(first) && first.every(isNumber) ? first : refuse(CANNOT_READ);
        if (values.length !== 2 || values[1] !== 0) refuse("moves the start of the dashes of an outline");
        now.dash = lengths;
        break;
      }
      case "M": count(1); if (!(numbers[0] > Math.SQRT2)) refuse("cuts the corners of its outlines"); break;
      case "m": count(2); if (path.length > 0) refuse("has a shape that is not a rectangle"); path = [[numbers[0], numbers[1]]]; break;
      case "l": count(2); path.push([numbers[0], numbers[1]]); break;
      case "c": {
        count(6);
        const from = path[path.length - 1] ?? refuse("has a shape that is not a rectangle");
        const end: [number, number] = [numbers[4], numbers[5]];
        curves.push([from, [numbers[0], numbers[1]], [numbers[2], numbers[3]], end]);
        path.push(end);
        break;
      }
      case "h": closed = true; break;
      case "f": ink.push({ kind: "fill", ...shape(), grey: now.fill }); break;
      case "S": {
        if (path.length === 2 && !closed && curves.length === 0) {
          if (now.dash.length > 0) refuse("draws a dashed line, and only an outline may have dashes");
          const [from, to] = path.map(([x, y]) => point(x, y));
          path = [];
          ink.push({ kind: "line", from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] }, grey: now.stroke, width: now.width });
        } else ink.push({ kind: "outline", ...shape(), grey: now.stroke, width: now.width, dash: now.dash });
        break;
      }
      case "BT": text = { placed: false, dx: 0, dy: 0 }; break;
      case "ET": text = null; break;
      case "Tr": if (numbers[0] !== 0) unknown(); break;
      case "Tf":
        now.font = (isName(first) ? fonts.get(first.name) : undefined) ?? refuse("has a font that it does not name");
        now.size = must(numbers[0]);
        break;
      case "Tm": {
        if (!text || !upright(numbers)) refuse(TURNED);
        else text = { placed: true, dx: numbers[4], dy: numbers[5] };
        break;
      }
      case "Tj": write(values); break;
      case "TJ": write(Array.isArray(first) ? first : refuse(CANNOT_READ)); break;
      default: if (!IGNORED.has(name)) unknown();
    }
    return false;
  });
  return ink;
}

function readPage(file: PdfFile, page: Dict, fontsByRef: Map<number, Font>): PdfPage {
  checkKeys("page", page, ["Type", "Resources", "MediaBox", "StructParents", "Parent", "Contents", "Tabs"]);
  const box = file.list(page.get("MediaBox"));
  const [x, y, w, h] = box;
  if (box.length !== 4 || x !== 0 || y !== 0 || !isNumber(w) || !isNumber(h)) return refuse(CANNOT_READ);
  const resources = file.dict(page.get("Resources"));
  const part = (key: string) => (resources.has(key) ? file.dict(resources.get(key)) : new Map<string, Value>());
  const greys = new Set<string>();
  for (const [name, value] of part("ColorSpace")) {
    const [kind, profile] = file.list(value);
    if (isName(kind) && kind.name === "ICCBased" && file.stream(profile).dict.get("N") === 1) greys.add(name);
  }
  const fonts = new Map<string, Font>();
  for (const [name, value] of part("Font")) {
    const ref = isRef(value) ? value.ref : undefined;
    let font = ref === undefined ? undefined : fontsByRef.get(ref);
    if (!font) {
      font = readFont(file, value);
      if (ref !== undefined) fontsByRef.set(ref, font);
    }
    fonts.set(name, font);
  }
  return { size: { w, h }, ink: readDrawing(file.stream(page.get("Contents")).text, h, fonts, greys) };
}

const MAX_DEPTH = 20;

function pageNodes(file: PdfFile, given: Value | undefined, seen: Set<number>, depth = 0): Dict[] {
  if (!isRef(given)) return refuse(CANNOT_READ);
  if (seen.has(given.ref)) return refuse("names a page more than one time");
  seen.add(given.ref);
  const node = file.dict(given);
  const type = node.get("Type");
  if (!isName(type) || depth > MAX_DEPTH) return refuse(CANNOT_READ);
  if (type.name === "Page") return [node];
  checkKeys("list of pages", node, ["Type", "Count", "Kids", "Parent"]);
  return file.list(node.get("Kids")).flatMap((kid) => pageNodes(file, kid, seen, depth + 1));
}

export function readPdf(pdf: Uint8Array): PdfPage[] | string {
  try {
    const file = new PdfFile(pdf);
    const catalog = file.dict(file.root);
    checkKeys("catalog", catalog, ["Type", "Pages", "Metadata", "Lang", "StructTreeRoot", "MarkInfo", "ViewerPreferences"]);
    const fontsByRef = new Map<number, Font>();
    return pageNodes(file, catalog.get("Pages"), new Set()).map((page) => readPage(file, page, fontsByRef));
  } catch (error) {
    return error instanceof Refused ? error.message : CANNOT_READ;
  }
}
