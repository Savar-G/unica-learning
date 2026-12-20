// External (Typst 0.15.1): emits PDF math primitives in fixed draw order (fraction: top, bottom, bar; root: index, sign, bar, radicand; script: base, sup, sub).
import { isAssembly, SUPERSCRIPT_DROP_MAX, TALL_SIGNS } from "./math-glyphs";
import { UNNAMED, type PdfInk } from "./pdf-file";
import { EPSILON } from "./rects";
import { notationText, SIGNS, type Notation, type Sign } from "../notation";

export const BAR = "bar";

const DRAWN_SIGN: Partial<Record<Sign, string>> = { "·": "⋅" };

const SIGN_MARKS: ReadonlySet<string> = new Set(SIGNS.map((sign) => DRAWN_SIGN[sign] ?? sign));
// External (STIX Two Math / Typst): vertically centers operators on the OpenType math axis rather than the baseline.
const AXIS = 0.258;

export const inkLine = ({ text, y, size }: { text: string; y: number; size: number }): number => (isSign(text) ? y - AXIS * size : y);
const isSign = (text: string) => [...text].every((c) => SIGN_MARKS.has(c));

const ITALIC = /^[\u{1D434}-\u{1D467}\u{1D6E2}-\u{1D71B}\u{210E}]$/u;

const plain = (text: string): string[] => [...text].filter((c) => c.trim() !== "").map((c) => (ITALIC.test(c) ? c.normalize("NFKC") : c));

type Place =
  | { kind: "fraction"; part: "top" | "bottom" | "bar" }
  | { kind: "root"; part: "index" | "sign" | "bar" | "under" }
  | { kind: "power"; part: "base" | "exponent" }
  | { kind: "limit"; part: "all" }
  | { kind: "integral"; part: "all"; bounded: boolean };
type Part = Place & { node: number; text: string };
interface Mark { mark: string; in: readonly Part[]; style: MathStyle; pair?: number; afterSign?: Mark }

const FRACTION_SIGNS: ReadonlySet<string> = new Set(["+", "−", "±"]);

export type MathStyle = 0 | 1 | 2 | 3;
export const DISPLAY: MathStyle = 0;
export const TEXT: MathStyle = 1;
// External (STIX Two Math / Typst 0.15.1): OpenType MATH table defines ScriptPercentScaleDown = 70% and ScriptScriptPercentScaleDown = 55%.
const STYLE_SCALE: Readonly<Record<MathStyle, number>> = { 0: 1, 1: 1, 2: 0.7, 3: 0.55 };
const fractionStyle = (style: MathStyle): MathStyle => (style === 0 ? 1 : style === 1 ? 2 : 3);
const scriptStyle = (style: MathStyle): MathStyle => (style <= 1 ? 2 : 3);
const INDEX_STYLE: MathStyle = 3;

