import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mathToken, wordToken, type DrawnText, type Ink, type PageModel, type Rect } from "../contract";
import { notationText, type Notation } from "../notation";
import { checkPdf } from "../testing/drawn-checks";
import { fillOf, mathGlyphOf, pagesPdf, pdfFile, pdfPageOf, type FakePage } from "../testing/fake-pdf";
import { reportedTexts } from "../testing/fake-typesetter";
import { divisionBook, exampleSheetBook, exampleSheetInput, factsBook, goodPages } from "../testing/sample";
import { planBook } from "../build/build-book";
import carrySnapshot from "../fixtures/snapshot.json";
import carryRequest from "../fixtures/book.json";
import { TEXT_INKS, TYPE_ROLES } from "../type-roles";
import { EPSILON, inside } from "./rects";
import type { Segment } from "./cff";
import { readMathFont } from "../testing/math-table";

const pages = goodPages();
const [front] = pages;
const texts = reportedTexts(pages);
/** The problems of the front page alone, when its part of the PDF is another one. */
const problems = (change: (page: FakePage) => unknown, options?: Parameters<typeof pdfFile>[1]) => {
  const page = pdfPageOf(front);
  change(page);
  return checkPdf([front], reportedTexts([front]), pdfFile([page], options));
};
/** The command that draws the title of the heading: the unit code before it is in another font. */
const TITLE = " 14.5 Tf";
/** The first command that draws a text, an outline or a fill of the page, after the paper. */
const indexOf = ({ commands }: FakePage, sign: string) => commands.findIndex((c, i) => i > 0 && c.includes(sign));
const edit = (sign: string, from: string | RegExp, to: string) => (page: FakePage) => {
  const i = indexOf(page, sign);
  const changed = page.commands[i].replace(from, to);
  if (changed === page.commands[i]) throw new Error("no change");
  page.commands[i] = changed;
};

// The carry boxes of a worked example and the carry places have dashed borders (engine s30): each dash and each gap of
// the print rules, starting at the start of the path, as Typst writes them ("[4.5 2.25]0 d").
describe("the dashed borders of a carry page in the PDF", () => {
  const carryFront = ((): PageModel => {
    const input = exampleSheetInput();
    const sheetFront = (input.snapshot as typeof carrySnapshot).sheets[0].front as { rows: { limits: unknown }[] };
    for (const row of sheetFront.rows) row.limits = structuredClone(sheetFront.rows[1].limits);
    const plan = planBook(input);
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    return plan.pages[0];
  })();
  const dashed = carryFront.regions.flatMap((r) => r.ink).filter((i) => i.kind === "outline" && i.dash);
  const carryProblems = (change: (page: FakePage) => unknown) => {
    const page = pdfPageOf(carryFront);
    change(page);
    return checkPdf([carryFront], reportedTexts([carryFront]), pdfFile([page]));
  };
  const dashCommand = (page: FakePage) => page.commands.findIndex((c) => c.includes("]0 d"));
  const editDash = (to: string) => (page: FakePage) => { page.commands[dashCommand(page)] = page.commands[dashCommand(page)].replace("[4.5 2.25]0 d", to); };

  it("draws the dashes of the model", () => {
    expect(dashed.length).toBeGreaterThan(0);
    expect(carryProblems(() => undefined)).toEqual([]);
  });

  it.each<[string, string, RegExp]>([
    ["draws a dashed border solid", "", /the PDF draws an outline of 1 at .* and the model has a dashed outline \(4\.5, 2\.25\) of 1 at/],
    ["draws other dashes", "[3 3]0 d", /the PDF draws a dashed outline \(3, 3\) of 1 at .* and the model has a dashed outline \(4\.5, 2\.25\) of 1 at/],
    ["moves the start of its dashes", "[4.5 2.25]1 d", /^The PDF moves the start of the dashes of an outline\.$/],
  ])("%s: the book stops", (_name, to, problem) => expect(carryProblems(editDash(to)).join("\n")).toMatch(problem));

  it("draws a solid border dashed: the book stops", () => {
    const problem = carryProblems((page) => {
      const i = page.commands.findIndex((c, n) => n > 0 && c.includes(" w 4 M ") && !c.includes("]0 d"));
      page.commands[i] = page.commands[i].replace(" w 4 M ", " w 4 M[4.5 2.25]0 d ");
    });
    expect(problem.join("\n")).toMatch(/the PDF draws a dashed outline \(4\.5, 2\.25\) of [\d.]+ at .* and the model has an outline of/);
  });
});

