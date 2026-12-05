import fc from "fast-check";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFit } from "./checks/fit";
import { checkImages, checkItemImage } from "./checks/images";
import { checkPdf } from "./checks/pdf";
import { readPdf } from "./checks/pdf-file";
import { placeTexts } from "./checks/texts";
import { notationToken, wordToken, type PageModel, type Region } from "./contract";
import { fillNotation, NOTATION_LIMITS, notationText, readNotation, SIGNS, type Notation } from "./notation";
import type { Renderer } from "./renderer";
import { EVERY_NOTATION, framePage, notationSheet, notationSlot, STORY_RECT, storySlot } from "./testing/notation-sheet";
import { quickRenderer, skipTypstTests, testAssets } from "./testing/typst";

const read = (raw: unknown) => readNotation(JSON.parse(JSON.stringify(raw)));
const num = (text: string) => ({ kind: "num", text }) as const;
const x = { kind: "var", name: "x" } as const;

/** Any notation that the reader accepts, of a size that keeps within its limits. */
const anyNotation: fc.Arbitrary<Notation> = fc.letrec<{ node: Notation; atom: Notation }>((tie) => ({
  atom: fc.oneof(
    fc.stringMatching(/^\d{1,3}(\.\d{1,2})?$/).map(num),
    fc.constantFrom("x", "y", "n", "θ").map((name) => ({ kind: "var", name }) as const),
    tie("node").map((body) => ({ kind: "group", body }) as const),
  ),
  node: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    tie("atom"),
    fc.tuple(tie("atom"), fc.constantFrom(...SIGNS), tie("atom")).map(([a, sign, b]): Notation => ({ kind: "row", items: [a, { kind: "sign", sign }, b] })),
    fc.tuple(tie("node"), tie("node")).map(([n, d]) => ({ kind: "frac", form: "stacked", num: n, den: d }) as const),
    fc.tuple(tie("atom"), tie("atom")).map(([n, d]) => ({ kind: "frac", form: "inline", num: n, den: d }) as const),
    fc.tuple(tie("atom"), tie("node")).map(([base, exponent]) => ({ kind: "power", base, exponent }) as const),
    fc.tuple(tie("node"), fc.option(tie("atom"), { nil: null })).map(([radicand, index]) => ({ kind: "root", radicand, index }) as const),
    tie("node").map((body) => ({ kind: "abs", body }) as const),
    fc.tuple(fc.constantFrom("f", "sin", "log"), fc.array(tie("node"), { minLength: 1, maxLength: 2 })).map(([name, args]): Notation => ({ kind: "apply", name, args })),
  ),
})).node;

const size = (n: Notation): { depth: number; nodes: number } => {
  const children = (m: Notation): Notation[] => {
    switch (m.kind) {
      case "num": case "var": case "sign": return [];
      case "row": return m.items;
      case "group": case "abs": return [m.body];
      case "frac": return [m.num, m.den];
      case "mixed": return [m.whole, m.num, m.den];
      case "power": return [m.base, m.exponent];
      case "root": return m.index ? [m.radicand, m.index] : [m.radicand];
      case "apply": return m.args;
      case "limit": return [m.variable, m.to, m.body];
      case "integral": return [m.body, m.variable, ...(m.lower && m.upper ? [m.lower, m.upper] : [])];
    }
  };
  const parts = children(n).map(size);
  return { depth: 1 + Math.max(-1, ...parts.map((p) => p.depth)), nodes: 1 + parts.reduce((sum, p) => sum + p.nodes, 0) };
};