function marksOf(n: Notation, around: readonly Part[], style: MathStyle, count = { nodes: 0, pairs: 0 }): Mark[] {
  const within = (at: readonly Part[], as: MathStyle, ...parts: (Notation | string | null)[]) => parts.flatMap((p) => (p === null ? [] : typeof p === "string" ? plain(p).map((mark) => ({ mark, in: at, style: as })) : marksOf(p, at, as, count)));
  const all = (...parts: (Notation | string | null)[]): Mark[] => within(around, style, ...parts);
  const enclosed = (open: string, close: string, ...body: (Notation | string)[]): Mark[] => {
    const pair = count.pairs++;
    return [{ mark: open, in: around, style, pair }, ...all(...body), { mark: close, in: around, style, pair }];
  };
  const parts = () => {
    const node = count.nodes++;
    return (place: Place): Part[] => [...around, { ...place, node, text: notationText(n) }];
  };
  const stacked = (top: Notation, bottom: Notation): Mark[] => {
    const of = parts();
    const smaller = fractionStyle(style);
    return [...marksOf(top, of({ kind: "fraction", part: "top" }), smaller, count), ...marksOf(bottom, of({ kind: "fraction", part: "bottom" }), smaller, count), { mark: BAR, in: of({ kind: "fraction", part: "bar" }), style }];
  };
  switch (n.kind) {
    case "num": return all(n.text);
    case "var": return all(n.name);
    case "sign": return all(DRAWN_SIGN[n.sign] ?? n.sign);
    case "row": {
      const marks: Mark[] = [];
      for (const [index, item] of n.items.entries()) {
        const next = all(item);
        const previous = n.items[index - 1];
        if (item.kind === "frac" && item.form === "stacked" && previous?.kind === "sign" && FRACTION_SIGNS.has(previous.sign)) {
          next[next.length - 1].afterSign = marks[marks.length - 1];
        }
        marks.push(...next);
      }
      return marks;
    }
    case "group": return enclosed("(", ")", n.body);
    case "frac": return n.form === "inline" ? all(n.num, "/", n.den) : stacked(n.num, n.den);
    case "mixed": return n.form === "inline" ? all(n.whole, n.num, "/", n.den) : [...all(n.whole), ...stacked(n.num, n.den)];
    case "power": {
      const of = parts();
      return [...marksOf(n.base, of({ kind: "power", part: "base" }), style, count), ...marksOf(n.exponent, of({ kind: "power", part: "exponent" }), scriptStyle(style), count)];
    }
    case "root": {
      const of = parts();
      return [...within(of({ kind: "root", part: "index" }), INDEX_STYLE, n.index), ...within(of({ kind: "root", part: "sign" }), style, "√"), { mark: BAR, in: of({ kind: "root", part: "bar" }), style }, ...marksOf(n.radicand, of({ kind: "root", part: "under" }), style, count)];
    }
    case "abs": return enclosed("|", "|", n.body);
    case "apply": return [...all(n.name), ...enclosed("(", ")", ...n.args.flatMap((arg, i) => (i === 0 ? [arg] : [",", arg])))];
    case "limit": {
      const at = parts()({ kind: "limit", part: "all" });
      return [...within(at, style, "lim"), ...within(at, scriptStyle(style), n.variable, "→", n.to), ...all(n.body)];
    }
    case "integral": {
      const at = parts()({ kind: "integral", part: "all", bounded: n.lower !== null });
      return [...within(at, style, "∫"), ...within(at, scriptStyle(style), n.upper, n.lower), ...all(n.body, "d", n.variable)];
    }
  }
}

export const notationMarks = (n: Notation): string[] => marksOf(n, [], DISPLAY).map((m) => m.mark);

const PIECES = new Set(["|", "(", ")", "√"]);
type TextInk = Extract<PdfInk, { kind: "text" }>;

// External (Typst 0.15.1 PDF export): draws multi-piece tall delimiters bottom-up and emits a ToUnicode entry only for the first piece.
function isPiece(sign: TextInk, before: TextInk, ink: TextInk): boolean {
  const column = ink.glyphs === 1 && Math.abs(ink.x - sign.x) <= EPSILON && ink.size === sign.size && Math.abs(ink.w - sign.w) <= EPSILON && ink.font === sign.font;
  const above = before.y - ink.y > 0 && before.y - ink.y < 2 * ink.size;
  return column && above && (ink.text === sign.text || ink.text === UNNAMED);
}

interface Drawn { mark: string; inks: PdfInk[] }

function drawnOf(inks: readonly PdfInk[]): Drawn[] {
  const marks: Drawn[] = [];
  let sign: { first: TextInk; last: TextInk; mark: Drawn } | null = null;
  for (const ink of inks) {
    if (ink.kind === "text" && sign && isPiece(sign.first, sign.last, ink)) {
      sign.last = ink;
      sign.mark.inks.push(ink);
      continue;
    }
    const before = marks.length;
    if (ink.kind === "line") marks.push({ mark: BAR, inks: [ink] });
    else if (ink.kind === "text") marks.push(...plain(ink.text).map((mark) => ({ mark, inks: [ink] })));
    sign = ink.kind === "text" && ink.glyphs === 1 && PIECES.has(ink.text) && marks.length === before + 1 ? { first: ink, last: ink, mark: marks[before] } : null;
  }
  return marks;
}

export const drawnMarks = (inks: readonly PdfInk[]): string[] => drawnOf(inks).map((m) => m.mark);

