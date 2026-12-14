import fc from "fast-check";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkFit } from "./checks/fit";
import { checkImages, checkItemImage } from "./checks/images";
import { TALL_SIGNS } from "./checks/math-glyphs";
import { BAR, drawnMarks, notationMarks } from "./checks/notation-marks";
import { checkPdf, checkPdfPages } from "./checks/pdf";
import { readPdf, UNNAMED, type PdfInk, type PdfPage } from "./checks/pdf-file";
import { placeTexts, type PlacedTexts } from "./checks/texts";
import { notationToken, wordToken, type PageModel, type Region } from "./contract";
import { fillNotation, NAMED_FUNCTIONS, NOTATION_LIMITS, notationText, readNotation, SIGNS, type Notation } from "./notation";
import type { Renderer } from "./renderer";
import { EVERY_NOTATION, framePage, notationSheet, notationSlot, STORY_RECT, storySlot } from "./testing/notation-sheet";
import { quickRenderer, skipTypstTests } from "./testing/typst";
import type { TypeRoleName } from "./type-roles";

/** The smallest role of the type table with no tracking, a role of the size of a line of text, and the largest one that notation takes. */
const SMALL_TO_LARGE: readonly TypeRoleName[] = ["time-log", "instruction", "example-maths"];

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

/**
 * Notation of every kind that the reader takes, nested to `depth`: a sign, a function or any other node can stand in an
 * exponent, an index, a numerator or under a root. The reader refuses some (a fraction as the base of a power).
 */
const nested = (depth: number): fc.Arbitrary<Notation> => {
  const leaf: fc.Arbitrary<Notation> = fc.oneof(
    fc.stringMatching(/^\d{1,3}(\.\d)?$/).map(num),
    fc.constantFrom("x", "y", "f", "g", "A", "θ", "π").map((name): Notation => ({ kind: "var", name })),
    fc.constantFrom(...SIGNS).map((sign): Notation => ({ kind: "sign", sign })),
  );
  if (depth === 0) return leaf;
  const sub = nested(depth - 1);
  const digits = fc.stringMatching(/^\d{1,2}$/).map(num);
  const unit: fc.Arbitrary<Notation> = fc.oneof(leaf, sub.map((body): Notation => ({ kind: "group", body })), sub.map((body): Notation => ({ kind: "abs", body })), sub.map((radicand): Notation => ({ kind: "root", radicand, index: null })), fc.tuple(fc.constantFrom(...NAMED_FUNCTIONS, "f"), sub).map(([name, arg]): Notation => ({ kind: "apply", name, args: [arg] })));
  return fc.oneof(
    leaf,
    fc.array(sub, { minLength: 2, maxLength: 3 }).map((items): Notation => ({ kind: "row", items })),
    sub.map((body): Notation => ({ kind: "group", body })),
    { weight: 2, arbitrary: fc.tuple(sub, sub).map(([n, d]): Notation => ({ kind: "frac", form: "stacked", num: n, den: d })) },
    fc.tuple(unit, unit).map(([n, d]): Notation => ({ kind: "frac", form: "inline", num: n, den: d })),
    fc.tuple(digits, digits, digits).map(([whole, n, d]): Notation => ({ kind: "mixed", whole, num: n, den: d })),
    { weight: 3, arbitrary: fc.tuple(unit, sub).map(([base, exponent]): Notation => ({ kind: "power", base, exponent })) },
    sub.map((radicand): Notation => ({ kind: "root", radicand, index: null })),
    { weight: 3, arbitrary: fc.tuple(sub, sub).map(([radicand, index]): Notation => ({ kind: "root", radicand, index })) },
    sub.map((body): Notation => ({ kind: "abs", body })),
    fc.tuple(fc.constantFrom(...NAMED_FUNCTIONS, "f", "g"), fc.array(sub, { minLength: 1, maxLength: 2 })).map(([name, args]): Notation => ({ kind: "apply", name, args })),
    fc.tuple(sub, sub).map(([to, body]): Notation => ({ kind: "limit", variable: x, to, body })),
    fc.tuple(fc.option(fc.tuple(sub, sub), { nil: null }), sub).map(([bounds, body]): Notation => ({ kind: "integral", lower: bounds && bounds[0], upper: bounds && bounds[1], body, variable: { kind: "var", name: "t" } })),
  );
};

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
    // The text outside every pair of brackets and bars. A bar opens and closes alike, so it closes the open bar only
    // after the end of a term (a digit, a letter, a closing bracket or a closing bar): ||2⁄2|| is two bars around 2⁄2.
    const unbracketed = (text: string) => {
      const open: string[] = [];
      let [out, prev] = ["", ""];
      for (const c of text) {
        if (c === "|" && open.at(-1) === "|" && (prev === "closing bar" || /[\p{L}\p{N})\]]/u.test(prev))) {
          open.pop();
          prev = "closing bar";
          continue;
        }
        if (c === "(" || c === "|") open.push(c);
        else if (c === ")") open.pop();
        else if (open.length === 0) out += c;
        prev = c;
      }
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
    }), { numRuns: 500, examples: [[{ kind: "frac", form: "inline", num: num("2"), den: { kind: "abs", body: { kind: "abs", body: { kind: "frac", form: "stacked", num: num("2"), den: num("2") } } } }]] });
  });

  it("fills the placeholders of its numbers, and refuses a number that is not digits once filled", () => {
    const withSlots: Notation = { kind: "frac", form: "stacked", num: num("[a]"), den: num("[b]") };
    const values: Record<string, string> = { "[a]": "3", "[b]": "4" };
    expect(fillNotation(withSlots, (text) => values[text] ?? text)).toEqual({ kind: "frac", form: "stacked", num: num("3"), den: num("4") });
    expect(fillNotation(withSlots, () => "three")).toBe('the number "[a]" has no digits after filling');
  });
});

/** The italic form that the math font draws for a letter, as the real PDF names it. */
const italic = (c: string): string => {
  const at = (first: number, from: string) => String.fromCodePoint(first + c.charCodeAt(0) - from.charCodeAt(0));
  if (c === "h") return "ℎ";
  if (/[a-z]/.test(c)) return at(0x1d44e, "a");
  if (/[A-Z]/.test(c)) return at(0x1d434, "A");
  return { α: "𝛼", β: "𝛽", θ: "𝜃", π: "𝜋" }[c] ?? c;
};