describe("notation as data", () => {
  it("reads back every notation of the sheet unchanged", () => {
    for (const notation of Object.values(EVERY_NOTATION)) expect(read(notation)).toEqual({ ok: true, notation });
  });

  it("reads back any notation within its limits, and its text is its own", () => {
    fc.assert(fc.property(anyNotation, (notation) => {
      const { depth, nodes } = size(notation);
      fc.pre(depth <= NOTATION_LIMITS.depth && nodes <= NOTATION_LIMITS.nodes);
      expect(read(notation)).toEqual({ ok: true, notation });
      expect(notationText(notation)).not.toBe("");
    }));
  });

  it("gives each notation of the sheet another text, and a stacked fraction another one than a fraction on the line", () => {
    const texts = Object.values(EVERY_NOTATION).map(notationText);
    expect(new Set(texts).size).toBe(texts.length);
    expect(notationText({ kind: "frac", form: "stacked", num: num("1"), den: num("2") })).not.toBe(notationText({ kind: "frac", form: "inline", num: num("1"), den: num("2") }));
  });

  it.each<[string, unknown, RegExp]>([
    ["markup copied from a reference record", "\\frac{1}{2}", /notation must be typed nodes, not a string of markup/],
    ["markup inside a number", { kind: "num", text: "1}" }, /"text" must be digits/],
    ["a kind that does not exist", { kind: "matrix", rows: [] }, /"matrix" is not a kind of notation/],
    ["a field of its own", { kind: "num", text: "1", latex: "1" }, /the node "num" has no field "latex"/],
    ["a variable of two letters", { kind: "var", name: "xy" }, /"name" must be one letter/],
    ["a sum as the base of a power", { kind: "power", base: { kind: "row", items: [x, { kind: "sign", sign: "+" }, num("1")] }, exponent: num("2") }, /notation\.base: a "row" must be in a group here/],
    ["a row of one item", { kind: "row", items: [x] }, /a row has two items or more/],
    ["a fraction on the line under another one, which prints 1/2/3", { kind: "frac", form: "inline", num: num("1"), den: { kind: "frac", form: "inline", num: num("2"), den: num("3") } }, /notation\.den: a "frac" must be in a group here/],
    ["a fraction on the line as the base of a power, which prints 2/3²", { kind: "power", base: { kind: "frac", form: "inline", num: num("2"), den: num("3") }, exponent: num("2") }, /notation\.base: a "frac" must be in a group here/],
    ["a stacked fraction as the base of a power", { kind: "power", base: { kind: "frac", form: "stacked", num: num("2"), den: num("3") }, exponent: num("2") }, /notation\.base: a "frac" must be in a group here/],
    ["a mixed number as the base of a power", { kind: "power", base: { kind: "mixed", whole: num("1"), num: num("1"), den: num("2") }, exponent: num("2") }, /notation\.base: a "mixed" must be in a group here/],
    ["a mixed number over a fraction on the line", { kind: "frac", form: "inline", num: { kind: "mixed", whole: num("1"), num: num("1"), den: num("2") }, den: num("4") }, /notation\.num: a "mixed" must be in a group here/],
    ["a mixed number with a letter", { kind: "mixed", whole: x, num: num("1"), den: num("2") }, /notation\.whole: must be a number/],
    ["an integral with one bound", { kind: "integral", lower: num("0"), upper: null, body: x, variable: x }, /both bounds or neither/],
    ["a function that is not known", { kind: "apply", name: "arcsin", args: [x] }, /"name" must be one letter or one of/],
    ["roots nested past the limit", Array.from({ length: NOTATION_LIMITS.depth + 1 }).reduce<unknown>((inner) => ({ kind: "root", radicand: inner, index: null }), x), /nests deeper than 8/],
  ])("refuses %s", (_name, raw, problem) => {
    const result = read(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toMatch(problem);
  });

  it("prints a fraction inside a fraction on the line or under a power in its group's brackets", () => {
    const third = { kind: "frac", form: "inline", num: num("2"), den: num("3") } as const;
    const grouped = (n: unknown) => { const r = read(n); return r.ok ? notationText(r.notation) : r.problem; };
    expect(grouped({ kind: "frac", form: "inline", num: num("1"), den: { kind: "group", body: third } })).toBe("1/(2/3)");
    expect(grouped({ kind: "power", base: { kind: "group", body: third }, exponent: num("2") })).toBe("(2/3)^2");
    expect(grouped(third)).toBe("2/3");
  });

  it("never prints a part that a power or a fraction on the line takes as one unit with a sign of its own between its pieces", () => {
    // Any node in any place; the reader keeps only what can be drawn. The drawer prints each part of a power or of a
    // fraction on the line as it is, so each such part must read as one unit: its text outside brackets has no space,
    // slash, fraction slash or power.
    const loose: fc.Arbitrary<unknown> = fc.letrec<{ node: unknown }>((tie) => ({
      node: fc.oneof(
        { depthSize: "small", withCrossShrink: true },
        fc.constantFrom(num("2"), num("3.5"), x),
        tie("node").map((body) => ({ kind: "group", body })),
        fc.tuple(tie("node"), tie("node")).map(([a, b]) => ({ kind: "row", items: [a, { kind: "sign", sign: "+" }, b] })),
        fc.tuple(fc.constantFrom("stacked", "inline"), tie("node"), tie("node")).map(([form, n, d]) => ({ kind: "frac", form, num: n, den: d })),
        fc.constant({ kind: "mixed", whole: num("1"), num: num("2"), den: num("3") }),
        fc.tuple(tie("node"), tie("node")).map(([base, exponent]) => ({ kind: "power", base, exponent })),
        fc.tuple(tie("node"), fc.option(tie("node"), { nil: null })).map(([radicand, index]) => ({ kind: "root", radicand, index })),
        tie("node").map((body) => ({ kind: "abs", body })),
        tie("node").map((arg) => ({ kind: "apply", name: "f", args: [arg] })),
        tie("node").map((body) => ({ kind: "limit", variable: x, to: num("0"), body })),
      ),
    })).node;
    const unbracketed = (text: string) => {
      let out = text;
      for (let before = ""; before !== out;) [before, out] = [out, out.replace(/\([^()]*\)/g, "").replace(/\|[^|]*\|/g, "")];
      return out;
    };
    const unitsOf = (n: Notation): Notation[] => {
      const below = (...parts: (Notation | null)[]) => parts.flatMap((p) => (p ? unitsOf(p) : []));
      switch (n.kind) {
        case "num": case "var": case "sign": case "mixed": return [];
        case "row": return below(...n.items);
        case "group": case "abs": return below(n.body);
        case "frac": return [...(n.form === "inline" ? [n.num, n.den] : []), ...below(n.num, n.den)];
        case "power": return [n.base, ...below(n.base, n.exponent)];
        case "root": return below(n.index, n.radicand);
        case "apply": return below(...n.args);
        case "limit": return below(n.to, n.body);
        case "integral": return below(n.lower, n.upper, n.body);
      }
    };
    fc.assert(fc.property(loose, (raw) => {
      const result = read(raw);
      if (!result.ok) return;
      for (const unit of unitsOf(result.notation)) expect(unbracketed(notationText(unit))).not.toMatch(/[ /⁄^]/);
    }), { numRuns: 500 });
  });

  it("fills the placeholders of its numbers, and refuses a number that is not digits once filled", () => {
    const withSlots: Notation = { kind: "frac", form: "stacked", num: num("[a]"), den: num("[b]") };
    const values: Record<string, string> = { "[a]": "3", "[b]": "4" };
    expect(fillNotation(withSlots, (text) => values[text] ?? text)).toEqual({ kind: "frac", form: "stacked", num: num("3"), den: num("4") });
    expect(fillNotation(withSlots, () => "three")).toBe('the number "[a]" has no digits after filling');
  });
});

/** The sheet with one slot changed, and what layer 1 says of it. */
async function fitOf(renderer: Renderer, page: PageModel): Promise<string[]> {
  const drawn = await renderer.report([page]);
  const placed = placeTexts([page], drawn.texts);
  return [...placed.problems, ...checkFit(placed)];
}

describe.skipIf(skipTypstTests()).concurrent("notation with the real Typst", () => {
  let folder = "";
  let renderer: Renderer;
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "workbook-v2-notation-"));
    renderer = await quickRenderer(folder);
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("draws a sheet of every notation that passes the three fit and ink layers and the PDF check, with the same bytes twice", async () => {
    const page = notationSheet();
    const [one, two] = await Promise.all([renderer.render([page]), renderer.render([page])]);
    expect(Buffer.from(two.pdf).equals(Buffer.from(one.pdf))).toBe(true);
    expect(two.images.map((i) => Buffer.from(i).toString("base64"))).toEqual(one.images.map((i) => Buffer.from(i).toString("base64")));
    const placed = placeTexts([page], one.texts);
    expect(placed.maths).toHaveLength(Object.keys(EVERY_NOTATION).length);
    expect(placed.problems).toEqual([]);
    // Layer 1: every notation measured in its slot. Layer 3: no ink outside the places of the model.
    expect(checkFit(placed)).toEqual([]);
    expect(checkImages([page], one.images)).toEqual([]);
    expect(checkPdf([page], placed, one.pdf)).toEqual([]);
  });

  it("draws each notation alone with no ink outside its slot (layer 2)", async () => {
    const frame = framePage();
    const slots = notationSheet().regions.filter((r) => r.role === "slot");
    const alone = slots.map((slot, i): PageModel => ({ ...frame, id: `${frame.id}-alone-${i}`, regions: [slot] }));
    const { images } = await renderer.render(alone);
    expect(slots.flatMap((slot, i) => checkItemImage(alone[i], slot, images[i]))).toEqual([]);
  });

  /** The frame with one slot of notation in a place of the given size. */
  const withSlot = (notation: Notation, w: number, h: number): PageModel => {
    const page = framePage();
    const slot: Region = notationSlot(page, "slot-7", { x: 120, y: 200, w, h }, notation);
    return { ...page, regions: [...page.regions, slot] };
  };
  const withStory = (tokens: Parameters<typeof storySlot>[3]): PageModel => {
    const page = framePage();
    return { ...page, regions: [...page.regions, storySlot(page, "slot-story", STORY_RECT, tokens)] };
  };
  const words = (text: string) => text.split(" ").map(wordToken);
  const stacked = (n: Notation, d: Notation): Notation => ({ kind: "frac", form: "stacked", num: n, den: d });
  const nestedRoot = (depth: number): Notation => Array.from({ length: depth }).reduce<Notation>((inner) => ({ kind: "root", radicand: stacked(num("1"), inner), index: null }), num("2"));

  it("reads assembled brackets, radicals and math-italic letters from the PDF", async () => {
    const tall = nestedRoot(3);
    const pages = [
      withSlot({ kind: "group", body: tall }, 300, 150),
      withSlot({ kind: "abs", body: tall }, 300, 150),
      withSlot({ kind: "root", index: num("3"), radicand: tall }, 300, 150),
      withSlot({ kind: "row", items: [..."Ahxzαβθπ"].map((name) => ({ kind: "var", name })) }, 300, 150),
      withSlot({ kind: "row", items: SIGNS.map((sign) => ({ kind: "sign", sign })) }, 300, 150),
    ];
    const { pdf, texts } = await renderer.render(pages);
    expect(checkPdf(pages, placeTexts(pages, texts), pdf)).toEqual([]);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    const glyphs = read.map(({ ink }) => ink.flatMap((part) => part.kind === "text" ? part.mathGlyphs ?? [] : []));
    // Confirm the fixtures actually cross the assembly threshold. Parentheses and roots use distinct pieces;
    // absolute-value signs repeat the same glyph vertically.
    expect(glyphs[0].filter(({ width }) => width === 484).length).toBeGreaterThanOrEqual(4);
    expect(glyphs[1].filter(({ text }) => text === "|").length).toBeGreaterThan(2);
    expect(glyphs[2].filter(({ width }) => width === 1212).length).toBeGreaterThanOrEqual(2);
    expect(glyphs[3].map(({ text }) => text).join("")).toBe("𝐴ℎ𝑥𝑧𝛼𝛽𝜃𝜋");
  });

  it("rejects a fraction bar alone and a fraction with the wrong numbers on each side of its bar", async () => {
    const pages = [stacked(num("41"), num("72")), stacked(num("53"), num("68"))].map((notation) => withSlot(notation, 300, 100));
    const assets = testAssets();
    const template = join(folder, "incomplete-fractions.typ");
    const source = readFileSync(assets.template, "utf8");
    const broken = source.replace(
      'else if k == "frac" { math.frac(',
      `else if k == "frac" and not reports and n.num.text == "41" { math.frac(hide(note(n.num)), hide(note(n.den))) }
       else if k == "frac" and not reports and n.num.text == "53" { math.frac(note(n.den), note(n.num)) }
       else if k == "frac" { math.frac(`,
    );
    expect(broken).not.toBe(source);
    writeFileSync(template, broken);
    const { pdf, texts } = await (await quickRenderer(folder, { ...assets, template })).render(pages);
    const placed = placeTexts(pages, texts);
    expect(placed.problems).toEqual([]);
    expect(checkPdf(pages, placed, pdf)).toEqual([
      expect.stringContaining('the glyphs and strokes of the PDF do not match the notation "41⁄72"'),
      expect.stringContaining('the glyphs and strokes of the PDF do not match the notation "53⁄68"'),
    ]);
  });

  it.each<[string, () => PageModel, RegExp]>([
    ["a wide fraction", () => withSlot(stacked({ kind: "row", items: [num("123456789"), { kind: "sign", sign: "+" }, num("987654321")] }, num("7")), 160, 60), /^Page 381: the notation "\(123456789 \+ 987654321\)⁄7" of "slot-7" is [\d.]+ points wide and its place is 148\.$/],
    ["a tall nested root", () => withSlot(nestedRoot(4), 300, 60), /^Page 381: the notation "√\(1⁄√\(1⁄.*" of "slot-7" is [\d.]+ points high and its place is 48\.$/],
    ["a long inline expression in a story line", () => withStory([...words("Find"), notationToken({ kind: "row", items: Array.from({ length: 21 }, (_, i) => (i % 2 === 0 ? num("123456") : { kind: "sign", sign: "+" })) }), ...words("now.")]), /the token "123456 \+ .* \+ 123456" of "slot-story" is [\d.]+ points wide and its place is 440/],
  ])("fails %s, naming its slot", async (_name, page, problem) => {
    expect((await fitOf(renderer, page())).join("\n")).toMatch(problem);
  });

  it("fails a stacked fraction that is taller than a line of a story", async () => {
    const page = withStory([...words("Sam pours"), notationToken({ kind: "mixed", whole: num("1"), num: num("1"), den: num("2") }), ...words("cups.")]);
    expect((await fitOf(renderer, page)).join("\n")).toMatch(/the token "1 1⁄2" of "slot-story" is [\d.]+ points high and a line of its text is [\d.]+/);
  });
});