export function showMarks(marks: readonly string[]): string {
  const parts = marks.map((m) => (m === BAR ? "a bar" : `"${m}"`));
  if (parts.length === 0) return "nothing";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const ROOM = 0.01;
const SIGN_FRACTION_GAP = 0.15;
const FRACTION_SIGN_RIGHT_BEARING = 0.062;
const POWER_RISE = 0.03;
// External (Typst 0.15.1): adds 0.1 * size horizontal padding around stacked fractions and small overhangs after exponents.
const BAR_REACH = 0.3;
// External (Typst 0.15.1): sizes tall brackets to 2 * max_reach - 0.1 * size around the math axis and glyph outlines sit 0.001 * size inside advance.
const REACH = 0.1;
// External (STIX Two Math / Typst 0.15.1): draws fraction and radical bars at 0.068 of enclosing math size (up to 0.124 relative to 55%-scaled script-script children).
const BAR_WEIGHT = 0.034;
const BAR_HEAVY = 0.136;
const UNDER_BAR = 0.3;
// External (Typst 0.15.1): positions fraction and radical parts by ink bounding box rather than baseline.
const SIGN_CLEAR = 0.09;
const INDEX_LEFT = 0.2;
const INDEX_RISE = 0.15;

function paintOf(ink: PdfInk): { tops: number[]; bottoms: number[] } {
  if (ink.kind === "line") return { tops: [Math.min(ink.from.y, ink.to.y) - ink.width / 2], bottoms: [Math.max(ink.from.y, ink.to.y) + ink.width / 2] };
  const glyphs = ink.kind === "text" ? (ink.paint ?? []).filter((p) => p !== null) : [];
  return { tops: glyphs.map((p) => p.top), bottoms: glyphs.map((p) => p.bottom) };
}

function placeOf(inks: readonly PdfInk[]): { ys: number[]; lines: number[]; xs: number[]; tops: number[]; bottoms: number[]; size: number; width: number; sign: boolean; pieces: number } {
  const each = inks.map((ink) => ({ ...paintOf(ink), ...(ink.kind === "line" ? { ys: [ink.from.y, ink.to.y], lines: [ink.from.y, ink.to.y], xs: [ink.from.x, ink.to.x], size: 0, width: ink.width, sign: false } : ink.kind === "text" ? { ys: [ink.y], lines: [inkLine(ink)], xs: [ink.x, ink.x + ink.w], size: ink.size, width: Infinity, sign: isSign(ink.text) } : { ys: [], lines: [], xs: [], size: 0, width: Infinity, sign: false }) }));
  return { ys: each.flatMap((p) => p.ys), lines: each.flatMap((p) => p.lines), xs: each.flatMap((p) => p.xs), tops: each.flatMap((p) => p.tops), bottoms: each.flatMap((p) => p.bottoms), size: Math.max(0, ...each.map((p) => p.size)), width: Math.min(...each.map((p) => p.width)), sign: each.length > 0 && each.every((p) => p.sign), pieces: inks.length };
}

type Placed = ReturnType<typeof placeOf>;
type Parted = ({ name: string; part: Part["part"]; line?: number; baseline?: number; frame: boolean } & Placed)[];
const leftOf = (marks: readonly Placed[]) => Math.min(...marks.flatMap((m) => m.xs));
const topOf = (marks: readonly Placed[]) => Math.min(...marks.flatMap((m) => m.tops));
const bottomOf = (marks: readonly Placed[]) => Math.max(...marks.flatMap((m) => m.bottoms));
const rightOf = (marks: readonly Placed[]) => Math.max(...marks.flatMap((m) => m.xs));
const sizeOf = (marks: readonly Placed[]) => Math.max(0, ...marks.map((m) => m.size));

function signedFractionProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  const signs = new Map<Mark, Placed>();
  for (const [index, mark] of asked.entries()) {
    if (FRACTION_SIGNS.has(mark.mark)) signs.set(mark, placeOf(drawn[index].inks));
    const preceding = mark.afterSign;
    if (!preceding) continue;
    const sign = signs.get(preceding);
    if (!sign) continue;
    const bar = placeOf(drawn[index].inks);
    const gap = leftOf([bar]) - rightOf([sign]) + FRACTION_SIGN_RIGHT_BEARING * sign.size;
    if (gap + ROOM < SIGN_FRACTION_GAP * sign.size) {
      return `with "${preceding.mark}" too close to the bar of the fraction "${mark.in.at(-1)?.text}"`;
    }
  }
  return null;
}
const highOf = (m: Placed) => Math.min(...m.lines) - (m.width === Infinity ? 0 : m.width / 2);
const lowOf = (m: Placed) => Math.max(...m.lines) + (m.width === Infinity ? 0 : m.width / 2);
const clearOf = (m: Placed, under: boolean) => (m.width !== Infinity ? 0 : m.sign ? SIGN_CLEAR * m.size : under ? UNDER_BAR * m.size : 0);