describe("the PDF of a book", () => {
  it("draws exactly the model", () => {
    expect(checkPdf(pages, texts, pagesPdf(pages))).toEqual([]);
    const { pages: facts } = factsBook();
    expect(checkPdf(facts, reportedTexts(facts), pagesPdf(facts))).toEqual([]);
    const { pages: divisions } = divisionBook();
    expect(checkPdf(divisions, reportedTexts(divisions), pagesPdf(divisions))).toEqual([]);
  });

  it("draws flow text piece by piece", () => {
    const ink: Ink = { kind: "flow", rect: { x: 100, y: 100, w: 44, h: 60 }, role: "body-large", tokens: [wordToken("hand-woven"), mathToken("5 + 5")] };
    const flow: PageModel = { ...front, regions: [{ ...front.regions[0], ink: [ink] }] };
    expect(checkPdf([flow], reportedTexts([flow]), pagesPdf([flow]))).toEqual([]);
    const other: PageModel = { ...flow, regions: [{ ...front.regions[0], ink: [{ ...ink, tokens: [wordToken("hand-woven"), mathToken("5 + 6")] }] }] };
    expect(checkPdf([flow], reportedTexts([flow]), pagesPdf([other]))).toEqual([expect.stringMatching(/^Page 381: the PDF draws the text "5 \+ 6" at .* and the model has the text "5 \+ 5" at/)]);
  });

  it("may hold its drawing commands packed, and kerning", () => {
    expect(problems(edit("Tm", /\[<(\w{4})(\w{4})(\w{4})/, "[<$1>20<$2>-25<$3>5<"), { packed: true })).toEqual([]);
  });

  it("may move a letter as far as the kerning of its fonts", () => {
    expect(problems(edit(TITLE, /\[<(\w{4})(\w{4})(\w{4})(\w{4})(\w{4})(\w{4})(\w{4})/, "[<$1>160<$2>-30<$3>-30<$4>-30<$5>-30<$6>-30<$7>-10<"))).toEqual([]);
  });

  it("limits letter moves relative to the fact role's tracking", () => {
    const ink: Ink = { kind: "text", rect: { x: 100, y: 100, w: 60, h: 28 }, role: "horizontal-fact", text: "123", align: "left" };
    const model = { ...front, regions: [{ ...front.regions[0], ink: [ink] }] };
    const page = pdfPageOf(model);
    // The moves cancel. A move of -30 would pass the kerning limit of an untracked role.
    edit("Tm", "[<003100320033>]", "[<0031>-30<0032>30<0033>]")(page);
    expect(checkPdf([model], reportedTexts([model]), pdfFile([page]))).toEqual([
      "The PDF moves a letter -30 thousandths of its size, which no font of a book does.",
    ]);
  });

  it.each<[string, (page: FakePage) => unknown, RegExp]>([
    ["has a page of another size", (p) => { p.w = 611; }, /^Page 381: the page of the PDF is 611 by 792 points and must be 612 by 792\.$/],
    ["is turned", (p) => { p.more = "/Rotate 90"; }, /^The PDF has a page with "Rotate", which no page of a book has\.$/],
    ["has a note on it", (p) => { p.more = "/Annots[]"; }, /^The PDF has a page with "Annots"/],
    ["is cut", (p) => { p.more = "/CropBox[0 0 300 300]"; }, /^The PDF has a page with "CropBox"/],
    ["draws a text in another place", edit(TITLE, /-1 156\.25 /, "-1 157.25 "), /^Page 381: the PDF draws the text "Multiplying 2 digits by 1 digit" at \(157\.25, 49\.85\) in Geist of 14\.5 points and weight 600 and the model has the text "Multiplying 2 digits by 1 digit" at \(156\.25, 49\.85\) in Geist of 14\.5 points and weight 600\.$/],
    ["draws a text in another size", edit(TITLE, " 14.5 Tf", " 14 Tf"), /in Geist of 14 points and weight 600 and the model has/],
    ["draws a text in another weight", edit(TITLE, "/f3x", "/f1x"), /in Geist of 14\.5 points and weight 400 and the model has/],
    ["draws another digit", edit("<0032>", "<0032>", "<0033>"), /^Page 381: the PDF draws the text "3" at .* and the model has the text "2" at/],
    ["draws a text wider than it wants", edit(TITLE, "x31x14.5", "x30x14.5"), /^Page 381: the PDF draws the text "Multiplying 2 digits by 1 digit" \d+\.\d+ points wide and it wants 8\.$/],
    ["moves a letter and moves it back", edit("Tm", /\[<(\w{4})(\w{4})/, "[<$1>400<$2>-400<"), /^The PDF moves a letter 400 thousandths of its size, which no font of a book does\.$/],
    ["moves a letter the other way and back", edit("Tm", /\[<(\w{4})(\w{4})/, "[<$1>-40<$2>40<"), /^The PDF moves a letter -40 thousandths/],
    ["moves a letter in small steps", edit("Tm", /\[<(\w{4})(\w{4})/, "[<$1>200 200<$2>-30<"), /^The PDF moves a letter 400 thousandths/],
    ["moves a letter, has an empty text and moves it again", edit("Tm", /\[<(\w{4})(\w{4})/, "[<$1>200<>200<$2>-400<"), /^The PDF moves a letter 400 thousandths/],
    ["moves after an empty first text", edit("Tm", "Tm[<", "Tm[<>100<"), /^The PDF moves the start of a text\.$/],
    ["moves before an empty last text", edit("Tm", /\]TJ/, " 5<>]TJ"), /^The PDF moves the end of a text\.$/],
    ["chooses its colour space again before it paints", (p) => { p.commands[0] = p.commands[0].replace("/c0 cs 1 scn", "/c0 cs 1 scn /c0 cs"); }, /^Page 381: the paper of the PDF is not white\.$/],
    ["cuts the corners of its outlines", edit(" w 4 M", " w 4 M", " w 1 M"), /^The PDF cuts the corners of its outlines\.$/],
    ["cuts the corners at the limit", edit(" w 4 M", " w 4 M", " w 1.41421 M"), /^The PDF cuts the corners of its outlines\.$/],
    ["moves its first letter", edit("Tm", "Tm[<", "Tm[100<"), /^The PDF moves the start of a text\.$/],
    ["moves after its last letter", edit("Tm", /\]TJ/, " 0.5]TJ"), /^The PDF moves the end of a text\.$/],
    ["moves a shape after its path", (p) => { const i = p.commands.length - 1; p.commands[i] = p.commands[i].replace(/\nf\n/, "\nq 1 0 0 -1 5 5 cm f Q\n"); }, /^The PDF has a shape that is not painted at once\.$/],
    ["leaves a text out", (p) => p.commands.splice(indexOf(p, "Tm"), 1), /^Page 381: the PDF draws the text "Multiplying 2 digits.*and the model has the text "3-20"/],
    ["leaves the last square out", (p) => p.commands.pop(), /^Page 381: the PDF draws nothing and the model has a fill at/],
    ["draws a square more", (p) => p.commands.push(fillOf({ x: 300, y: 300, w: 1, h: 1 }, 792)), /^Page 381: the PDF draws a fill at \(300, 300, 1 by 1\) and the model has nothing\.$/],
    ["draws a thicker border", edit(" w 4 M", " 1 w", " 3 w"), /^Page 381: the PDF draws an outline of 3 at .* and the model has an outline of 1 at/],
    ["draws a border in another place", edit(" w 4 M", /-1 148 /, "-1 149 "), /draws an outline of 1 at \(149, 173, 80\.2\d* by 40\) with round corners of 3 and the model has an outline of 1 at \(148, 173, 80\.2\d* by 40\) with round corners of 3/],
    ["draws a smaller fill", (p) => { const i = p.commands.length - 1; p.commands[i] = p.commands[i].replace(/(\d+\.\d+) 0 l/, "1 0 l"); }, /the PDF draws a (fill|shape)|The PDF has a shape/],
    ["draws in grey", edit(TITLE, "0.047058823529411764 scn", "0.5 scn"), /^Page 381: the PDF draws the text "Multiplying 2 digits by 1 digit" in the grey 0\.5, and its role "page-title" has 0\.05\.$/],
    ["draws a fill in white", (p) => { const i = p.commands.length - 1; p.commands[i] = p.commands[i].replace("0 scn", "1 scn"); }, /^Page 381: the PDF draws a fill .* in the grey 1, and it must be black\.$/],
    ["draws a border in grey", edit(" w 4 M", "0 SCN", "0.9 SCN"), /in the grey 0\.9/],
    ["has grey paper", (p) => { p.commands[0] = p.commands[0].replace("1 scn", "0.98 scn"); }, /^Page 381: the paper of the PDF is not white\.$/],
    ["has no paper", (p) => p.commands.shift(), /^Page 381: the paper of the PDF is not white\.$/],
    ["draws nothing", (p) => { p.commands = []; }, /^Page 381: the paper of the PDF is not white\.$/],
    ["turns a text", edit("Tm", "q 1 0 0 -1", "q 0 1 1 0"), /^The PDF turns, tilts or scales what it draws\.$/],
    ["scales a fill", (p) => { p.commands.push(fillOf({ x: 300, y: 300, w: 1, h: 1 }, 792).replace("q 1 0 0 -1", "q 2 0 0 -2")); }, /^The PDF turns, tilts or scales what it draws\.$/],
    ["draws a shape that is no rectangle", (p) => p.commands.push("q 1 0 0 -1 0 0 cm/c0 cs 0 scn 0 0 m 5 0 l 5 5 l\nh\nf\nQ"), /^The PDF has a shape that is not a rectangle\.$/],
    // One curve and a stroke leave two points of path: they must not read as a straight line of notation (a bowed bar).
    ["strokes an open curve", (p) => p.commands.push("q 1 0 0 -1 0 0 cm/c0 CS 0 SCN 1 w 4 M 300 300 m 310 290 320 290 330 300 c\nS\nQ"), /^The PDF has a shape that is not a rectangle\.$/],
    ["draws text as outlines", edit("Tm", "0 Tr", "1 Tr"), /^The PDF has the drawing command "Tr" with 1, which no page of a book has\.$/],
    ["cuts what it draws", (p) => p.commands.unshift("0 0 m 5 0 l 5 5 l 0 5 l h W n"), /^The PDF has the drawing command "W", which no page of a book has\.$/],
    ["draws a picture", (p) => p.commands.push("/x0 Do"), /^The PDF has the drawing command "Do"/],
    ["draws a colour", edit("Tm", "0.047058823529411764 scn", "1 0 0 scn"), /^The PDF has a colour that is not a grey\.$/],
    ["draws a text in a font of another family", edit(TITLE, "/f3x", "/f6x"), /in Geist Mono of 14\.5 points and weight 600 and the model has the text "Multiplying 2 digits by 1 digit" at \(156\.25, 49\.85\) in Geist of 14\.5/],
    ["draws a text in a font outside the type table", (p) => { p.commands[indexOf(p, TITLE)] = p.commands[indexOf(p, TITLE)].replace("/f3x", "/f8x"); }, /in GeistMono-Medium of 14\.5 points and weight NaN and the model has/],
    ["draws a text in the grey of another role", edit(TITLE, "0.047058823529411764 scn", "0.3254902 scn"), /in the grey 0\.325\d*, and its role "page-title" has 0\.05\.$/],
    ["draws a fill in the grey of a text", (p) => { const i = p.commands.length - 1; p.commands[i] = p.commands[i].replace("0 scn", "0.3254902 scn"); }, /^Page 381: the PDF draws a fill .* in the grey 0\.325\d*, and it must be black\.$/],
    ["has see-through ink", (p) => p.commands.push("/g0 gs"), /^The PDF has the drawing command "gs"/],
    ["has a character that it does not name", edit("<0032>", "<0032>", "<4444>"), /^The PDF has a character that it does not name\.$/],
    ["has a font that it does not name", edit(TITLE, "/f3x", "/g3x"), /^The PDF has a font that it does not name\.$/],
    ["has a command with no end", (p) => p.commands.push("(abc"), /^The PDF cannot be read\.$/],
  ])("%s: the book stops", (_name, change, problem) => {
    const found = problems(change);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(problem);
  });

  it("has a colour space of more than grey: the book stops", () => {
    expect(problems(() => {}, { colours: 3 })).toEqual(["The PDF has a colour that is not a grey."]);
  });

  it("does something when it is opened: the book stops", () => {
    expect(problems(() => {}, { catalog: "/OpenAction 2 0 R" })).toEqual(['The PDF has a catalog with "OpenAction", which no page of a book has.']);
  });

  it("has pages too few, too many or in another order: the book stops", () => {
    expect(checkPdf(pages, texts, pagesPdf([front]))).toEqual(["The PDF has 1 pages and the book has 2."]);
    expect(checkPdf(pages, texts, pagesPdf([...pages, front]))).toEqual(["The PDF has 3 pages and the book has 2."]);
    expect(checkPdf(pages, texts, pagesPdf([...pages].reverse()))).toHaveLength(2);
  });

  it("keeps the size of a text from before a state that it saves", () => {
    // A size inside q and Q is not the size after Q: drawn in 18 points, the heading must say 14.5 and fails.
    const after = problems(edit(TITLE, /(\/f[\w.]+) 14\.5 Tf 1 0 0 -1 0 0 Tm/, "$1 14.5 Tf q $1 18 Tf Q 1 0 0 -1 0 0 Tm"));
    expect(after).toEqual([]);
    const inside = problems(edit(TITLE, /(\/f[\w.]+) 14\.5 Tf 1 0 0 -1 0 0 Tm/, " q $1 14.5 Tf Q $1 18 Tf 1 0 0 -1 0 0 Tm"));
    expect(inside.join()).toMatch(/of 18 points/);
  });

  it("starts each colour space with black, for the lines and for the paint apart", () => {
    // A grey line, then its colour space again: the line is black. A grey paint stays grey when the lines get a space.
    expect(problems(edit(" w 4 M", "/c0 CS 0 SCN", "/c0 CS 0.9 SCN /c0 CS"))).toEqual([]);
    expect(problems(edit("Tm", "/c0 cs 0.047058823529411764 scn", "/c0 cs 0.5 scn /c0 CS")).join()).toMatch(/in the grey 0\.5/);
  });

  it("may have corners that the miter limit keeps", () => {
    expect(problems(edit(" w 4 M", " w 4 M", " w 1.42 M"))).toEqual([]);
  });

  it("names each page in its list one time", () => {
    const file = Buffer.from(pagesPdf(pages)).toString("latin1");
    // The second page is the first one again: the file keeps its length, so its table stays right.
    const twice = file.replace(/\/Kids\[(\d+) 0 R (\d+) 0 R\]/, (all, one: string, two: string) => (one.length === two.length ? `/Kids[${one} 0 R ${one} 0 R]` : all));
    expect(twice).not.toBe(file);
    expect(checkPdf(pages, texts, Buffer.from(twice, "latin1"))).toEqual(["The PDF names a page more than one time."]);
  });

  it("has letters as wide as the fonts of Typst make them, and no wider", () => {
    // Typst writes each width of a letter as a float of 32 bits: off by at most 0.000061 thousandths of the size, also each move.
    expect(problems(() => {}, { widthError: 0.000122 })).toEqual([]);
    expect(problems(() => {}, { widthError: -0.000122 })).toEqual([]);
    expect(problems(() => {}, { widthError: 0.00014 })).toEqual([expect.stringMatching(/^Page 381: the PDF draws the text "3-20" 8 points wide and it wants 8\.$/)]);
  });

  it.each<[string, Uint8Array]>([
    ["no bytes", new Uint8Array()],
    ["text", Buffer.from("%PDF-1.7 nothing")],
    ["half of a file", pagesPdf(pages).subarray(0, 9000)],
    ["a table in another place", Buffer.from(Buffer.from(pagesPdf(pages)).toString("latin1").replace(/startxref\n\d+/, "startxref\n17"), "latin1")],
    ["a page tree with no end", Buffer.from(Buffer.from(pagesPdf(pages)).toString("latin1").replace(/Kids\[\d+ 0 R/, "Kids[2 0 R"), "latin1")],
    ["an object that is not there", Buffer.from(Buffer.from(pagesPdf(pages)).toString("latin1").replace(/Kids\[\d+ 0 R/, "Kids[999 0 R"), "latin1")],
  ])("%s is no PDF of a book", (_name, pdf) => {
    expect(checkPdf(pages, texts, pdf)).toEqual(["The PDF cannot be read."]);
  });
});

/**
 * A page with one notation, whose box Typst reports at `box`: its line is 4 points above the bottom of the box. The report
 * names the notation `reported`, which is the one of the model unless a test gives another one with the same text.
 */
function notationPage(notation: Notation, box: Rect, reported = notation) {
  const model: PageModel = { ...front, regions: [{ ...front.regions[0], ink: [{ kind: "math", rect: box, role: NOTATION_ROLE, notation, align: "left" }] }] };
  const line = box.y + box.h - 4;
  const report: DrawnText[] = [{ sheet: 1, x: box.x, y: box.y, text: notationText(reported), font: "STIX Two Math", size: NOTATION_SIZE, weight: 400, tracking: 0, start: { x: box.x, y: line }, end: { x: box.x + box.w, y: line }, natural: { w: box.w, capitals: 0, above: box.h - 4, below: 4 }, flow: null, notation: reported }];
  /**
   * What the PDF check says when the page draws these commands for the notation. Each glyph of the math font is a synthetic
   * block (fake-cff.ts), or the outline that `outlines` gives for its code.
   */
  const checkWith = (outlines: ReadonlyMap<number, readonly Segment[]>, ...commands: string[]) => {
    const page = pdfPageOf({ ...model, regions: [] });
    page.commands.push(...commands);
    return checkPdf([model], report, pdfFile([page], { mathOutlines: outlines }));
  };
  const check = (...commands: string[]) => checkWith(new Map(), ...commands);
  /** The same, for the PDF file changed by `edit`. */
  const checkEdited = (edit: (file: string) => string, ...commands: string[]) => {
    const page = pdfPageOf({ ...model, regions: [] });
    page.commands.push(...commands);
    return checkPdf([model], report, Buffer.from(edit(Buffer.from(pdfFile([page])).toString("latin1")), "latin1"));
  };
  return { model, check, checkWith, checkEdited };
}

/** The pinned math font, whose outlines a test can give to codes of the fake math font. */
const MATH = readMathFont();
/** The part of the assembly of a tall sign, from the bottom up, or one of its sizes, as a glyph of the pinned font. */
const part = (sign: string, k: number) => MATH.vertical(sign)?.parts[k]?.glyph ?? Number.NaN;
/** Outlines of the pinned font for codes: each code draws the glyph of a character, or a glyph by its number. */
const outlinesOf = (codes: Readonly<Record<string, string | number>>): Map<number, readonly Segment[]> =>
  new Map(Object.entries(codes).map(([code, glyph]) => [code.codePointAt(0) ?? -1, MATH.outlines.segments(typeof glyph === "number" ? glyph : MATH.glyphOfChar(glyph) ?? -1) ?? []]));
type End = readonly [number, number];
/**
 * The role of the notation of `notationPage`: one of 12 points, so that a mark on its line is 12 points, an exponent 8.4
 * (0.7 of it) and the index of a root 6.6 (0.55 of it). Its grey, as the PDF writes it.
 */
const NOTATION_ROLE = "instruction";
const NOTATION_SIZE = TYPE_ROLES[NOTATION_ROLE].size;
const NOTATION_GREY = TEXT_INKS[TYPE_ROLES[NOTATION_ROLE].ink] / 255;
const strokeOf = (from: End, to: End, width = 1) => `q 1 0 0 -1 0 792 cm/c0 CS ${NOTATION_GREY} SCN ${width} w ${from.join(" ")} m ${to.join(" ")} l\nS\nQ`;
const glyph = (character: string, x: number, y: number, size = NOTATION_SIZE) => mathGlyphOf(character, x, y, size, 792, NOTATION_GREY);
/** A mark of an exponent: 0.7 of the size of its base. */
const script = (character: string, x: number, y: number) => glyph(character, x, y, 0.7 * NOTATION_SIZE);

describe("the round corners in the PDF", () => {
  // Only the note (4.5 points) and the worked example and carry boxes (2.25 points) are round: the PDF draws a round corner
  // exactly where the model has one, with its radius, and nowhere else.
  const notePage = (): PageModel => {
    const snapshot = structuredClone(carrySnapshot);
    for (const row of snapshot.sheets[0].front.rows) row.items = 3;
    Object.assign(snapshot.sheets[0].front, { note: { text: "Line up the ones first." } });
    const plan = planBook({ snapshot, book: carryRequest });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    return plan.pages[0];
  };
  /** The same page with the first ink of the first region of `role` given `radius`: what a PDF that draws it so shows. */
  const rounded = (page: PageModel, role: string, radius: number | undefined): PageModel => {
    const copy = structuredClone(page);
    const region = copy.regions.find((r) => r.role === role)!;
    const at = region.ink.findIndex((i) => i.kind === "fill" || i.kind === "outline");
    region.ink[at] = { ...region.ink[at], radius } as Ink;
    return copy;
  };
  const check = (page: PageModel, drawn: PageModel) => checkPdf([page], reportedTexts([page]), pagesPdf([drawn]));

  it("passes the note panel and the worked example box with their round corners", () => {
    const note = notePage();
    expect(note.regions.find((r) => r.role === "note")?.ink[0]).toMatchObject({ kind: "fill", radius: 4.5 });
    expect(check(note, note)).toEqual([]);
    const [example] = exampleSheetBook().pages;
    expect(example.regions.find((r) => r.role === "example")?.ink[0]).toMatchObject({ kind: "outline", radius: 2.25 });
    expect(check(example, example)).toEqual([]);
  });

  it.each<[string, () => [PageModel, PageModel], RegExp]>([
    ["an answer box with the corners of a note", () => [front, rounded(front, "answer", 4.5)], /^Page 381: the PDF draws an outline of 1 at \(148, 173, .*\) with round corners of 4\.5 and the model has an outline of 1 at \(148, 173, [^)]*\) with round corners of 3\.$/],
    ["a square answer box", () => [front, rounded(front, "answer", undefined)], /^Page 381: the PDF draws an outline of 1 at \(148, 173, [^)]*\) and the model has an outline of 1 at \(148, 173, [^)]*\) with round corners of 3\.$/],
    ["a worked example box with the corners of a note", () => { const [page] = exampleSheetBook().pages; return [page, rounded(page, "example", 4.5)]; }, /the PDF draws an outline of 1 at .* with round corners of 4\.5 and the model has an outline of 1 at .* with round corners of 2\.25\./],
    ["a worked example box with square corners", () => { const [page] = exampleSheetBook().pages; return [page, rounded(page, "example", undefined)]; }, /the PDF draws an outline of 1 at \([^)]*\) and the model has an outline of 1 at .* with round corners of 2\.25\./],
    ["a note panel with the corners of a worked example", () => { const page = notePage(); return [page, rounded(page, "note", 2.25)]; }, /the PDF draws a fill at .* with round corners of 2\.25 and the model has a fill at .* with round corners of 4\.5\./],
  ])("%s: the book stops", (_name, pages, problem) => {
    const [page, drawn] = pages();
    const found = check(page, drawn);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(problem);
  });

  // A grid of two lines asks for the labels ① and ② (graph-ink.ts): the fake PDF names both characters, as Typst does.
  it("reads the circled digits of a grid of two lines", () => {
    const [page] = goodPages();
    const rect = { x: 300, y: 690, w: 220, h: 16 };
    page.regions.push({ id: `${page.id}/graph-note`, role: "graph", rect, item: null, part: null, ink: [{ kind: "text", rect, role: "small-body", text: "Use ① for the first and ② for the second.", align: "left" }] });
    expect(checkPdf([page], reportedTexts([page]), pdfFile([pdfPageOf(page)]))).toEqual([]);
  });

  // The ends of each corner and the box stay where they are; only the control points of one corner move inward. The corner
  // is then not a quarter of a circle, though its ends and its radius read the same.
  it("stops the book for a corner whose control points do not draw a quarter of a circle", () => {
    const page = notePage();
    const drawn = pdfPageOf(page);
    const at = drawn.commands.findIndex((c) => c.includes(` ${244 / 255} scn`) && c.includes(" c"));
    expect(at).toBeGreaterThan(0);
    const before = drawn.commands[at];
    drawn.commands[at] = before.replace(/ l (\S+) (\S+) (\S+) (\S+) (\S+) (\S+) c/, (_all, x1, y1, x2, y2, x3, y3) => ` l ${Number(x1) - 1} ${Number(y1) + 1} ${Number(x2) - 1} ${Number(y2) + 1} ${x3} ${y3} c`);
    expect(drawn.commands[at]).not.toBe(before);
    expect(checkPdf([page], reportedTexts([page]), pdfFile([drawn])).join("\n")).toMatch(/has a shape that is not a rectangle/);
    expect(checkPdf([page], reportedTexts([page]), pdfFile([pdfPageOf(page)])).join("\n")).toBe("");
  });

  // The control points stand at a quarter-circle distance from the ends, but each along the other edge: the corner bends
  // inward, though its ends, its radius and the distances of its control points read the same.
  it("stops the book for a corner whose tangents are swapped", () => {
    const page = notePage();
    const drawn = pdfPageOf(page);
    const at = drawn.commands.findIndex((c) => c.includes(` ${244 / 255} scn`) && c.includes(" c"));
    const before = drawn.commands[at];
    drawn.commands[at] = before.replace(/(\S+) (\S+) l (\S+) (\S+) (\S+) (\S+) (\S+) (\S+) c/, (_all, fx, fy, x1, _y1, _x2, _y2, tx, ty) => {
      const k = Number(x1) - Number(fx);
      return `${fx} ${fy} l ${fx} ${Number(fy) + k} ${Number(tx) - k} ${ty} ${tx} ${ty} c`;
    });
    expect(drawn.commands[at]).not.toBe(before);
    expect(checkPdf([page], reportedTexts([page]), pdfFile([drawn])).join("\n")).toMatch(/has a shape that is not a rectangle/);
  });
});

describe("the strokes of notation in the PDF", () => {
  // A root whose box Typst reports at (100, 100, 20 by 20): its bar is a stroke that must be painted inside that box,
  // from the right side of its sign (at 110) across its digit. A root does not say where its bar is, so any stroke inside the box is its bar.
  const notation: Notation = { kind: "root", radicand: { kind: "num", text: "2" }, index: null };
  const box: Rect = { x: 100, y: 100, w: 20, h: 20 };
  const { check } = notationPage(notation, box);
  const stroked = (from: End, to: End, width: number) => check(glyph("√", 102, 118), strokeOf(from, to, width), glyph("2", 110, 118));
  // A stroke outside the box is not a part of the notation, which then has no bar.
  const outside = /^Page 381: the PDF draws the notation "√\(2\)" as "√" and it must draw "√", a bar and "2"\.$/;
  // A stroke inside the box that is not level is the bar of the root, in the wrong place.
  const slanted = 'Page 381: the PDF draws the notation "√(2)" with the bar of the root "√(2)" not level.';

  it.each<[string, End, End, number, RegExp | string | null]>([
    ["a bar in the middle", [110, 110], [118, 110], 1, null],
    ["a bar whose paint touches the top", [110, 100.5], [118, 100.5], 1, null],
    ["a bar whose middle is inside and whose paint is above the box", [102, 99.5], [118, 99.5], 1, outside],
    ["a bar whose paint is below the box", [102, 119.6], [118, 119.6], 1, outside],
    ["a bar whose flat end is past the left side", [99.6, 110], [118, 110], 1, outside],
    ["a stroke down the right side, painted inside", [119.5, 102], [119.5, 118], 1, slanted],
    ["a stroke down the right side, painted past it", [119.8, 102], [119.8, 118], 1, outside],
    ["a slanted stroke inside", [101, 101], [119, 119], 1, slanted],
    ["a slanted stroke whose corner is outside", [100.2, 100.2], [119.8, 119.8], 1, outside],
  ])("%s", (_name, from, to, width, problem) => {
    const found = stroked(from, to, width);
    if (problem === null) expect(found).toEqual([]);
    else expect(found).toEqual([typeof problem === "string" ? problem : expect.stringMatching(problem)]);
  });

  it("passes a straight stroke exactly when the rectangle it paints is inside the box", () => {
    const at = fc.integer({ min: 9000, max: 13000 }).map((n) => n / 100);
    fc.assert(fc.property(at, at, at, fc.integer({ min: 1, max: 300 }).map((n) => n / 100), fc.boolean(), (along1, along2, across, width, flat) => {
      // A stroke of no length paints nothing: a PDF of a book sets no line caps.
      fc.pre(along1 !== along2);
      const [low, high] = [Math.min(along1, along2), Math.max(along1, along2)];
      const painted: Rect = flat ? { x: low, y: across - width / 2, w: high - low, h: width } : { x: across - width / 2, y: low, w: width, h: high - low };
      // Away from the edge of what is allowed, so that the rounding of the reader cannot decide it.
      const edges = [painted.x - box.x, painted.y - box.y, box.x + box.w - painted.x - painted.w, box.y + box.h - painted.y - painted.h];
      fc.pre(edges.every((e) => Math.abs(e + EPSILON) > 1e-6));
      const ends: [End, End] = flat ? [[along1, across], [along2, across]] : [[across, along1], [across, along2]];
      // A stroke inside the box can still be a bar in the wrong place: this property is only about the paint.
      expect(stroked(...ends, width).some((found) => outside.test(found))).toBe(!inside(painted, box));
    }));
  });
});

describe("the characters of notation in the PDF", () => {
  // Each mark is drawn 9 points after the one before it, on the line of a box at (100, 100, 80 by 30): a character in the
  // math font, or a bar across the middle of the box.
  const box: Rect = { x: 100, y: 100, w: 80, h: 30 };
  const marks = (...drawn: string[]) => drawn.map((m, i) => (m === "bar" ? strokeOf([101 + 9 * i, 110], [109 + 9 * i, 110]) : glyph(m, 101 + 9 * i, 126)));
  const num = (text: string): Notation => ({ kind: "num", text });
  const stacked = (n: string, d: string): Notation => ({ kind: "frac", form: "stacked", num: num(n), den: num(d) });
  const root: Notation = { kind: "root", radicand: num("2"), index: null };

  it("passes a root that draws its characters and strokes in the order of Typst", () => {
    // The bar starts at the right side of the sign and reaches across the 2: each is 8 points wide.
    expect(notationPage(root, box).check(glyph("√", 101, 126), strokeOf([109, 110], [127, 110]), glyph("2", 119, 126))).toEqual([]);
  });

  it.each<[string, Notation, string[], string]>([
    ["the bar of a fraction and no numbers", stacked("3", "4"), ["bar"], 'the PDF draws the notation "3⁄4" as a bar and it must draw "3", "4" and a bar'],
    ["a fraction with one digit missing", stacked("12", "34"), ["1", "2", "3", "bar"], 'the PDF draws the notation "12⁄34" as "1", "2", "3" and a bar and it must draw "1", "2", "3", "4" and a bar'],
    ["a fraction with a wrong digit", stacked("3", "4"), ["3", "5", "bar"], 'the PDF draws the notation "3⁄4" as "3", "5" and a bar and it must draw "3", "4" and a bar'],
    ["a fraction upside down", stacked("3", "4"), ["4", "3", "bar"], 'the PDF draws the notation "3⁄4" as "4", "3" and a bar and it must draw "3", "4" and a bar'],
    ["a fraction with no bar", stacked("3", "4"), ["3", "4"], 'the PDF draws the notation "3⁄4" as "3" and "4" and it must draw "3", "4" and a bar'],
    ["a fraction with a bar more", stacked("3", "4"), ["3", "4", "bar", "bar"], 'the PDF draws the notation "3⁄4" as "3", "4", a bar and a bar and it must draw "3", "4" and a bar'],
    ["a root with no root sign", root, ["bar", "2"], 'the PDF draws the notation "√(2)" as a bar and "2" and it must draw "√", a bar and "2"'],
    ["a small digit 2 below the line for the digit 2", num("123"), ["1", "₂", "3"], 'the PDF draws the notation "123" as "1", "₂" and "3" and it must draw "1", "2" and "3"'],
    ["a wide digit 2 for the digit 2", num("123"), ["1", "２", "3"], 'the PDF draws the notation "123" as "1", "２" and "3" and it must draw "1", "2" and "3"'],
  ])("refuses %s", (_name, notation, drawn, problem) => {
    expect(notationPage(notation, box).check(...marks(...drawn))).toEqual([`Page 381: ${problem}.`]);
  });

  it("takes the pieces of a tall sign, one above the other at one place, as one sign, and two signs side by side as two", () => {
    const { checkWith } = notationPage({ kind: "abs", body: num("7") }, box);
    // Each piece is the bar of the pinned font, 11.1 points of ink at 12 points: Typst repeats it, each 9 points above the
    // one before it, so that they overlap.
    const check = (...commands: string[]) => checkWith(outlinesOf({ "|": "|" }), ...commands);
    const bar = (x: number, y: number) => glyph("|", x, y);
    // Typst draws the pieces from the bottom up.
    expect(check(bar(101, 126), bar(101, 117), glyph("7", 110, 126), bar(119, 126), bar(119, 117))).toEqual([]);
    expect(check(bar(101, 126), bar(105, 126), glyph("7", 110, 126), bar(119, 126))).toEqual(['Page 381: the PDF draws the notation "|7|" as "|", "|", "7" and "|" and it must draw "|", "7" and "|".']);
  });

  // A glyph of the math font that its font does not name: Typst leaves the later pieces of a tall sign so.
  const unnamed = (x: number, y: number) => glyph("\u4444", x, y);
  const absolute: Notation = { kind: "abs", body: num("7") };

  it("takes pieces with no name above the first piece of a tall sign as that sign", () => {
    // Three bars of the pinned font on each side, 9 points apart, in a box 35 points high.
    const high: Rect = { x: 100, y: 95, w: 80, h: 35 };
    const bars = outlinesOf({ "|": "|", "\u4444": "|" });
    expect(notationPage(absolute, high).checkWith(bars, glyph("|", 101, 126), unnamed(101, 117), unnamed(101, 108), glyph("7", 110, 126), glyph("|", 119, 126), unnamed(119, 117), unnamed(119, 108))).toEqual([]);
    // A root sign of two pieces: the foot of the pinned font (22.8 points of ink at 12 points), and its top 22 points
    // above it, where it overlaps the foot, with the bar along the top of its ink.
    const sign = outlinesOf({ "√": part("√", 0), "\u4444": part("√", 2) });
    expect(notationPage(root, high).checkWith(sign, glyph("√", 101, 126), unnamed(101, 104), strokeOf([109, 96.8], [118, 96.8]), glyph("2", 110, 126))).toEqual([]);
  });

  it.each<[string, Notation, string[]]>([
    ["in the place of a digit", num("123"), [glyph("1", 101, 126), unnamed(110, 126), glyph("3", 119, 126)]],
    ["above a digit, in its column", num("1"), [glyph("1", 101, 126), unnamed(101, 114)]],
    ["with no named piece below it", absolute, [unnamed(101, 126), glyph("|", 101, 114), glyph("7", 110, 126), glyph("|", 119, 126)]],
    ["below the first piece of a tall sign", absolute, [glyph("|", 101, 114), unnamed(101, 126), glyph("7", 110, 126), glyph("|", 119, 126)]],
    ["in the column of a tall sign after another mark", absolute, [glyph("|", 101, 126), glyph("7", 110, 126), unnamed(101, 114), glyph("|", 119, 126)]],
    ["more than twice its size above the piece before it", absolute, [glyph("|", 101, 126), unnamed(101, 101), glyph("7", 110, 126), glyph("|", 119, 126)]],
    ["in another column than the tall sign", absolute, [glyph("|", 101, 126), unnamed(104, 114), glyph("7", 110, 126), glyph("|", 119, 126)]],
  ])("refuses a glyph with no name %s", (_name, notation, commands) => {
    expect(notationPage(notation, box).check(...commands)).toEqual([expect.stringMatching(new RegExp(`^Page 381: the PDF draws the notation "${notationText(notation).replace(/\|/g, "\\|")}" as .*"\uFFFD"`))]);
  });

  it("wants the characters of the notation of the model, not of the report, when both have one text", () => {
    // x^(2 + 3) with its brackets, and the same text for a bare sum in the power: the PDF draws the bare one.
    const sum: Notation = { kind: "row", items: [num("2"), { kind: "sign", sign: "+" }, num("3")] };
    const x: Notation = { kind: "var", name: "x" };
    const grouped: Notation = { kind: "power", base: x, exponent: { kind: "group", body: sum } };
    const bare: Notation = { kind: "power", base: x, exponent: sum };
    expect(notationText(grouped)).toBe(notationText(bare));
    expect(notationPage(grouped, box, bare).check(...marks("x", "2", "+", "3"))).toEqual(['Page 381: the PDF draws the notation "x^(2 + 3)" as "x", "2", "+" and "3" and it must draw "x", "(", "2", "+", "3" and ")".']);
    // The exponent stands 6 points above the line of x.
    expect(notationPage(bare, box).check(glyph("x", 101, 126), script("2", 110, 120), script("+", 119, 120), script("3", 128, 120))).toEqual([]);
  });
});

describe("the stacked fractions of notation in the PDF", () => {
  // 3⁄4 in a box at (100, 100, 80 by 30): each digit is 8 points wide, and the bar is a stroke on the line y = 112.
  const box: Rect = { x: 100, y: 100, w: 80, h: 30 };
  const num = (text: string): Notation => ({ kind: "num", text });
  const fraction: Notation = { kind: "frac", form: "stacked", num: num("3"), den: num("4") };
  const mixed: Notation = { kind: "mixed", whole: { kind: "num", text: "1" }, num: { kind: "num", text: "3" }, den: { kind: "num", text: "4" } };
  type At = readonly [number, number];
  const drawn = (notation: Notation, top: At, bottom: At, bar: readonly [End, End], before: string[] = []) => notationPage(notation, box).check(...before, glyph("3", ...top), glyph("4", ...bottom), strokeOf(...bar));
  const bar: [End, End] = [[101, 112], [109, 112]];
  const refused = (notation: Notation, problem: string) => [`Page 381: the PDF draws the notation "${notationText(notation)}" ${problem}.`];

  it("passes a fraction whose top is above its bar, whose bottom is below it, and whose bar reaches across both", () => {
    expect(drawn(fraction, [101, 108], [101, 126], bar)).toEqual([]);
    expect(drawn(mixed, [110, 108], [110, 126], [[110, 112], [118, 112]], [glyph("1", 101, 120)])).toEqual([]);
  });

  it.each<[string, Notation, At, At, readonly [End, End], string[], string]>([
    ["the top and the bottom in each other's places, drawn in the same order", fraction, [101, 126], [101, 108], bar, [], 'with "3" of the fraction "3⁄4" on the wrong side of its bar'],
    ["the bottom on the line of the bar", fraction, [101, 108], [101, 112], bar, [], 'with "4" of the fraction "3⁄4" on the wrong side of its bar'],
    ["a bar 0.01 points long", fraction, [101, 108], [101, 126], [[101, 112], [101.01, 112]], [], 'with the bar of the fraction "3⁄4" too short to reach across "3"'],
    ["a bar that does not reach across the bottom", fraction, [101, 108], [104, 126], bar, [], 'with the bar of the fraction "3⁄4" too short to reach across "4"'],
    ["a mixed number whose fraction is upside down", mixed, [110, 126], [110, 108], [[110, 112], [118, 112]], [glyph("1", 101, 120)], 'with "3" of the fraction "1 3⁄4" on the wrong side of its bar'],
    ["a bar with one end 6 points below the other", fraction, [101, 108], [101, 126], [[101, 112], [109, 118]], [], 'with the bar of the fraction "3⁄4" not level'],
  ])("refuses %s", (_name, notation, top, bottom, line, before, problem) => {
    expect(drawn(notation, top, bottom, line, before)).toEqual([`Page 381: the PDF draws the notation "${notationText(notation)}" ${problem}.`]);
  });

  it("refuses a bar that goes past the top and the bottom, or that is too thin or too thick", () => {
    // Typst draws the bar 0.068 of the size of the digits wide: 0.82 points at 12 points. The check wants half of that.
    expect(drawn(fraction, [110, 108], [110, 126], [[101, 112], [118, 112]])).toEqual(refused(fraction, 'with the bar of the fraction "3⁄4" too long'));
    expect(drawn(fraction, [101, 108], [101, 126], [[101, 112], [140, 112]])).toEqual(refused(fraction, 'with the bar of the fraction "3⁄4" too long'));
    const thin = (width: number) => notationPage(fraction, box).check(glyph("3", 101, 108), glyph("4", 101, 126), strokeOf([101, 112], [109, 112], width));
    expect(thin(0.41)).toEqual([]);
    for (const width of [0.4, 0.001]) expect(thin(width)).toEqual(refused(fraction, 'with the bar of the fraction "3⁄4" too thin'));
    // And at most twice as wide as Typst draws it: 1.632 points.
    expect(thin(1.63)).toEqual([]);
    for (const width of [1.64, 15]) expect(thin(width)).toEqual(refused(fraction, 'with the bar of the fraction "3⁄4" too thick'));
  });

  it("refuses a bar whose paint touches the line of the top, or is less than 0.3 of the size above the line of the bottom", () => {
    // The bar is 1 point wide on the line y = 112, so its paint is from 111.5 to 112.5; 0.3 of the size is 3.6 points.
    expect(drawn(fraction, [101, 111.4], [101, 116.2], bar)).toEqual([]);
    expect(drawn(fraction, [101, 111.6], [101, 126], bar)).toEqual(refused(fraction, 'with "3" of the fraction "3⁄4" on the wrong side of its bar'));
    expect(drawn(fraction, [101, 108], [101, 116], bar)).toEqual(refused(fraction, 'with "4" of the fraction "3⁄4" on the wrong side of its bar'));
  });

  it("places a sign against the bar by its axis, 0.09 of its size from the paint, not by its baseline", () => {
    // At 12 points the axis of − is 3.096 points above its baseline and 0.09 of the size is 1.08 points. Above the paint
    // (111.5) the axis ends at 110.42, so the baseline at 113.516, below the paint; below the paint (112.5) the axis starts
    // at 113.58, so the baseline at 116.676, where a digit may stand at 116.1.
    const minus: Notation = { kind: "sign", sign: "−" };
    const over: Notation = { kind: "frac", form: "stacked", num: minus, den: num("4") };
    const under: Notation = { kind: "frac", form: "stacked", num: num("3"), den: minus };
    // The − is the one of the pinned font, whose ink is 0.103 to 0.228 of its size above its baseline.
    const minusOver = (y: number) => notationPage(over, box).checkWith(outlinesOf({ "−": "−" }), glyph("−", 101, y), glyph("4", 101, 126), strokeOf(...bar));
    const minusUnder = (y: number) => notationPage(under, box).checkWith(outlinesOf({ "−": "−" }), glyph("3", 101, 108), glyph("−", 101, y), strokeOf(...bar));
    expect(minusOver(113.3)).toEqual([]);
    expect(minusOver(113.6)).toEqual(refused(over, `with "−" of the fraction "${notationText(over)}" on the wrong side of its bar`));
    expect(minusUnder(116.9)).toEqual([]);
    expect(minusUnder(116.6)).toEqual(refused(under, `with "−" of the fraction "${notationText(under)}" on the wrong side of its bar`));
  });

  it("refuses digits of a fraction that stand in the reverse order, drawn in the order of the notation", () => {
    const fraction: Notation = { kind: "frac", form: "stacked", num: num("12"), den: num("34") };
    const drawn = (one: number, two: number) => notationPage(fraction, box).check(glyph("1", one, 108), glyph("2", two, 108), glyph("3", 101, 126), glyph("4", 109, 126), strokeOf([101, 112], [117, 112]));
    expect(drawn(101, 109)).toEqual([]);
    expect(drawn(109, 101)).toEqual(refused(fraction, 'with "2" not to the right of "1" in the fraction "12⁄34"'));
  });

  it("places each piece of a tall sign, not only the first, on its side of the bar", () => {
    // 1 over |7| in a box 50 points high, whose tall bars (the bar of the pinned font, twice) each have a second piece 9
    // points above the first one, its ink 10 points below the paint of the fraction's bar, or 22 points above it, its ink
    // over the bar though its baseline is 5.5 points below it.
    const tall: Notation = { kind: "frac", form: "stacked", num: num("1"), den: { kind: "abs", body: num("7") } };
    const unnamed = (x: number, y: number) => glyph("\u4444", x, y);
    const high: Rect = { x: 100, y: 100, w: 80, h: 50 };
    const at = (above: number) => notationPage(tall, high).checkWith(outlinesOf({ "|": "|", "\u4444": "|" }), glyph("1", 110, 108), glyph("|", 101, 140), unnamed(101, 140 - above), glyph("7", 110, 140), glyph("|", 119, 140), unnamed(119, 140 - above), strokeOf([101, 112], [127, 112]));
    expect(at(9)).toEqual([]);
    expect(at(22)).toEqual([`Page 381: the PDF draws the notation "${notationText(tall)}" with "|" of the fraction "${notationText(tall)}" painted over its bar.`]);
  });
});

describe("the sizes of notation in the PDF", () => {
  // In a box at (100, 100, 80 by 30), on the line y = 126, in a role of 12 points.
  const box: Rect = { x: 100, y: 100, w: 80, h: 30 };
  const num = (text: string): Notation => ({ kind: "num", text });
  const fraction: Notation = { kind: "frac", form: "stacked", num: num("3"), den: num("4") };
  const power: Notation = { kind: "power", base: { kind: "var", name: "x" }, exponent: num("2") };
  const cube: Notation = { kind: "root", radicand: num("8"), index: num("3") };
  const refused = (notation: Notation, problem: string) => [`Page 381: the PDF draws the notation "${notationText(notation)}" ${problem}.`];
  // 3⁄4 in display: its top and its bottom are in the size of the role, not one step smaller.
  const stacked = (size: number) => notationPage(fraction, box).check(glyph("3", 101, 108, size), glyph("4", 101, 126, size), strokeOf([101, 112], [109, 112]));
  // x^2: the exponent is 0.7 of the role.
  const raised = (size: number) => notationPage(power, box).check(glyph("x", 101, 126), glyph("2", 110, 120, size));
  // ∛8: the index is 0.55 of the role, above the left of the sign at 104, whose bar reaches from 112 across the 8.
  const rooted = (size: number) => notationPage(cube, box).check(glyph("3", 100.5, 112, size), glyph("√", 104, 126), strokeOf([112, 108], [120, 108]), glyph("8", 112, 126));

  it("passes each mark in the size of its role, an exponent in 0.7 of it and the index of a root in 0.55", () => {
    expect(stacked(12)).toEqual([]);
    expect(raised(8.4)).toEqual([]);
    expect(rooted(6.6)).toEqual([]);
  });

  it("refuses notation printed smaller or larger than its role, even when every mark is still inside its box", () => {
    // The report measured the notation in its role of 12 points; the PDF prints it in 8, 11.99 or 12.01.
    for (const size of [8, 11.99, 12.01]) expect(stacked(size)).toEqual(refused(fraction, `with "3" in ${size} points where it must be 12`));
    // An exponent in the size of its base reads as a digit on the line, and the index of a root in the size of an exponent.
    expect(raised(12)).toEqual(refused(power, 'with "2" in 12 points where it must be 8.4'));
    expect(rooted(8.4)).toEqual(refused(cube, 'with "3" in 8.4 points where it must be 6.6'));
  });
});

describe("the roots and powers of notation in the PDF", () => {
  // In a box at (100, 100, 80 by 30), on the line y = 126: each character is 8 points wide.
  const box: Rect = { x: 100, y: 100, w: 80, h: 30 };
  const num = (text: string): Notation => ({ kind: "num", text });
  const root: Notation = { kind: "root", radicand: num("333"), index: null };
  const x: Notation = { kind: "var", name: "x" };
  const power: Notation = { kind: "power", base: x, exponent: num("2") };
  // √(333): the sign, its bar and each 3 under the bar, which reaches from the sign at 110 to 134 on the line y = 110.
  const rooted = (from: End, to: End, y = 126, width = 1) => notationPage(root, box).check(glyph("√", 102, 126), strokeOf(from, to, width), glyph("3", 110, y), glyph("3", 118, y), glyph("3", 126, y));
  const refused = (notation: Notation, problem: string) => [`Page 381: the PDF draws the notation "${notationText(notation)}" ${problem}.`];

  it("passes a root whose bar is level above all that is under it and reaches across it", () => {
    expect(rooted([110, 110], [134, 110])).toEqual([]);
  });

  it.each<[string, End, End, number, string]>([
    ["a bar 0.10 points long", [110, 110], [110.1, 110], 126, 'with the bar of the root "√(333)" too short to reach across "3"'],
    ["a bar that does not reach across the last 3", [110, 110], [130, 110], 126, 'with the bar of the root "√(333)" too short to reach across "3"'],
    ["a bar with one end 6 points below the other", [110, 110], [134, 116], 126, 'with the bar of the root "√(333)" not level'],
    ["what is under the bar drawn above it", [110, 110], [134, 110], 106, 'with "3" of the root "√(333)" on the wrong side of its bar'],
    ["a bar that starts 2 points inside its sign", [108, 110], [134, 110], 126, 'with the bar of the root "√(333)" not starting at its sign'],
    ["a bar that goes 30 points past the last 3", [110, 110], [164, 110], 126, 'with the bar of the root "√(333)" too long'],
  ])("refuses a root with %s", (_name, from, to, y, problem) => {
    expect(rooted(from, to, y)).toEqual(refused(root, problem));
  });

  it("passes the bar of a root that is half as wide as Typst draws it, and refuses a thinner one", () => {
    // Typst draws the bar 0.068 of the size of the sign wide: 0.82 points at 12 points. The check wants half of that.
    for (const width of [0.82, 0.41]) expect(rooted([110, 110], [134, 110], 126, width)).toEqual([]);
    for (const width of [0.4, 0.001]) expect(rooted([110, 110], [134, 110], 126, width)).toEqual(refused(root, 'with the bar of the root "√(333)" too thin'));
  });

  it("refuses the bar of a root that reaches over the mark next to it", () => {
    // √(2) + 3: the sign, its bar from 109, the 2 at 110, the + at 119 and the 3 at 128. The bar may go 0.3 of the size,
    // 3.6 points, past the 2 when nothing is there, and not over the + however short.
    const sum: Notation = { kind: "row", items: [{ kind: "root", radicand: num("2"), index: null }, { kind: "sign", sign: "+" }, num("3")] };
    const drawn = (end: number) => notationPage(sum, box).check(glyph("√", 101, 126), strokeOf([109, 110], [end, 110]), glyph("2", 110, 126), glyph("+", 119, 126), glyph("3", 128, 126));
    expect(drawn(118)).toEqual([]);
    expect(drawn(121)).toEqual(refused(sum, 'with "+" not to the right of "√(2)"'));
    expect(drawn(136)).toEqual(refused(sum, 'with the bar of the root "√(2)" too long'));
  });

  it("refuses digits under a root that stand in the reverse order, drawn in the order of the notation", () => {
    const twelve: Notation = { kind: "root", radicand: num("12"), index: null };
    const drawn = (one: number, two: number) => notationPage(twelve, box).check(glyph("√", 101, 126), strokeOf([109, 110], [126, 110]), glyph("1", one, 126), glyph("2", two, 126));
    expect(drawn(110, 118)).toEqual([]);
    expect(drawn(118, 110)).toEqual(refused(twelve, 'with "2" not to the right of "1" in the root "√(12)"'));
  });

  it("refuses an exponent that stands at another base", () => {
    // x^3 + y^2: x at 101, 3 at 110, + at 119, y at 128 and 2 at 137, each exponent 6 points above the line.
    const y: Notation = { kind: "var", name: "y" };
    const sum: Notation = { kind: "row", items: [{ kind: "power", base: x, exponent: num("3") }, { kind: "sign", sign: "+" }, { kind: "power", base: y, exponent: num("2") }] };
    const drawn = (three: number, two: number) => notationPage(sum, box).check(glyph("x", 101, 126), script("3", three, 120), glyph("+", 119, 126), glyph("y", 128, 126), script("2", two, 120));
    expect(drawn(110, 137)).toEqual([]);
    // The 3 and the 2 in each other's places read x^2 + y^3; the 3 after the 2 stands over the + and the y.
    expect(drawn(137, 110)).toEqual(refused(sum, 'with the exponent of the power "y^2" not to the right of its base'));
    expect(drawn(146, 137)).toEqual(refused(sum, 'with "+" not to the right of "x^3"'));
  });

  it("passes a power whose exponent stands above the line of its base, and refuses one whose exponent does not", () => {
    // Typst raises the lowest mark of an exponent by 0.12 of the size of its base at the least: 1.44 points for an x of
    // 12 points. The check wants 0.03 of that size, 0.36 points.
    const drawn = (rise: number) => notationPage(power, box).check(glyph("x", 101, 126), script("2", 110, 126 - rise));
    for (const rise of [6.48, 1.44, 0.4]) expect(drawn(rise)).toEqual([]);
    for (const rise of [0.3, 0, -3]) expect(drawn(rise)).toEqual(refused(power, 'with "2" of the power "x^2" not above the line of its base'));
  });
});

describe("the painted extent of notation in the PDF", () => {
  // The reader reads where each glyph of the math font paints from its outline in the font program of the PDF. These
  // glyphs have the outlines of the pinned font, at 12 points, in a box at (100, 100, 80 by 30) unless a test says.
  const num = (text: string): Notation => ({ kind: "num", text });
  const y: Notation = { kind: "var", name: "y" };
  const box: Rect = { x: 100, y: 100, w: 80, h: 30 };
  const refused = (notation: Notation, problem: string) => [`Page 381: the PDF draws the notation "${notationText(notation)}" ${problem}.`];
  const letters = outlinesOf({ y: "y", "7": "7" });

  it("passes a letter whose ink is inside its box, and refuses one whose ink leaves it though its baseline is inside", () => {
    // The ink of y goes from 5.676 points above its baseline to 2.82 below it. The box may be one unit of the font (0.012
    // points) inside the ink, which Typst measures in whole units.
    const at = (baseline: number) => notationPage(y, box).checkWith(letters, glyph("y", 101, baseline));
    expect(at(126)).toEqual([]);
    expect(at(127.19)).toEqual([]);
    expect(at(105.69)).toEqual([]);
    expect(at(127.5)).toEqual(refused(y, 'with "y" painted 0.32 points below its box at (100, 100, 80 by 30)'));
    expect(at(105.4)).toEqual(refused(y, 'with "y" painted 0.28 points above its box at (100, 100, 80 by 30)'));
  });

  it("refuses a character of notation whose glyph paints nothing", () => {
    expect(notationPage(num("7"), box).checkWith(outlinesOf({ "7": "7" }), glyph("7", 101, 126))).toEqual([]);
    expect(notationPage(num("7"), box).checkWith(new Map([["7".charCodeAt(0), []]]), glyph("7", 101, 126))).toEqual(refused(num("7"), 'with "7" that paints nothing'));
  });

  it("refuses a math font that does not embed its outlines, or embeds outlines of another kind", () => {
    const { checkEdited } = notationPage(num("7"), box);
    const seven = glyph("7", 101, 126);
    expect(checkEdited((file) => file, seven)).toEqual([]);
    // Each change keeps the length of the file, so that the table of its objects still finds them.
    expect(checkEdited((file) => file.replace("/FontDescriptor", "/FontDescriptoX"), seven)).toEqual(["The PDF has a math font that it does not embed."]);
    expect(checkEdited((file) => file.replace("/FontFile3", "/FontFile2"), seven)).toEqual(["The PDF has a math font that it does not embed."]);
    expect(checkEdited((file) => file.replace("/Subtype/CIDFontType0C", "/Subtype/CIDFontType2C"), seven)).toEqual(["The PDF has a math font with outlines that no book has."]);
  });

  describe("tall signs", () => {
    const high: Rect = { x: 100, y: 100, w: 80, h: 60 };
    const absolute: Notation = { kind: "abs", body: num("7") };
    const group: Notation = { kind: "group", body: num("7") };
    // A tall bar as Typst draws it: the bar of the pinned font (11.1 points of ink) repeated from the bottom up, 8.7 points
    // apart; the first piece names the sign and the others have no name.
    const bars = outlinesOf({ "|": "|", "䑄": "|" });
    const tallBar = (x: number, pieces: readonly number[]) => pieces.map((k, i) => glyph(i === 0 ? "|" : "䑄", x, 150 - 8.7 * k));
    const drawAbsolute = (left: readonly number[], right: readonly number[], bottom = 150) => notationPage(absolute, high).checkWith(bars, ...tallBar(101, left), glyph("7", 110, bottom), ...tallBar(119, right));
    const five = [0, 1, 2, 3, 4];
    // A tall bracket of the three parts of the pinned font, from the bottom up, overlapping by 300 units of the font: its
    // foot, its upright and its top, each 15 points of ink.
    const parts = outlinesOf({ "(": part("(", 0), "䑄": part("(", 1), "䑅": part("(", 2), ")": part(")", 0), "䑆": part(")", 1), "䑇": part(")", 2) });
    const bracket = (x: number, codes: readonly string[]) => codes.map((code, i) => glyph(code, x, [150, 138.324, 126.9][i]));
    const left = ["(", "䑄", "䑅"];
    const right = [")", "䑆", "䑇"];
    const drawGroup = (open: readonly string[], close: readonly string[]) => notationPage(group, high).checkWith(parts, ...bracket(101, open), glyph("7", 110, 150), ...bracket(119, close));

    it("passes a tall bar of five pieces and a tall bracket of three parts that overlap", () => {
      expect(drawAbsolute(five, five)).toEqual([]);
      expect(drawGroup(left, right)).toEqual([]);
    });

    it("refuses a tall bar with a piece missing: a gap in it, or a bar shorter than the other one", () => {
      expect(drawAbsolute([0, 1, 3, 4], five)).toEqual(refused(absolute, 'with a gap between pieces 2 and 3 of "|"'));
      expect(drawAbsolute([0, 1, 2, 3], five)).toEqual(refused(absolute, 'with "|" and "|" not of one height'));
      expect(drawAbsolute(five, [0, 1, 2, 3])).toEqual(refused(absolute, 'with "|" and "|" not of one height'));
    });

    it("refuses a tall bracket with a part missing, a part of the other bracket, or a part alone", () => {
      expect(drawGroup(["(", "䑄"], right)).toEqual(refused(group, 'with the pieces of "(" not the parts of that sign'));
      expect(drawGroup(left, [")", "䑆"])).toEqual(refused(group, 'with the pieces of ")" not the parts of that sign'));
      // Each top in the place of the other: both brackets are still as tall as each other.
      expect(drawGroup(["(", "䑄", "䑇"], [")", "䑆", "䑅"])).toEqual(refused(group, 'with the pieces of "(" not the parts of that sign'));
      // The foot of a tall bracket, alone, where a bracket of one glyph is one of its sizes.
      const feet = outlinesOf({ "(": part("(", 0), ")": part(")", 0) });
      expect(notationPage(group, high).checkWith(feet, glyph("(", 101, 150), glyph("7", 110, 150), glyph(")", 119, 150))).toEqual(refused(group, 'with the pieces of "(" not the parts of that sign'));
    });

    it("refuses bars that are shorter than what is between them", () => {
      // One bar on each side, its ink from 132.8 to 143.9, round a 7 that stands on 141 or on 150.
      expect(drawAbsolute([1], [1], 141)).toEqual([]);
      expect(drawAbsolute([1], [1], 150)).toEqual(refused(absolute, 'with "|" and "|" shorter than what is between them'));
    });

    it("refuses a root sign of pieces that does not reach its bar, or lost its top", () => {
      // The foot of the root sign of the pinned font (22.8 points of ink) and its top 22 points above it: the top of its
      // ink is at 96.3, where the bar is.
      const root: Notation = { kind: "root", radicand: num("2"), index: null };
      const taller: Rect = { x: 100, y: 85, w: 80, h: 45 };
      const sign = outlinesOf({ "√": part("√", 0), "䑄": part("√", 2) });
      const drawRoot = (bar: number, top = true) => notationPage(root, taller).checkWith(sign, glyph("√", 101, 126), ...(top ? [glyph("䑄", 101, 104)] : []), strokeOf([109, bar], [118, bar]), glyph("2", 110, 126));
      expect(drawRoot(96.8)).toEqual([]);
      expect(drawRoot(90)).toEqual(refused(root, 'with the sign of the root "√(2)" not reaching from its bar past what is under it'));
      expect(drawRoot(96.8, false)).toEqual(refused(root, 'with the pieces of "√" not the parts of that sign'));
    });

    it("refuses an exponent of a tall base that drops part of the way down it, still above the line of its base", () => {
      // The top of the ink of the tall bracket is at 111.6: Typst sets the baseline of the exponent at most 0.23 of the
      // size of the base (2.76 points) below it.
      const power: Notation = { kind: "power", base: group, exponent: num("2") };
      const drawPower = (baseline: number) => notationPage(power, { x: 100, y: 105, w: 80, h: 55 }).checkWith(parts, ...bracket(101, left), glyph("7", 110, 150), ...bracket(119, right), script("2", 128, baseline));
      expect(drawPower(113)).toEqual([]);
      expect(drawPower(114.3)).toEqual([]);
      expect(drawPower(115)).toEqual(refused(power, `with the exponent of the power "${notationText(power)}" dropped below the top of its base`));
      expect(drawPower(130)).toEqual(refused(power, `with the exponent of the power "${notationText(power)}" dropped below the top of its base`));
    });
  });

  it("refuses a part of a stacked fraction whose ink reaches over its bar though its baseline is on its side", () => {
    // The tail of y goes 2.82 points below its baseline; the paint of the bar starts at 111.5.
    const fraction: Notation = { kind: "frac", form: "stacked", num: y, den: num("4") };
    const drawFraction = (baseline: number) => notationPage(fraction, box).checkWith(letters, glyph("y", 101, baseline), glyph("4", 101, 126), strokeOf([101, 112], [109, 112]));
    expect(drawFraction(108)).toEqual([]);
    expect(drawFraction(110)).toEqual(refused(fraction, `with "y" of the fraction "${notationText(fraction)}" painted over its bar`));
  });
});