describe("the marks of notation that the PDF check compares", () => {
  /** A group of the PDF that draws these marks: characters in texts of one or more, each text at a place of its own. */
  const drawing = (marks: readonly string[], joins: readonly boolean[]): PdfInk[] => {
    const inks: PdfInk[] = [];
    marks.forEach((m, i) => {
      const last = inks[inks.length - 1];
      if (m === BAR) inks.push({ kind: "line", from: { x: 10 * i, y: 5 }, to: { x: 10 * i + 8, y: 5 }, grey: 0, width: 1 });
      else if (last?.kind === "text" && joins[i % joins.length]) last.text += italic(m);
      else inks.push({ kind: "text", x: 10 * i, y: 0, w: 8, glyphs: 1, text: italic(m), size: 12, font: "STIXTwoMath-Regular", grey: 0 });
    });
    return inks;
  };

  it("reads back the marks of any notation from a drawing of them, also with italic letters and texts of many letters", () => {
    fc.assert(fc.property(anyNotation, fc.array(fc.boolean(), { minLength: 1 }), (notation, joins) => {
      const marks = notationMarks(notation);
      expect(drawnMarks(drawing(marks, joins))).toEqual(marks);
    }));
  });

  it("reads other marks when any one ink of the drawing is left out", () => {
    fc.assert(fc.property(anyNotation, fc.nat(), (notation, n) => {
      const marks = notationMarks(notation);
      const inks = drawing(marks, [false]);
      expect(drawnMarks(inks.filter((_, i) => i !== n % inks.length))).not.toEqual(marks);
    }));
  });

  it("reads only the italic letters of the math font as plain letters, and every other character as itself", () => {
    const text = (t: string): PdfInk => ({ kind: "text", x: 0, y: 0, w: 8, glyphs: 1, text: t, size: 12, font: "STIXTwoMath-Regular", grey: 0 });
    expect(drawnMarks(["𝑥", "ℎ", "𝐴", "𝜃", "𝜋"].map(text))).toEqual(["x", "h", "A", "θ", "π"]);
    // A small digit above or below the line, a wide, bold or double digit, a bold or upright letter and a prime are not plain.
    for (const other of ["₂", "²", "２", "𝟐", "𝟚", "𝐱", "′", "ﬁ"]) expect(drawnMarks([text(`1${other}3`)])).toEqual(["1", other, "3"]);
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

  /** One notation of each node and sign that the sheet does not hold, and combinations of them, each on a page of its own. */
  const more = (): Record<string, Notation> => {
    const v = (name: string) => ({ kind: "var", name }) as const;
    const s = (sign: (typeof SIGNS)[number]): Notation => ({ kind: "sign", sign });
    const row = (...items: Notation[]): Notation => ({ kind: "row", items });
    const tall = stacked(stacked(num("1"), num("2")), num("3"));
    return {
      "every sign": row(...SIGNS.flatMap((sign, i) => [num(String(i % 10)), s(sign)]), num("9")),
      "every letter and a decimal": row(...["a", "h", "z", "A", "Z", "α", "β", "θ", "π"].map(v), num("12.05")),
      "every named function": row(...NAMED_FUNCTIONS.map((name): Notation => ({ kind: "apply", name, args: [v("x")] })), { kind: "apply", name: "g", args: [num("2"), v("y"), stacked(num("1"), num("2"))] }),
      "a tall group and a tall absolute value": row({ kind: "group", body: tall }, s("+"), { kind: "abs", body: tall }),
      "a group to a fraction": { kind: "power", base: { kind: "group", body: row(num("2"), s("+"), x) }, exponent: stacked(num("1"), num("2")) },
      "fractions on the line of groups": { kind: "frac", form: "inline", num: { kind: "group", body: row(num("1"), s("+"), x) }, den: { kind: "group", body: { kind: "frac", form: "inline", num: num("2"), den: num("3") } } },
      "a root of a root": { kind: "root", radicand: row({ kind: "root", radicand: num("2"), index: null }, s("+"), num("1")), index: num("3") },
      "an integral with tall bounds": { kind: "integral", lower: { kind: "power", base: x, exponent: num("2") }, upper: stacked(num("1"), num("2")), body: stacked(num("1"), x), variable: x },
      "a limit of a tall group": { kind: "limit", variable: v("n"), to: num("100"), body: { kind: "group", body: stacked(row(num("1"), s("+"), v("n")), v("n")) } },
    };
  };
  const pagesOf = (notations: readonly Notation[], role?: TypeRoleName): PageModel[] => {
    const frame = framePage();
    return notations.map((n, i) => ({ ...frame, id: `${frame.id}-${i}`, regions: [...frame.regions, notationSlot(frame, "slot-7", { x: 100, y: 150, w: 420, h: 300 }, n, role)] }));
  };

  it("keeps a minimum ink gap between the sign and bar in printed stacked fractions", async () => {
    const frac = stacked(num("8"), num("27"));
    const sign = { kind: "sign", sign: "−" } as const;
    const power = { kind: "power", base: x, exponent: num("3") } as const;
    const signed = { kind: "row", items: [sign, frac, power] } as const satisfies Notation;
    const pages = pagesOf([signed, frac, { kind: "row", items: [num("1"), sign, frac] }]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    expect(checkFit(placed)).toEqual([]);
    expect(checkPdf(pages, placed, pdf)).toEqual([]);

    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    const first = read[0];
    const minus = first.ink.find((ink) => ink.kind === "text" && ink.text === "−");
    const bar = first.ink.find((ink) => ink.kind === "line");
    if (minus?.kind !== "text" || bar?.kind !== "line") throw new Error("Expected the minus and fraction bar");
    const squeezed = first.ink.map((ink) => ink === minus ? { ...minus, x: bar.from.x - minus.w } : ink);
    expect(checkPdfPages([pages[0]], placed, [{ ...first, ink: squeezed }])).toEqual([
      'Page 381: the PDF draws the notation "− 8⁄27 x^3" with "−" too close to the bar of the fraction "8⁄27".',
    ]);
  });

  it("draws every sign, letter and function, tall brackets and nested nodes with the characters of their nodes in the PDF", async () => {
    const pages = pagesOf(Object.values(more()));
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    expect(placed.problems).toEqual([]);
    expect(checkPdf(pages, placed, pdf)).toEqual([]);
  });

  it("refuses a PDF whose notation misses a number, a digit or a root sign, or draws another digit", async () => {
    const pages = pagesOf([EVERY_NOTATION["stacked fraction"], EVERY_NOTATION["square root"]]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    /** The problems when the inks of the math font on one page are changed: each gets its count among them. */
    const changed = (page: number, change: (ink: PdfInk & { kind: "text" }, i: number) => PdfInk | null) => {
      let i = 0;
      const ink = read[page].ink.flatMap((one) => {
        if (one.kind !== "text" || !one.font.startsWith("STIXTwoMath")) return [one];
        const next = change(one, i++);
        return next ? [next] : [];
      });
      return checkPdfPages([pages[page]], placed, [{ ...read[page], ink }]);
    };
    const stackedFraction = /^Page 381: the PDF draws the notation "3⁄4 \+ 5⁄8 =" as /;
    // 3⁄4 + 5⁄8 = draws 3, 4, its bar, +, 5, 8, its bar and =.
    expect(changed(0, (ink, i) => (i < 2 ? null : ink))).toEqual([expect.stringMatching(new RegExp(`${stackedFraction.source}a bar, "\\+", "5", "8", a bar and "=" and it must draw "3", "4", a bar, "\\+"`))]);
    expect(changed(0, (ink, i) => (i === 1 ? { ...ink, text: "5" } : ink))).toEqual([expect.stringMatching(new RegExp(`${stackedFraction.source}"3", "5", a bar`))]);
    // √(144) + √(9⁄16) draws √, its bar, 1, 4, 4, +, √, its bar, 9, 1, 6 and the bar of the fraction.
    expect(changed(1, (ink, i) => (i === 1 ? null : ink))).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "√\(144\) \+ √\(9⁄16\)" as "√", a bar, "4", "4", "\+"/)]);
    expect(changed(1, (ink) => (ink.text === "√" ? null : ink))).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "√\(144\) \+ √\(9⁄16\)" as a bar, "1", "4", "4", "\+", a bar, "9"/)]);
    // The 3 and the 4 in each other's places, drawn in the same order; and the bar of 3⁄4 cut to 0.01 points.
    const [three, four] = read[0].ink.filter((ink) => ink.kind === "text" && ink.font.startsWith("STIXTwoMath")) as (PdfInk & { kind: "text" })[];
    const swapped = read[0].ink.map((ink) => (ink === three ? { ...ink, y: four.y } : ink === four ? { ...ink, y: three.y } : ink));
    expect(checkPdfPages([pages[0]], placed, [{ ...read[0], ink: swapped }])).toEqual(['Page 381: the PDF draws the notation "3⁄4 + 5⁄8 =" with "3" of the fraction "3⁄4" on the wrong side of its bar.']);
    const bar = read[0].ink.find((ink) => ink.kind === "line");
    const short = read[0].ink.map((ink) => (ink === bar && ink.kind === "line" ? { ...ink, to: { ...ink.to, x: ink.from.x + 0.01 } } : ink));
    expect(checkPdfPages([pages[0]], placed, [{ ...read[0], ink: short }])).toEqual(['Page 381: the PDF draws the notation "3⁄4 + 5⁄8 =" with the bar of the fraction "3⁄4" too short to reach across "3".']);
  });

  it("refuses a PDF whose bars, the pieces of a tall sign or an exponent are out of their places", async () => {
    const tall: Notation = { kind: "frac", form: "stacked", num: num("1"), den: { kind: "abs", body: { kind: "frac", form: "stacked", num: { kind: "frac", form: "stacked", num: num("1"), den: num("2") }, den: num("3") } } };
    const pages = pagesOf([EVERY_NOTATION["stacked fraction"], EVERY_NOTATION["square root"], EVERY_NOTATION.exponent, tall]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    /** The problems when each ink of one page is changed. */
    const changed = (page: number, change: (ink: PdfInk) => PdfInk) => checkPdfPages([pages[page]], placed, [{ ...read[page], ink: read[page].ink.map(change) }]);
    /** The first stroke of a page, or its first character of the math font, or its first one with this text. */
    const first = (page: number, kind: PdfInk["kind"], text?: string) => read[page].ink.find((ink) => ink.kind === kind && (ink.kind !== "text" || (ink.font.startsWith("STIXTwoMath") && (text === undefined || ink.text === text))));
    // The bar of 3⁄4 with its right end 6 points lower.
    const bar = first(0, "line");
    expect(changed(0, (ink) => (ink === bar && ink.kind === "line" ? { ...ink, to: { ...ink.to, y: ink.to.y + 6 } } : ink))).toEqual(['Page 381: the PDF draws the notation "3⁄4 + 5⁄8 =" with the bar of the fraction "3⁄4" not level.']);
    // The bar of √(144) cut to 0.10 points.
    const top = first(1, "line");
    expect(changed(1, (ink) => (ink === top && ink.kind === "line" ? { ...ink, to: { ...ink.to, x: ink.from.x + 0.1 } } : ink))).toEqual(['Page 381: the PDF draws the notation "√(144) + √(9⁄16)" with the bar of the root "√(144)" too short to reach across "1".']);
    // The 2 of x^2 lowered onto the line of the x, so that it reads x2.
    const [x, two] = [first(2, "text"), first(2, "text", "2")];
    expect(changed(2, (ink) => (ink === two && x?.kind === "text" ? { ...ink, y: x.y } : ink))).toEqual(['Page 381: the PDF draws the notation "x^2 + 3^(n + 1)" with "2" of the power "x^2" not above the line of its base.']);
    // 1 over a tall |…|: each piece of its bars above the first one moved up 20 points, so that the top one is above the
    // bar of the fraction.
    const pieces = read[3].ink.filter((ink) => ink.kind === "text" && ink.text === "|");
    const lowest = Math.max(...pieces.map((ink) => (ink.kind === "text" ? ink.y : 0)));
    expect(pieces.length).toBeGreaterThan(4);
    expect(changed(3, (ink) => (ink.kind === "text" && pieces.includes(ink) && ink.y < lowest ? { ...ink, y: ink.y - 20 } : ink))).toEqual([`Page 381: the PDF draws the notation "${notationText(tall)}" with "|" of the fraction "${notationText(tall)}" on the wrong side of its bar.`]);
  });

  it("refuses a PDF whose marks are out of their order from left to right, or whose bar is too thin", async () => {
    const y = { kind: "var", name: "y" } as const;
    const pages = pagesOf([
      { kind: "row", items: [{ kind: "root", radicand: num("2"), index: null }, { kind: "sign", sign: "+" }, num("3")] },
      { kind: "row", items: [{ kind: "power", base: x, exponent: num("3") }, { kind: "sign", sign: "+" }, { kind: "power", base: y, exponent: num("2") }] },
      { kind: "root", radicand: num("12"), index: null },
      { kind: "frac", form: "stacked", num: num("12"), den: num("34") },
    ]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    const changed = (page: number, change: (ink: PdfInk) => PdfInk) => checkPdfPages([pages[page]], placed, [{ ...read[page], ink: read[page].ink.map(change) }]);
    /** The characters of the math font on a page with this text, and its first stroke. */
    const math = (page: number, text: string) => read[page].ink.filter((ink): ink is PdfInk & { kind: "text" } => ink.kind === "text" && ink.font.startsWith("STIXTwoMath") && ink.text === text);
    const bar = (page: number) => read[page].ink.find((ink): ink is PdfInk & { kind: "line" } => ink.kind === "line");
    /** The page with the x of two characters in each other's places, drawn in the same order. */
    const swapped = (page: number, a: PdfInk & { kind: "text" }, b: PdfInk & { kind: "text" }) => changed(page, (ink) => (ink === a ? { ...ink, x: b.x } : ink === b ? { ...ink, x: a.x } : ink));
    // The bar of √(2) drawn on to the right side of the 3, so that it reads √(2 + 3); and drawn only 0.5 points over the +.
    const [[plus], [three]] = [math(0, "+"), math(0, "3")];
    const longer = (end: number) => changed(0, (ink) => (ink === bar(0) && ink.kind === "line" ? { ...ink, to: { ...ink.to, x: end } } : ink));
    expect(longer(three.x + three.w)).toEqual(['Page 381: the PDF draws the notation "√(2) + 3" with the bar of the root "√(2)" too long.']);
    expect(longer(plus.x + 0.5)).toEqual(['Page 381: the PDF draws the notation "√(2) + 3" with "+" not to the right of "√(2)".']);
    // The 3 and the 2 of x^3 + y^2 in each other's places, so that it reads x^2 + y^3.
    expect(swapped(1, math(1, "3")[0], math(1, "2")[0])).toEqual(['Page 381: the PDF draws the notation "x^3 + y^2" with the exponent of the power "y^2" not to the right of its base.']);
    // The 1 and the 2 of √(12) and of the top of 12⁄34 in each other's places, so that they read 21.
    expect(swapped(2, math(2, "1")[0], math(2, "2")[0])).toEqual(['Page 381: the PDF draws the notation "√(12)" with "2" not to the right of "1" in the root "√(12)".']);
    expect(swapped(3, math(3, "1")[0], math(3, "2")[0])).toEqual(['Page 381: the PDF draws the notation "12⁄34" with "2" not to the right of "1" in the fraction "12⁄34".']);
    // The bar of 12⁄34 0.001 points wide, where Typst draws it 1.224 points wide.
    expect(bar(3)?.width).toBeCloseTo(1.224, 6);
    expect(changed(3, (ink) => (ink === bar(3) && ink.kind === "line" ? { ...ink, width: 0.001 } : ink))).toEqual(['Page 381: the PDF draws the notation "12⁄34" with the bar of the fraction "12⁄34" too thin.']);
  });

  it.each(SMALL_TO_LARGE)("finds every sign inside the box round its ink and on its side of each bar in the role %s", async (role) => {
    // The ink of −, ⋅ and = starts above their baseline, so the box of 1⁄− ends 4 points above the baseline of the −, and
    // the baseline of the − of 1⁄− above another bar is below the paint of that bar: (1⁄−)⁄1.
    const sign = (s: (typeof SIGNS)[number]): Notation => ({ kind: "sign", sign: s });
    const notations = SIGNS.flatMap((s) => [stacked(num("1"), sign(s)), stacked(sign(s), num("1")), ...[stacked(num("1"), sign(s)), stacked(sign(s), num("1"))].flatMap((inner): Notation[] => [stacked(inner, num("1")), stacked(num("1"), inner), { kind: "root", radicand: inner, index: null }, { kind: "root", radicand: inner, index: num("3") }])]);
    expect(notations.filter((n) => !read(n).ok)).toEqual([]);
    const pages = pagesOf(notations, role);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    expect([...placed.problems, ...checkFit(placed)]).toEqual([]);
    expect(checkPdf(pages, placed, pdf)).toEqual([]);
  });

  it("refuses a PDF whose bar is too thick or touches its marks, whose root index stands low, or whose text beside a power stands in its exponent", async () => {
    const fraction = stacked(num("12"), num("34"));
    const root: Notation = { kind: "root", radicand: num("8"), index: num("3") };
    const sum: Notation = { kind: "row", items: [{ kind: "power", base: x, exponent: num("2") }, { kind: "sign", sign: "+" }, num("3")] };
    const pages = pagesOf([fraction, root, sum]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    const changed = (page: number, change: (ink: PdfInk) => PdfInk) => checkPdfPages([pages[page]], placed, [{ ...read[page], ink: read[page].ink.map(change) }]);
    const math = (page: number, text: string) => read[page].ink.filter((ink): ink is PdfInk & { kind: "text" } => ink.kind === "text" && ink.font.startsWith("STIXTwoMath") && ink.text === text);
    const bar = read[0].ink.find((ink): ink is PdfInk & { kind: "line" } => ink.kind === "line");
    const refused = (notation: Notation, problem: string) => [`Page 381: the PDF draws the notation "${notationText(notation)}" ${problem}.`];
    // The bar of 12⁄34 15 points wide where Typst draws it 1.224 points wide, so that its paint covers the 1 and the 2.
    expect(changed(0, (ink) => (ink === bar ? { ...ink, width: 15 } : ink))).toEqual(refused(fraction, 'with the bar of the fraction "12⁄34" too thick'));
    // The bar moved up so that its paint crosses the line of the 1, or down to 0.3 of the size above the line of the 3.
    const [[one], [three]] = [math(0, "1"), math(0, "3")];
    const moved = (y: number) => changed(0, (ink) => (ink === bar ? { ...ink, from: { ...ink.from, y }, to: { ...ink.to, y } } : ink));
    expect(moved(one.y + 0.3)).toEqual(refused(fraction, 'with "1" of the fraction "12⁄34" on the wrong side of its bar'));
    expect(moved(three.y - 0.3 * three.size)).toEqual(refused(fraction, 'with "3" of the fraction "12⁄34" on the wrong side of its bar'));
    // The 3 of the cube root of 8 moved down onto the line of the 8, or right to the right side of the root sign.
    const [[index], [eight], [sign]] = [math(1, "3"), math(1, "8"), math(1, "√")];
    const problem = `with the index of the root "${notationText(root)}" not above the left of its sign`;
    expect(changed(1, (ink) => (ink === index ? { ...ink, y: eight.y } : ink))).toEqual(refused(root, problem));
    expect(changed(1, (ink) => (ink === index ? { ...ink, x: sign.x + sign.w - index.w } : ink))).toEqual(refused(root, problem));
    // The + 3 of x^2 + 3 moved to the line and the size of the 2, so that it reads x^(2 + 3): the + is then in the size of
    // an exponent and not of its role. Moved only to the line of the 2, it is in its size and on the wrong line.
    const [[two], [plus], [last]] = [math(2, "2"), math(2, "+"), math(2, "3")];
    const lifted = (size: boolean) => changed(2, (ink) => (ink === plus || ink === last ? { ...ink, y: two.y, size: size ? two.size : ink.size } : ink));
    expect(lifted(true)).toEqual(refused(sum, `with "+" in ${two.size} points where it must be ${plus.size}`));
    expect(lifted(false)).toEqual(refused(sum, 'with "+" not on the line of the power "x^2"'));
  });

  it("wants the characters of the nodes of the model, not of the report, when two notations have one text", async () => {
    // x^(2 + 3) with a group in its power, and with a bare sum: one text, and Typst draws brackets only for the group.
    const sum: Notation = { kind: "row", items: [num("2"), { kind: "sign", sign: "+" }, num("3")] };
    const [grouped, bare] = pagesOf([{ kind: "power", base: x, exponent: { kind: "group", body: sum } }, { kind: "power", base: x, exponent: sum }]);
    const drawn = await renderer.render([bare]);
    expect(checkPdf([bare], placeTexts([bare], drawn.texts), drawn.pdf)).toEqual([]);
    expect(checkPdf([grouped], placeTexts([grouped], drawn.texts), drawn.pdf)).toEqual(['Page 381: the PDF draws the notation "x^(2 + 3)" as "x", "2", "+" and "3" and it must draw "x", "(", "2", "+", "3" and ")".']);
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
  // Typst builds a tall bracket or root sign from pieces, and names only the first piece in the PDF.
  const tallFraction = Array.from({ length: 6 }).reduce<Notation>((inner) => stacked(num("1"), inner), num("2"));
  it.each<[string, Notation]>([
    ["assembled brackets", { kind: "group", body: tallFraction }],
    ["assembled radical", { kind: "root", index: num("3"), radicand: tallFraction }],
    ["an assembled square root", { kind: "root", index: null, radicand: tallFraction }],
    ["assembled absolute value bars", { kind: "abs", body: tallFraction }],
  ])("reads %s from the PDF", async (_name, notation) => {
    // The tallest of them is 144.41 points high: a place of 200 holds it, and the fit check says so.
    const pages = [withSlot(notation, 300, 200)];
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    expect(checkFit(placed)).toEqual([]);
    expect(checkPdf(pages, placed, pdf)).toEqual([]);
  });

  it("refuses the ink of a tall bracket that leaves the box of its notation in a place too low for it", async () => {
    // In a place of 138 points the 144.41 points of the bracket go past the top of the box that Typst reports.
    const pages = [withSlot({ kind: "group", body: tallFraction }, 300, 150)];
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    expect(checkFit(placed)).toEqual([expect.stringMatching(/is 144\.41 points high and its place is 138\.$/)]);
    expect(checkPdf(pages, placed, pdf)).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "\(1⁄.*" with ".+" painted [\d.]+ points above its box at /)]);
  });

  it.each<[string, () => PageModel, RegExp]>([
    ["a wide fraction", () => withSlot(stacked({ kind: "row", items: [num("123456789"), { kind: "sign", sign: "+" }, num("987654321")] }, num("7")), 160, 60), /^Page 381: the notation "\(123456789 \+ 987654321\)⁄7" of "slot-7" is [\d.]+ points wide and its place is 148\.$/],
    ["a tall nested root", () => withSlot(nestedRoot(4), 300, 60), /^Page 381: the notation "√\(1⁄√\(1⁄.*" of "slot-7" is [\d.]+ points high and its place is 48\.$/],
    ["a long inline expression in a story line", () => withStory([...words("Find"), notationToken({ kind: "row", items: Array.from({ length: 21 }, (_, i) => (i % 2 === 0 ? num("123456") : { kind: "sign", sign: "+" })) }), ...words("now.")]), /the token "123456 \+ .* \+ 123456" of "slot-story" is [\d.]+ points wide and its place is 440/],
  ])("fails %s, naming its slot", async (_name, page, problem) => {
    expect((await fitOf(renderer, page())).join("\n")).toMatch(problem);
  });

  it("puts a line of a story that holds only notation where a line of its text goes", async () => {
    // In a story 70 points wide, x^2 and "notebooks" go on two lines: the first line holds only notation.
    const page = framePage();
    const narrow: PageModel = { ...page, regions: [...page.regions, storySlot(page, "slot-story", { ...STORY_RECT, w: 70 }, [notationToken({ kind: "power", base: x, exponent: num("2") }), wordToken("notebooks")])] };
    const { pdf, texts } = await renderer.render([narrow]);
    const placed = placeTexts([narrow], texts);
    const [power, word] = placed.flows[0].pieces.map((piece) => piece.drawn.start.y);
    expect(word).toBeGreaterThan(power);
    expect([...placed.problems, ...checkFit(placed)]).toEqual([]);
    expect(checkPdf([narrow], placed, pdf)).toEqual([]);
  });

  it("checks notation where Typst breaks the line before it: in a story 30 points wide, x^2 goes on the line after Find", async () => {
    const page = framePage();
    const narrow: PageModel = { ...page, regions: [...page.regions, storySlot(page, "slot-story", { ...STORY_RECT, w: 30 }, [wordToken("Find"), notationToken({ kind: "power", base: x, exponent: num("2") })])] };
    const { pdf, texts } = await renderer.render([narrow]);
    const placed = placeTexts([narrow], texts);
    const [find, power] = placed.flows[0].pieces.map((piece) => piece.drawn.start);
    expect([power.x, power.y > find.y]).toEqual([STORY_RECT.x, true]);
    expect([...placed.problems, ...checkFit(placed)]).toEqual([]);
    expect(checkPdf([narrow], placed, pdf)).toEqual([]);
  });

  it.each(SMALL_TO_LARGE)("checks notation at the start, in the middle and at the end of the lines of a story 20 to 120 points wide in the role %s", async (role) => {
    const power = notationToken({ kind: "power", base: x, exponent: num("2") });
    const sum = notationToken({ kind: "row", items: [{ kind: "frac", form: "inline", num: num("3"), den: num("4") }, { kind: "sign", sign: "+" }, { kind: "var", name: "y" }] });
    const orders = [power, sum].flatMap((n) => [[n, ...words("is a sum")], [...words("Find"), n, ...words("now")], [...words("Find the"), n]]);
    const frame = framePage();
    const widths = Array.from({ length: 51 }, (_, i) => 20 + 2 * i);
    const pages: PageModel[] = widths.flatMap((w) => orders.map((tokens, i) => ({ ...frame, id: `${frame.id}-${w}-${i}`, regions: [...frame.regions, storySlot(frame, "slot-story", { x: 110, y: 300, w, h: 240 }, tokens, role)] })));
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect([placed.problems, placed.flows.length, read.length]).toEqual([[], pages.length, pages.length]);
    const seen = { fits: 0, before: 0, after: 0, between: 0 };
    pages.forEach((page, i) => {
      const flow = placed.flows[i];
      const problems = [...checkFit({ texts: [], flows: [flow], maths: [], problems: [] }), ...checkPdfPages([page], placed, [read[i]])];
      // Notation fits when no piece of the story is wider than its place: then Typst puts it, and every check, on its line.
      const fits = flow.pieces.every((p) => p.drawn.natural.w <= flow.ink.rect.w);
      expect({ page: page.id, problems: fits ? problems : problems.length > 0 }).toEqual({ page: page.id, problems: fits ? [] : true });
      if (!fits) return;
      seen.fits++;
      const at = flow.pieces.findIndex((p) => p.token.notation);
      const [before, math, after] = [flow.pieces[at - 1], flow.pieces[at], flow.pieces[at + 1]].map((p) => p?.drawn.start.y);
      if (before !== undefined && math > before) seen.before++;
      if (after !== undefined && after > math) seen.after++;
      if (before !== undefined && after !== undefined && before === math && math === after) seen.between++;
    });
    // Most stories fit, and lines break before the notation, after it, and round it with the notation inside a line.
    expect(seen.fits).toBeGreaterThan(pages.length / 2);
    expect(Math.min(seen.before, seen.after, seen.between)).toBeGreaterThan(0);
  }, 120_000);

  it.each<[string, Notation]>([
    ["a root whose index is a power of a function in brackets", { kind: "root", index: { kind: "group", body: { kind: "power", base: { kind: "apply", name: "sin", args: [x] }, exponent: x } }, radicand: x }],
    ["a root whose index is a sign, in a fraction", stacked({ kind: "root", index: { kind: "sign", sign: "−" }, radicand: { kind: "var", name: "g" } }, num("2"))],
    ["a root whose index is a fraction over a sign, over a number", { kind: "root", index: stacked(stacked(x, { kind: "sign", sign: "−" }), num("8")), radicand: x }],
  ])("passes every check for %s in a slot of the 12-point role \"instruction\"", async (_name, notation) => {
    const pages = pagesOf([notation], "instruction");
    const { pdf, texts, images } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    expect([...placed.problems, ...checkFit(placed), ...checkImages(pages, images), ...checkPdf(pages, placed, pdf)]).toEqual([]);
  });

  // UNI-356: the reader reads where each glyph of the math font paints from the outline in the embedded STIX Two Math
  // subset, so the check sees ink that leaves the box of its notation, a tall sign that lost a piece, and an exponent that
  // dropped down a tall base. Each test changes one thing of a real PDF of the pinned Typst.
  type TextInk = Extract<PdfInk, { kind: "text" }>;
  /** An ink moved down by `dy` points, with the paint of its glyphs. */
  const moved = (ink: TextInk, dy: number): TextInk => ({ ...ink, y: ink.y + dy, paint: ink.paint?.map((p) => p && { ...p, top: p.top + dy, bottom: p.bottom + dy }) });
  const mathTexts = (page: PdfPage) => page.ink.filter((ink): ink is TextInk => ink.kind === "text" && ink.font.startsWith("STIXTwoMath"));
  /** The top and the bottom of the box that Typst reports for the notation of a page. */
  const boxOf = (placed: PlacedTexts, page: PageModel) => {
    const found = placed.maths.find((m) => m.page === page);
    if (!found) throw new Error("The page has no notation.");
    return { top: found.drawn.start.y - found.drawn.natural.above, bottom: found.drawn.start.y + found.drawn.natural.below };
  };
  /** The pieces of the tall sign whose first piece is the first text `sign` of a page, from the bottom up. */
  const piecesOf = (page: PdfPage, sign: string, nth = 0) => {
    const texts = mathTexts(page);
    const first = texts.filter((t) => t.text === sign)[nth];
    return texts.filter((t) => Math.abs(t.x - first.x) < 0.001 && t.glyphs === 1 && (t.text === sign || t.text === UNNAMED) && t.size === first.size && t.y <= first.y && first.y - t.y < 10 * t.size);
  };
  /** A tall tower of stacked fractions: Typst draws the brackets round it from pieces. */
  const tower = (k: number): Notation => (k === 0 ? num("1") : stacked(tower(k - 1), num(String(k))));
  const tall = (k: number): Notation => stacked(tower(k), tower(k));

  it("refuses a glyph whose ink leaves the box of its notation though its baseline stays inside", async () => {
    const pages = pagesOf([{ kind: "var", name: "y" }]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    const [letter] = mathTexts(read[0]);
    const box = boxOf(placed, pages[0]);
    const paint = letter.paint?.[0];
    if (!paint) throw new Error("The y paints nothing.");
    // The box is round the ink of the y, to within one unit of the font.
    expect(Math.abs(paint.top - box.top)).toBeLessThan(0.02 + letter.size / 1000);
    expect(Math.abs(paint.bottom - box.bottom)).toBeLessThan(0.02 + letter.size / 1000);
    const shifted = (dy: number) => {
      expect(letter.y + dy).toBeGreaterThan(box.top);
      expect(letter.y + dy).toBeLessThan(box.bottom);
      return checkPdfPages(pages, placed, [{ ...read[0], ink: read[0].ink.map((ink) => (ink === letter ? moved(letter, dy) : ink)) }]);
    };
    expect(shifted(box.bottom - paint.bottom + 0.5)).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "y" with ".+" painted 0\.5 points below its box at /)]);
    expect(shifted(box.top - paint.top - 0.5)).toEqual([expect.stringMatching(/^Page 381: the PDF draws the notation "y" with ".+" painted 0\.5 points above its box at /)]);
  });

  it("refuses a tall bar or bracket with a piece missing or a piece of another sign, and an exponent dropped part of the way down a tall base", async () => {
    // Towers of 3 fractions and more, as deep as the reader takes them (NOTATION_LIMITS): the first where the bar has 4
    // pieces or more and the bracket 3 or more.
    const threes = (k: number): Notation[] => [{ kind: "abs", body: tall(k) }, { kind: "group", body: tall(k) }, { kind: "power", base: { kind: "group", body: tall(k) }, exponent: num("2") }];
    const depths = [3, 4, 5, 6, 7, 8].filter((k) => threes(k).every((n) => readNotation(n).ok));
    expect(depths.length).toBeGreaterThan(1);
    const notations = depths.flatMap(threes);
    const pages = pagesOf(notations);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    const at = depths.findIndex((_, d) => piecesOf(read[3 * d], "|").length >= 4 && piecesOf(read[3 * d + 1], "(").length >= 3);
    expect(at).toBeGreaterThanOrEqual(0);
    const [bar, bracket, power] = [3 * at, 3 * at + 1, 3 * at + 2];
    expect(checkPdfPages([pages[bar], pages[bracket], pages[power]], placed, [read[bar], read[bracket], read[power]])).toEqual([]);
    const changed = (page: number, change: (ink: PdfInk) => PdfInk | null) => checkPdfPages([pages[page]], placed, [{ ...read[page], ink: read[page].ink.flatMap((ink) => change(ink) ?? []) }]);
    const problem = (page: number, text: string) => [`Page 381: the PDF draws the notation "${notationText(notations[page])}" ${text}.`];

    // The bar: its second piece left out leaves a gap, as Typst overlaps the pieces of a bar of 4 or more by less than
    // half; its top piece left out leaves it shorter than the bar on the other side.
    const left = piecesOf(read[bar], "|");
    expect(changed(bar, (ink) => (ink === left[1] ? null : ink))).toEqual(problem(bar, 'with a gap between pieces 1 and 2 of "|"'));
    expect(changed(bar, (ink) => (ink === left[left.length - 1] ? null : ink))).toEqual(problem(bar, 'with "|" and "|" not of one height'));

    // The bracket: its top part left out, or each top part in the place of the other (the PDF then shows the glyph of the
    // other bracket at the same place). A renumbered subset hides which glyph of the font each piece is; the print of its
    // outline does not.
    const [open, close] = [piecesOf(read[bracket], "("), piecesOf(read[bracket], ")")];
    const [openTop, closeTop] = [open[open.length - 1], close[close.length - 1]];
    expect(changed(bracket, (ink) => (ink === openTop ? null : ink))).toEqual(problem(bracket, 'with the pieces of "(" not the parts of that sign'));
    expect(changed(bracket, (ink) => (ink === openTop ? { ...openTop, prints: closeTop.prints } : ink === closeTop ? { ...closeTop, prints: openTop.prints } : ink))).toEqual(problem(bracket, 'with the pieces of "(" not the parts of that sign'));

    // The exponent 2 of the tall group, moved down to 1.5 points under the lowest place that Typst can give its baseline
    // (0.23 of the size of the base below the top of the base's ink), still far above the line of the base.
    const marks = mathTexts(read[power]);
    const two = marks[marks.length - 1];
    const base = marks.slice(0, -1);
    const size = Math.max(...base.map((m) => m.size));
    const target = Math.min(...base.flatMap((m) => (m.paint ?? []).flatMap((p) => (p ? [p.top] : [])))) + 0.23 * size + 1.5;
    expect(two.text).toBe("2");
    expect(target).toBeGreaterThan(two.y);
    expect(target).toBeLessThan(Math.max(...base.map((m) => m.y)) - 0.03 * size - 1);
    expect(changed(power, (ink) => (ink === two ? moved(two, target - two.y) : ink))).toEqual(problem(power, `with the exponent of the power "${notationText(notations[power])}" dropped below the top of its base`));
  });

  it("takes an exponent that Typst raises by its shift only, over a text-like base whose top is higher than the drop of a tall base", async () => {
    // A digit, and a bracket of a script (another glyph of the font, which is text-like), with Typst's own exponents.
    const group = { kind: "power", base: { kind: "group", body: num("45.3") }, exponent: { kind: "sign", sign: "≥" } } as const;
    const notations: Notation[] = [{ kind: "row", items: [{ kind: "power", base: x, exponent: num("2") }, { kind: "sign", sign: "+" }, { kind: "power", base: num("3"), exponent: { kind: "row", items: [{ kind: "var", name: "n" }, { kind: "sign", sign: "+" }, num("1")] } }] }, { kind: "root", index: group, radicand: num("8") }];
    const pages = pagesOf(notations, "time-log");
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    /** How far the baseline of the exponent is below the top of the ink of its base, as a part of the size of the base. */
    const drop = (base: TextInk[], exponent: TextInk) => (exponent.y - Math.min(...base.flatMap((m) => (m.paint ?? []).flatMap((p) => (p ? [p.top] : []))))) / base[0].size;
    const [, , , three, n] = mathTexts(read[0]);
    expect([three.text, drop([three], n)]).toEqual(["3", expect.closeTo(0.284, 2)]);
    // In the index the bracket of a script is not one of the sizes of the bracket, and the exponent drops 0.585 of its size.
    const index = mathTexts(read[1]).filter((t) => t.size < 6);
    const open = index.find((t) => t.text === "(");
    expect(open?.prints?.length).toBe(1);
    expect(TALL_SIGNS["("].variants).not.toContain(open?.prints?.[0]);
    expect(drop(index.slice(0, -1), index[index.length - 1])).toBeCloseTo(0.585, 2);
  });

  it("refuses a part of a stacked fraction whose ink reaches over the bar though its baseline stays above it", async () => {
    const fraction = stacked({ kind: "var", name: "y" }, num("2"));
    const pages = pagesOf([fraction]);
    const { pdf, texts } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const read = readPdf(pdf);
    if (typeof read === "string") throw new Error(read);
    expect(checkPdfPages(pages, placed, read)).toEqual([]);
    const [letter] = mathTexts(read[0]);
    const line = read[0].ink.find((ink): ink is Extract<PdfInk, { kind: "line" }> => ink.kind === "line");
    const paint = letter.paint?.[0];
    if (!line || !paint) throw new Error("The fraction has no bar or its y paints nothing.");
    const barTop = Math.min(line.from.y, line.to.y) - line.width / 2;
    const dy = barTop - paint.bottom + 0.3;
    expect(letter.y + dy).toBeLessThan(barTop - 1);
    expect(checkPdfPages(pages, placed, [{ ...read[0], ink: read[0].ink.map((ink) => (ink === letter ? moved(letter, dy) : ink)) }])).toEqual([`Page 381: the PDF draws the notation "${notationText(fraction)}" with "y" of the fraction "${notationText(fraction)}" painted over its bar.`]);
  });

  // UNI-356: no check of a painted extent, a tall sign or an exponent may refuse what the pinned Typst draws. At least
  // 1,000 random notations of every kind (seed 356), each alone in its slot in the three roles, pass where they fit.
  it("passes the PDF check for 1,000 random notations of every kind that fit their slot, with seed 356", async () => {
    const notations = fc.sample(nested(3), { numRuns: 3000, seed: 356 }).filter((n) => read(n).ok);
    const refused: string[] = [];
    let checked = 0;
    for (let start = 0, round = 0; start < notations.length && checked < 1000; start += 150, round++) {
      const batch = notations.slice(start, start + 150);
      const pages = pagesOf(batch, SMALL_TO_LARGE[round % SMALL_TO_LARGE.length]);
      const { pdf, texts, images } = await renderer.render(pages);
      const placed = placeTexts(pages, texts);
      const drawn = readPdf(pdf);
      if (typeof drawn === "string") throw new Error(drawn);
      pages.forEach((page, i) => {
        const own = { texts: [], flows: [], maths: placed.maths.filter((m) => m.page === page), problems: [] };
        if (checkFit(own).length > 0 || checkImages([page], [images[i]]).length > 0) return;
        checked++;
        refused.push(...checkPdfPages([page], placed, [drawn[i]]).map((problem) => `${notationText(batch[i])}: ${problem}`));
      });
    }
    expect(refused).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(1000);
  }, 900_000);

  // Typst set each of these notations, so the PDF check must take every one that fits its place and inks nothing else.
  it.each(SMALL_TO_LARGE)("passes the PDF check for random nested notation that fits, in a slot and in a story, in the role %s", async (role) => {
    const notations = fc.sample(nested(3), { numRuns: 150, seed: 7 }).filter((n) => read(n).ok);
    const frame = framePage();
    const pages = notations.flatMap((n, i): PageModel[] => [
      { ...frame, id: `${frame.id}-slot-${i}`, regions: [...frame.regions, notationSlot(frame, "slot-7", { x: 100, y: 150, w: 420, h: 300 }, n, role)] },
      { ...frame, id: `${frame.id}-story-${i}`, regions: [...frame.regions, storySlot(frame, "slot-story", { x: 60, y: 150, w: 500, h: 300 }, [wordToken("Find"), notationToken(n), wordToken("now.")], role)] },
    ]);
    const { pdf, texts, images } = await renderer.render(pages);
    const placed = placeTexts(pages, texts);
    const drawn = readPdf(pdf);
    if (typeof drawn === "string") throw new Error(drawn);
    let checked = 0;
    const refused = pages.flatMap((page, i) => {
      const own = { texts: placed.texts.filter((t) => t.page === page), flows: placed.flows.filter((f) => f.page === page), maths: placed.maths.filter((m) => m.page === page), problems: [] };
      if (checkFit(own).length > 0 || checkImages([page], [images[i]]).length > 0) return [];
      checked++;
      return checkPdfPages([page], placed, [drawn[i]]).map((problem) => `${notationText(notations[Math.floor(i / 2)])}: ${problem}`);
    });
    expect(refused).toEqual([]);
    expect(checked).toBeGreaterThan(pages.length / 3);
  }, 120_000);

  it("fails a stacked fraction that is taller than a line of a story", async () => {
    const page = withStory([...words("Sam pours"), notationToken({ kind: "mixed", whole: num("1"), num: num("1"), den: num("2") }), ...words("cups.")]);
    expect((await fitOf(renderer, page)).join("\n")).toMatch(/the token "1 1⁄2" of "slot-story" is [\d.]+ points high and a line of its text is [\d.]+/);
  });
});