function barProblem(kind: "fraction" | "root", text: string, marks: Parted): string | null {
  const bar = marks.find((m) => m.part === "bar");
  if (!bar) return null;
  const node = `the ${kind} "${text}"`;
  if (Math.abs(bar.ys[0] - bar.ys[1]) > ROOM) return `with the bar of ${node} not level`;
  const size = sizeOf(marks);
  if (bar.width < BAR_WEIGHT * size) return `with the bar of ${node} too thin`;
  if (bar.width > BAR_HEAVY * size) return `with the bar of ${node} too thick`;
  const [above, below, left, right] = [highOf(bar), lowOf(bar), leftOf([bar]), rightOf([bar])];
  const parts = marks.filter((m) => m.part === "top" || m.part === "bottom" || m.part === "under");
  for (const m of parts) {
    if (m.part === "top" ? lowOf(m) + clearOf(m, false) >= above : highOf(m) - clearOf(m, true) <= below) return `with ${m.name} of ${node} on the wrong side of its bar`;
    if (m.part === "top" ? bottomOf([m]) > above + ROOM : topOf([m]) < below - ROOM) return `with ${m.name} of ${node} painted over its bar`;
    if (!m.xs.every((x) => x >= left - ROOM && x <= right + ROOM)) return `with the bar of ${node} too short to reach across ${m.name}`;
  }
  const sign = marks.filter((m) => m.part === "sign");
  if (kind === "root" && Math.abs(left - rightOf(sign)) > ROOM) return `with the bar of ${node} not starting at its sign`;
  const reach = REACH * sizeOf(sign) + ROOM;
  if (kind === "root" && sign.some((m) => m.pieces > 1) && (topOf(sign) > above + reach || bottomOf(sign) < bottomOf(parts) - reach)) return `with the sign of ${node} not reaching from its bar past what is under it`;
  if (right > rightOf(parts) + BAR_REACH * size || (kind === "fraction" && left < leftOf(parts) - BAR_REACH * size)) return `with the bar of ${node} too long`;
  const index = marks.filter((m) => m.part === "index");
  if (index.length > 0 && (rightOf(index) > rightOf(sign) - INDEX_LEFT * sizeOf(sign) || Math.max(...index.flatMap((m) => m.lines)) > Math.max(...parts.flatMap((m) => m.ys)) - INDEX_RISE * sizeOf(sign))) return `with the index of ${node} not above the left of its sign`;
  return null;
}

// External (Typst 0.15.1 / STIX Two Math): applies SuperscriptBaselineDropMax only to non-text-like frame bases.
function powerProblem(text: string, marks: Parted): string | null {
  const [bases, exponents] = [marks.filter((m) => m.part === "base"), marks.filter((m) => m.part === "exponent")];
  const [line, size] = [Math.max(...bases.flatMap((m) => m.ys)), sizeOf(bases)];
  const low = exponents.find((m) => !m.lines.every((y) => y <= line - POWER_RISE * size));
  if (low) return `with ${low.name} of the power "${text}" not above the line of its base`;
  const letters = exponents.filter((m) => m.baseline !== undefined).map((m) => m.baseline ?? 0);
  if (bases.some((m) => m.frame) && letters.length > 0 && Math.min(...letters) > topOf(bases) + SUPERSCRIPT_DROP_MAX * size + ROOM) return `with the exponent of the power "${text}" dropped below the top of its base`;
  return leftOf(exponents) < rightOf(bases) - ROOM ? `with the exponent of the power "${text}" not to the right of its base` : null;
}

type Item = { name: string; node?: number; line?: number } & Placed;
type BaseLine = { line: number; size: number };

function orderProblem(asked: readonly Mark[], drawn: readonly Drawn[], bases: ReadonlyMap<number, BaseLine>): string | null {
  const runs = new Map<string, { where: string; items: Map<string, Item> }>();
  const texts = new Map<PdfInk, number>();
  asked.forEach((mark, i) => {
    const place = placeOf(drawn[i].inks);
    const ink = drawn[i].inks[0];
    if (!texts.has(ink)) texts.set(ink, texts.size);
    [null, ...mark.in].forEach((part, j) => {
      if (part && (part.part === "bar" || part.part === "sign" || part.part === "all")) return;
      const child = mark.in[j];
      const key = part ? `${part.node} ${part.part}` : "";
      const run = runs.get(key) ?? { where: part ? ` in the ${part.kind} "${part.text}"` : "", items: new Map<string, Item>() };
      runs.set(key, run);
      const [id, name] = child ? [`node ${child.node}`, child.text] : [`text ${texts.get(ink)}`, mark.mark];
      const item = run.items.get(id);
      const line = child || !onLine(mark.mark, drawn[i].inks) ? undefined : place.ys[0];
      run.items.set(id, { ...place, name: item && !child ? item.name + name : name, node: child?.node, line: item && item.line !== line ? undefined : line, xs: [...(item?.xs ?? []), ...place.xs], size: Math.max(item?.size ?? 0, place.size) });
    });
  });
  for (const { where, items } of runs.values()) {
    const all = [...items.values()];
    for (let k = 1; k < all.length; k++) {
      const [before, after] = [all[k - 1], all[k]];
      if (leftOf([after]) < rightOf([before]) - ROOM) return `with "${after.name}" not to the right of "${before.name}"${where}`;
    }
    for (let k = 0; k < all.length; k++) {
      const base = bases.get(all[k].node ?? -1);
      const beside = base && [all[k - 1], all[k + 1]].find((b) => b?.line !== undefined && (Math.abs(b.line - base.line) > ROOM || Math.abs(b.size - base.size) > ROOM));
      if (beside) return `with "${beside.name}" not on the line of the power "${all[k].name}"${where}`;
    }
  }
  return null;
}

const isFrame = (part: Part) => part.kind === "fraction" || part.kind === "root" || part.kind === "power" || part.kind === "limit" || (part.kind === "integral" && part.bounded);

function isExtended(mark: string, inks: readonly PdfInk[]): boolean {
  if (!isTallSign(mark)) return false;
  const [ink] = inks;
  return inks.length > 1 || (ink?.kind === "text" && ink.glyphs === 1 && ink.prints !== undefined && TALL_SIGNS[mark].variants.includes(ink.prints[0]));
}

const onLine = (mark: string, inks: readonly PdfInk[]) => mark !== BAR && !PIECES.has(mark) && inks.length === 1;

function onBaseline({ mark, pair }: Mark, inks: readonly PdfInk[]): boolean {
  return onLine(mark, inks) ||
    (inks.length === 1 && pair === undefined && (mark === "(" || mark === ")") && !isExtended(mark, inks));
}

function placeProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  const nodes = new Map<number, { kind: Place["kind"]; text: string; marks: Parted }>();
  asked.forEach((mark, i) => {
    const place = placeOf(drawn[i].inks);
    mark.in.forEach((part, k) => {
      const node = nodes.get(part.node) ?? { kind: part.kind, text: part.text, marks: [] };
      const line = k === mark.in.length - 1 && onLine(mark.mark, drawn[i].inks) ? place.ys[0] : undefined;
      const frame = mark.in.slice(k + 1).some(isFrame) || isExtended(mark.mark, drawn[i].inks);
      node.marks.push({ name: mark.mark === BAR ? "a bar" : `"${mark.mark}"`, part: part.part, line, baseline: onBaseline(mark, drawn[i].inks) ? place.ys[0] : undefined, frame, ...place });
      nodes.set(part.node, node);
    });
  });
  const bases = new Map<number, BaseLine>();
  for (const [number, { kind, text, marks }] of nodes) {
    const problem = kind === "power" ? powerProblem(text, marks) : kind === "fraction" || kind === "root" ? barProblem(kind, text, marks) : null;
    if (problem) return problem;
    const base = marks.find((m) => m.part === "base" && m.line !== undefined);
    if (kind === "power" && base?.line !== undefined) bases.set(number, { line: base.line, size: base.size });
  }
  return orderProblem(asked, drawn, bases);
}

export function notationProblem(notation: Notation, inks: readonly PdfInk[], { size, style }: { size: number; style: MathStyle }): string | null {
  const [asked, drawn] = [marksOf(notation, [], style), drawnOf(inks)];
  if (drawn.map((m) => m.mark).join("\n") !== asked.map((m) => m.mark).join("\n")) return `as ${showMarks(drawn.map((m) => m.mark))} and it must draw ${showMarks(asked.map((m) => m.mark))}`;
  return sizeProblem(asked, drawn, size) ?? signedFractionProblem(asked, drawn)
    ?? placeProblem(asked, drawn) ?? signProblem(asked, drawn);
}

function signProblem(asked: readonly Mark[], drawn: readonly Drawn[]): string | null {
  for (const { mark, inks } of drawn) {
    if (!isTallSign(mark)) continue;
    const prints = inks.map((ink) => (ink.kind === "text" && ink.glyphs === 1 ? ink.prints?.[0] : undefined));
    const sign = TALL_SIGNS[mark];
    if (inks.length === 1 && prints[0] !== undefined && sign.parts.some((p) => p.print === prints[0]) && !sign.variants.includes(prints[0])) return `with the pieces of "${mark}" not the parts of that sign`;
    if (inks.length < 2) continue;
    if (!prints.every((p) => p !== undefined) || !isAssembly(sign, prints)) return `with the pieces of "${mark}" not the parts of that sign`;
    const places = inks.map((ink) => placeOf([ink]));
    const gap = places.findIndex((p, k) => k > 0 && bottomOf([p]) < topOf([places[k - 1]]) - ROOM);
    if (gap > 0) return `with a gap between pieces ${gap} and ${gap + 1} of "${mark}"`;
  }
  const pairs = new Map<number, number[]>();
  asked.forEach((m, i) => { if (m.pair !== undefined) pairs.set(m.pair, [...(pairs.get(m.pair) ?? []), i]); });
  for (const [open, close] of pairs.values()) {
    const [a, b] = [placeOf(drawn[open].inks), placeOf(drawn[close].inks)];
    const names = `"${asked[open].mark}" and "${asked[close].mark}"`;
    if (Math.abs(topOf([a]) - topOf([b])) > ROOM || Math.abs(bottomOf([a]) - bottomOf([b])) > ROOM) return `with ${names} not of one height`;
    const body = drawn.slice(open + 1, close).map((d) => placeOf(d.inks));
    const reach = REACH * a.size + ROOM;
    if (body.length > 0 && (topOf([a]) > topOf(body) + reach || bottomOf([a]) < bottomOf(body) - reach)) return `with ${names} shorter than what is between them`;
  }
  return null;
}

const isTallSign = (mark: string): mark is keyof typeof TALL_SIGNS => mark in TALL_SIGNS;

// External (Typst 0.15.1 PDF export): serializes PDF font sizes as 32-bit floats, introducing up to ~1e-6 pt drift.
const SIZE_ROOM = 0.001;

function sizeProblem(asked: readonly Mark[], drawn: readonly Drawn[], size: number): string | null {
  for (const [i, { mark, style }] of asked.entries()) {
    const wanted = size * STYLE_SCALE[style];
    const wrong = drawn[i].inks.find((ink) => ink.kind === "text" && !(Math.abs(ink.size - wanted) <= SIZE_ROOM));
    if (wrong?.kind === "text") return `with "${mark}" in ${Math.round(wrong.size * 100) / 100} points where it must be ${Math.round(wanted * 100) / 100}`;
  }
  return null;
}
