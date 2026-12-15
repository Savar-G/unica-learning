import { execFileSync } from "node:child_process";
import { chmodSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPrintable, mathToken, wordToken, type Ink, type PageModel, type Rect, type Region } from "../contract";
import { checkImages } from "../checks/images";
import { readPdf } from "../checks/pdf-file";
import { checkPositions } from "../checks/positions";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import carryRequest from "../fixtures/book.json";
import carrySnapshot from "../fixtures/snapshot.json";
import { DIGIT_KERNING } from "../build/row-texts";
import stackRequest from "../fixtures/book-add-sub.json";
import stackSnapshot from "../fixtures/snapshot-add-sub.json";
import divisionRequest from "../fixtures/book-division.json";
import divisionSnapshot from "../fixtures/snapshot-division.json";
import storyRequest from "../fixtures/book-invented-topic.json";
import storySnapshot from "../fixtures/snapshot-invented-topic.json";
import { sha256 } from "../hash";
import { exampleInk } from "../layout/example";
import { qrSquares } from "../layout/qr";
import { SHAPES } from "../shapes";
import { checkFit, checkPdf, checkTexts } from "../testing/drawn-checks";
import { darkest, isGrey, qrText, readImage } from "../testing/images";
import { characterCodes } from "../testing/glyphs";
import { exampleSheetBook, goodPages, smallPages } from "../testing/sample";
import { quickAssets, quickRenderer, skipTypstTests, testAssets, testFiles, typstMode } from "../testing/typst";
import { TYPE_ROLES, type TypeRoleName } from "../type-roles";
import { COVER_FONTS, PINS } from "./pins";
import { drawingHash, openRenderer, projectAssets, type RenderAssets } from "./typst";

/** One role of each pinned font file: the first in the table that uses it. */
/** A role for each pinned text font. The math font draws notation only, and has no role of its own. */
const FONT_ROLES = Object.keys(PINS.fonts).filter((file) => file.endsWith(".ttf")).map((file) => (Object.keys(TYPE_ROLES) as TypeRoleName[]).find((role) => `${TYPE_ROLES[role].font}.ttf` === file)!);
/** The roles of pinned fonts that a line of 26 points holds. */
const ROLES_UP_TO_18 = (Object.keys(TYPE_ROLES) as TypeRoleName[]).filter((role) => `${TYPE_ROLES[role].font}.ttf` in PINS.fonts && TYPE_ROLES[role].size <= 18);

describe("the tests that need Typst", () => {
  it.each([
    [{ installed: true, ci: true }, "run"],
    [{ installed: true, ci: false }, "run"],
    [{ installed: false, ci: false }, "skip"],
    [{ installed: false, ci: true }, "fail"],
  ] as const)("%o: %s", (found, mode) => expect(typstMode(found)).toBe(mode));
});

describe("the drawing file", () => {
  it("holds no position, size or colour of its own", () => {
    const source = readFileSync(testFiles().template, "utf8").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
    expect(source.match(/\d+(\.\d+)?\s*(pt|mm|cm|in|em|%|fr|deg)\b|\d+(\.\d+)?%/g)?.filter((length) => length !== "1pt" && length !== "0pt") ?? []).toEqual([]);
    expect(source).not.toMatch(/rgb\(|cmyk\(|luma\(\s*\d|@preview|\bv\(|\bh\(|\bgrid\(|\btable\(/);
  });

  it("takes the font, weight, size, ink and line spacing of each text from its role, and sets none of its own", () => {
    const source = readFileSync(testFiles().template, "utf8").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
    const styles = [...source.matchAll(/\b(font|weight|size|fill|leading|tracking):\s*([^,)\n]+\)?)/g)].map(([, key, value]) => `${key}: ${value.trim()}`);
    const own = styles.filter((s) => !/^(font|weight): (style|own)\.(family|weight)$|^(size|leading|tracking): points\((style|own)\.(size|leading|tracking)\)$|^fill: luma\((style|own)\.grey\)$/.test(s));
    // The style of a role comes from the tokens alone.
    expect(own.slice(0, 4)).toEqual(["weight: font.weight", "size: role.size", "leading: role.lineHeight - tokens.lineBoxEms * role.size", "tracking: role.tracking)"]);
    // What is not a text style: the font, size and weight that the report reads back, the key of the fill drawer, the
    // colours of fills, lines and paper, and the math font of notation.
    expect(own.slice(4)).toEqual(["font: if type(text.font)", "size: text.size / 1pt", "weight: text.weight", "font: if type(text.font)", "size: text.size / 1pt", "weight: text.weight", "fill: ink => rect(width: points(ink.rect.w)", "fill: colors.at(ink.color)", "fill: none", "font: math-font)", "fill: white)"]);
    expect(source).toMatch(/#let tokens = json\("tokens\.json"\)/);
    expect(source.match(/style-of\(ink\.role\)/g)).toHaveLength(3);
  });
});

describe("the fonts", () => {
  it("are the pinned files and no other, with their licence", () => {
    // The book's fonts, and Geist Light, which only a cover draws with (UNI-252, render/cover.ts).
    expect(readdirSync(testFiles().fontsDir, { recursive: true }).map(String).sort()).toEqual([...new Set([...Object.keys(PINS.fonts), ...Object.keys(COVER_FONTS)]), "OFL.txt", "STIX-OFL.txt"].sort());
  });

  it("hold every character that a bank file may print", () => {
    const printable = Array.from({ length: 0x10000 }, (_, code) => code).filter((code) => isPrintable(String.fromCharCode(code)));
    expect(printable.length).toBeGreaterThan(95);
    // The math font draws only notation, from checked nodes; the text fonts draw every text of a bank file.
    for (const file of Object.keys(PINS.fonts).filter((f) => f.startsWith("Geist-"))) {
      const codes = characterCodes(readFileSync(join(testFiles().fontsDir, file)));
      expect(printable.filter((code) => !codes.has(code)).map((code) => String.fromCharCode(code))).toEqual([]);
    }
  });
});

describe("a computer that Typst is not pinned for", () => {
  it("is refused", () => {
    expect(() => projectAssets("/repo", "/home", "sunos", "x64")).toThrow("The workbook engine has no pinned Typst for sunos x64.");
  });
});

describe.skipIf(skipTypstTests()).concurrent("with the real Typst", () => {
  let folder = "";
  const assets = (): RenderAssets => testAssets();
  const inFolder = (name: string) => join(folder, name);
  beforeAll(() => { folder = mkdtempSync(join(tmpdir(), "workbook-v2-test-")); });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const drawingWith = (a: RenderAssets) => quickRenderer(folder, { ...a, program: assets().program });
  /** Only what the drawing reports, for the tests that look at nothing else. */
  const reportDrawing = async (a: RenderAssets, pages: PageModel[]) => (await drawingWith(a)).report(pages);
  const renderDrawing = async (a: RenderAssets, pages: PageModel[] = smallPages()) => (await drawingWith(a)).render(pages);

  let templates = 0;
  const template = (name: string, change: (source: string) => string, from = assets()): RenderAssets => {
    const file = inFolder(`${templates++}-${name}`);
    const source = readFileSync(from.template, "utf8");
    const changed = change(source);
    expect(changed).not.toBe(source);
    writeFileSync(file, changed);
    return { ...from, template: file };
  };
  const renderWith = async (a: RenderAssets, pages: PageModel[] = smallPages(), pins = PINS) => (await openRenderer(a, pins)).render(pages);
  /** One renderer of the real program for the example, and one for the tests that do not look at the program. */
  let real: ReturnType<typeof openRenderer> | undefined;
  const realRenderer = () => real ??= openRenderer(assets());
  let usual: ReturnType<typeof openRenderer> | undefined;
  const usualRenderer = () => usual ??= quickRenderer(folder);
  const quick = () => quickAssets(folder);

  it("prints both stack templates at the approved digit pitch in the PDF", async () => {
    const result = await buildBook({ book: stackRequest, snapshot: stackSnapshot }, await realRenderer(), PART_OF_BOOK);
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    const pdf = readPdf(result.pdf);
    if (typeof pdf === "string") throw new Error(pdf);
    const checked = new Set<string>();
    for (const [i, { model }] of result.pages.entries()) {
      const texts = pdf[i].ink.filter((ink) => ink.kind === "text");
      for (const question of model.regions.filter((region) => region.role === "question")) {
        const { x, y, w, h } = question.rect;
        const glyphs = texts.filter((ink) => /^\d$/.test(ink.text)
          && ink.x >= x && ink.x + ink.w <= x + w && ink.y > y && ink.y < y + h);
        const rows = Map.groupBy(glyphs, (ink) => ink.y);
        expect(rows.size).toBe(2);
        for (const row of rows.values()) {
          // The ones stand 14.6 points left of the right side of the stack (Carry-final).
          expect(row.at(-1)!.x + row.at(-1)!.w / 2).toBeCloseTo(x + w - 14.6, 6);
          row.forEach((digit, j) => {
            expect(digit.w).toBeCloseTo(12.6, 6);
            if (j > 0) expect(digit.x - row[j - 1].x).toBeCloseTo(17.6025, 6);
          });
        }
        checked.add(model.template);
      }
    }
    expect(checked).toEqual(new Set(["columns-2x4", "columns-2x4-wide"]));
  });

  it("refuses zero tracking through buildBook even when the division facts still fit", async () => {
    const input = { snapshot: divisionSnapshot, book: { ...divisionRequest, sheets: divisionRequest.sheets.slice(1, 2) } };
    const approved = await buildBook(input, await realRenderer(), PART_OF_BOOK);
    expect(approved.status).toBe("built");
    const withoutTracking = template("zero-tracking.typ", (s) => s.replaceAll("tracking: points(style.tracking)", "tracking: points(0)"));
    const renderer = await openRenderer(withoutTracking);
    const failed = await buildBook(input, {
      ...renderer,
      render: async (pages) => {
        const output = await renderer.render(pages);
        const fact = output.texts.find((line) => line.sheet === 1 && line.text === "999");
        expect(fact?.natural.w).toBeCloseTo(29.7, 8);
        expect([...checkTexts(pages, output.texts), ...checkImages(pages, output.images), ...checkPdf(pages, output.texts, output.pdf)]).toEqual([]);
        return output;
      },
    }, PART_OF_BOOK);
    if (failed.status !== "failed") throw new Error("The zero-tracking book built.");
    expect(failed.problems).toContainEqual(expect.stringMatching(/"999".*tracking of 0 points.*"horizontal-fact" requires -0\.165/));
    expect(failed.problems.every((problem) => problem.includes("tracking of 0 points"))).toBe(true);
  });

  /** The story book that the black-text tests change, and its build with the approved drawing, made one time for both. */
  const storyInput = { snapshot: storySnapshot, book: { ...storyRequest, sheets: storyRequest.sheets.slice(0, 1) } };
  let storyBuilt: Promise<string> | undefined;
  const approvedStory = () => storyBuilt ??= realRenderer().then((renderer) => buildBook(storyInput, renderer, PART_OF_BOOK)).then((book) => book.status);

  it.each(["footer-page", "time-log"])("refuses black PNG text in the %s role with the approved PDF", async (role) => {
    const input = storyInput;
    const approved = await realRenderer();
    expect(await approvedStory()).toBe("built");
    const blackText = template("black-text.typ", (s) =>
      s.replace("fill: luma(style.grey), ink.text", `fill: luma(if ink.role == "${role}" { 0 } else { style.grey }), ink.text`));
    const mutated = await drawingWith(blackText);
    const failed = await buildBook(input, {
      ...approved,
      render: async (pages) => {
        const output = await approved.render(pages);
        const wrong = await mutated.render(pages);
        expect(wrong.images[0]).not.toEqual(output.images[0]);
        expect(checkPdf(pages, output.texts, output.pdf)).toEqual([]);
        return { ...output, images: [wrong.images[0], ...output.images.slice(1)] };
      },
    }, PART_OF_BOOK);
    if (failed.status !== "failed") throw new Error("The book with black grey-role text built.");
    expect(failed.problems).toContainEqual(expect.stringContaining(`ink darker than the role "${role}" permits`));
    expect(failed.problems.filter((problem) => !problem.includes(`ink darker than the role "${role}" permits`))).toEqual([]);
  });

  /** The example pages and their drawing, made one time for all the tests that only look at it. */
  let drawn: ReturnType<typeof renderWith> | undefined;
  let drawnImages: Promise<Awaited<ReturnType<typeof readImage>>[]> | undefined;
  const exampleImages = async () => { const { pages, out } = await example(); return { pages, images: await (drawnImages ??= Promise.all(out.images.map(readImage))) }; };
  const example = async () => ({ pages: goodPages(), out: await (drawn ??= realRenderer().then((renderer) => renderer.render(goodPages()))) });

  /** The same for small pages, for the tests that compare drawings. */
  let smallDrawn: ReturnType<typeof renderWith> | undefined;
  const smallExample = async () => ({ pages: smallPages(), out: await (smallDrawn ??= usualRenderer().then((renderer) => renderer.render(smallPages()))) });

  describe("the pages of the example sheet", () => {
    it("come out as one PDF and one image a page, with every rectangle where the model puts it", async () => {
      const { pages, out } = await example();
      expect(Buffer.from(out.pdf).subarray(0, 5).toString()).toBe("%PDF-");
      expect(out.images).toHaveLength(2);
      expect(out.positions).toHaveLength(pages[0].regions.length + pages[1].regions.length);
      expect(checkPositions(pages, out.positions)).toEqual([]);
      expect(checkTexts(pages, out.texts)).toEqual([]);
      expect(checkFit(pages, out.texts)).toEqual([]);
      expect(checkImages(pages, out.images)).toEqual([]);
      expect(checkPdf(pages, out.texts, out.pdf)).toEqual([]);
    });

    // The PDF check reads each round corner from the drawing commands that Typst writes: a note and a worked example
    // drawn by the real program must pass it, so the check of the control points matches how Typst draws a quarter circle.
    it("pass every drawn check with a note and a worked example drawn by the real program", async () => {
      const snapshot = structuredClone(carrySnapshot);
      for (const row of snapshot.sheets[0].front.rows) row.items = 3;
      Object.assign(snapshot.sheets[0].front, { note: { text: "Think of the times table.", afterRow: 2 } });
      const plan = planBook({ snapshot, book: carryRequest });
      if (!plan.ok) throw new Error(plan.problems.join("\n"));
      const pages = [plan.pages[0], exampleSheetBook().pages[0]];
      const radii = pages.flatMap((page) => page.regions).flatMap((r) => r.ink).flatMap((ink) => ("radius" in ink && ink.radius ? [ink.radius] : []));
      expect([...new Set(radii)].sort()).toEqual([2.25, 3, 4.5]);
      // (Each page alone: both come from one sheet and share the names of their regions.)
      for (const page of pages) {
        const out = await (await realRenderer()).render([page]);
        expect([checkPositions([page], out.positions), checkTexts([page], out.texts), checkFit([page], out.texts), checkImages([page], out.images), checkPdf([page], out.texts, out.pdf)]).toEqual([[], [], [], [], []]);
      }
    });

    // The widest stack that a carry book on the wide example template shows: 9999 × 9, whose steps are the longest lines.
    it("fit the step lines of the widest worked stack in the wide example box", async () => {
      const [page] = exampleSheetBook("example-columns-wide-2x3").pages;
      const shape = SHAPES.get("mul.column")!;
      const limits = { digits: { min: 4, max: 4 }, a: { min: 9999, max: 9999 }, b: { min: 9, max: 9 }, carries: { min: 3, max: 3 }, carryIntoTens: { min: 0, max: 8 }, carryIntoHundreds: { min: 0, max: 8 }, carryIntoThousands: { min: 0, max: 8 }, product: { min: 10, max: 99999 }, zeroInProduct: "allowed", wholeTens: "allowed" };
      const { question, answer } = shape.generate(limits, "widest");
      const worked = { face: shape.face(question), answer, steps: shape.steps(question) };
      expect(worked.steps.map((s) => s.text)).toContain("9 × 9 = 81, plus 8 is 89, write 9, carry 8");
      const wide = { ...page, regions: page.regions.map((r) => (r.role === "example" ? { ...r, ink: exampleInk(r.rect, worked) } : r)) };
      const texts = wide.regions.filter((r) => r.role === "example").flatMap((r) => r.ink).flatMap((ink) => (ink.kind === "text" ? [ink.text] : []));
      // Its lines do not fit beside two stacks of five places, so the box shows the last stack alone.
      expect(texts.filter((t) => t.startsWith("Step "))).toHaveLength(1);
      expect(texts).toContain("9 × 9 = 81, plus 8 is 89, write 9, carry 8");
      const out = await (await realRenderer()).render([wide]);
      expect([checkPositions([wide], out.positions), checkTexts([wide], out.texts), checkFit([wide], out.texts)]).toEqual([[], [], []]);
    });

    it("are black on white, at 150 pixels an inch, and each QR code reads as its own page's text", async () => {
      const { pages, images } = await exampleImages();
      expect(images.map((i) => [i.width, i.height])).toEqual([[1275, 1650], [1275, 1650]]);
      expect(images.map(isGrey)).toEqual([true, true]);
      expect(images.map(qrText)).toEqual(pages.map((p) => p.qr));
    });

    it("have ink on the lines of each answer area, and none inside an answer area, a reach, a work area or the edges", async () => {
      const { pages, images } = await exampleImages();
      for (const [i, page] of pages.entries()) {
        const image = images[i];
        // Outside the live area of the approved page: x 112 to 582 on a front page and 30 to 500 on a back page, y 30 to 762.
        const spine = page.side === "front" ? { x: 0, y: 0, w: 111, h: 792 } : { x: 501, y: 0, w: 111, h: 792 };
        const outer = page.side === "front" ? { x: 583, y: 0, w: 29, h: 792 } : { x: 0, y: 0, w: 29, h: 792 };
        for (const edge of [spine, outer, { x: 0, y: 0, w: 612, h: 29 }, { x: 0, y: 763, w: 612, h: 29 }]) expect(darkest(image, edge)).toBe(255);
        for (const { role, rect } of page.regions) {
          if (role === "answer") {
            expect(darkest(image, { x: rect.x - 1, y: rect.y + 10, w: 2, h: 20 })).toBeLessThan(150);
            expect(darkest(image, { x: rect.x + 10, y: rect.y + rect.h - 1, w: 40, h: 2 })).toBeLessThan(150);
            expect(darkest(image, { x: rect.x + 2, y: rect.y + 2, w: rect.w - 4, h: rect.h - 4 })).toBe(255);
          }
          // The reach stands 7.5 points left of its answer area, and that strip is clear.
          if (role === "reach") expect(darkest(image, { ...rect, w: 6 })).toBe(255);
          if (role === "work") expect(darkest(image, rect)).toBe(255);
        }
      }
    });
  });

  describe("stops when", () => {
    /** A renderer whose pinned program is a small file: the checks of a file do not look at what it does. */
    const renderAs = (name: string, mode: number) => {
      writeFileSync(inFolder(name), "#!/bin/sh\nexit 1\n", { mode });
      const pins = { ...PINS, targets: { ...PINS.targets, [assets().target]: { archiveSha256: "0".repeat(64), programSha256: sha256(readFileSync(inFolder(name))) } } };
      return openRenderer({ ...assets(), program: inFolder(name) }, pins);
    };
    it.each<[string, () => Promise<unknown>, RegExp]>([
      ["the program is not there", () => renderWith({ ...assets(), program: inFolder("nothing") }), /Typst 0\.15\.1 is not at .*nothing.*npm run typst:install/],
      ["the program is another one", () => { writeFileSync(inFolder("other"), "#!/bin/sh\necho typst 0.14.2\n", { mode: 0o755 }); return renderWith({ ...assets(), program: inFolder("other") }); }, /is not the pinned Typst 0\.15\.1/],
      ["the program reports another version", () => renderWith(assets(), smallPages(), { ...PINS, version: "0.15.2" }), /Typst reported: [^]*expected Typst 0\.15\.2/],
      ["a font is not there", () => { cpSync(assets().fontsDir, inFolder("fewer"), { recursive: true }); rmSync(inFolder("fewer/Geist-SemiBold.ttf")); return renderDrawing({ ...assets(), fontsDir: inFolder("fewer") }); }, /The font Geist-SemiBold\.ttf is not in /],
      ["a font has other bytes", () => { cpSync(assets().fontsDir, inFolder("changed"), { recursive: true }); writeFileSync(inFolder("changed/Geist-Regular.ttf"), readFileSync(join(assets().fontsDir, "Geist-SemiBold.ttf"))); return renderDrawing({ ...assets(), fontsDir: inFolder("changed") }); }, /The font Geist-Regular\.ttf is not the pinned file/],
      ["there is no font folder", () => renderDrawing({ ...assets(), fontsDir: inFolder("nothing") }), /The font Geist-Regular\.ttf is not in .*nothing/],
      ["there is no drawing file", () => renderDrawing({ ...assets(), template: inFolder("nothing.typ") }), /The drawing file .*nothing\.typ is not there/],
      ["the program may not run", async () => (await renderAs("still", 0o644)).render(smallPages()), /still may not run\. Run "npm run typst:install"/],
      ["the program changes after the check", async () => { const renderer = await renderAs("later", 0o755); writeFileSync(inFolder("later"), "#!/bin/sh\n", { mode: 0o755 }); return renderer.render(smallPages()); }, /later is not the pinned Typst/],
      ["the drawing asks for a font of the computer", () => renderDrawing(template("system.typ", (s) => s.replace("font: style.family", 'font: "Helvetica"'))), /Typst reported: [^]*unknown font family/],
      ["the drawing asks for a font inside Typst", () => renderDrawing(template("embedded.typ", (s) => s.replace("font: style.family", 'font: "Libertinus Serif"'))), /Typst reported: [^]*unknown font family/],
      ["a text has a role that the drawing does not know", () => { const pages = smallPages(); const ink = pages[0].regions.find((r) => r.id.endsWith("/heading"))?.ink[0]; if (ink?.kind !== "text") throw new Error("no heading text"); Object.assign(ink, { role: "caption-14" }); return renderDrawing(assets(), pages); }, /Typst reported: [^]*error/],
      ["Typst gives a warning", () => renderDrawing(template("warning.typ", (s) => `${s}\n#text(font: ("Geist", "Nowhere"))[]`)), /Typst reported: [^]*warning/],
      ["the drawing has an error", () => renderDrawing(template("error.typ", (s) => `${s}\n#nothing-here`)), /Typst reported: [^]*error/],
      ["ink has a colour that is not black", () => { const pages = smallPages(); const ink = pages[0].regions.find((r) => r.role === "answer")?.ink[0]; if (ink?.kind === "outline") ink.color = "red"; return renderDrawing(assets(), pages); }, /Typst reported: [^]*error/],
      ["the drawing makes a page more than the book", () => renderDrawing(template("more.typ", (s) => `${s}\n#pagebreak()\nmore`)), /Typst drew 3 pages and the book has 2/],
      ["there is no page", () => renderWith(assets(), []), /There is no page to draw/],
    ])("%s", async (_name, render, message) => {
      await expect(render()).rejects.toThrow(message);
    });
  });

  describe("draws with the checked files only", () => {
    const same = async (a: RenderAssets, change: () => unknown = () => {}) => {
      const [plain, other] = [await usualRenderer(), await openRenderer(a, quick().pins)];
      change();
      const { pages, out: one } = await smallExample();
      const two = await other.render(pages);
      expect(other.identity).toEqual(plain.identity);
      expect(Buffer.compare(one.pdf, two.pdf)).toBe(0);
      expect(one.images.map((image, i) => Buffer.compare(image, two.images[i]))).toEqual([0, 0]);
    };
    /** A copy of the fonts and the drawing file that a test can change. */
    const copied = (name: string): RenderAssets => {
      mkdirSync(inFolder(name));
      cpSync(assets().fontsDir, inFolder(`${name}/fonts`), { recursive: true });
      cpSync(assets().template, inFolder(`${name}/page.typ`));
      return { ...quick().assets, fontsDir: inFolder(`${name}/fonts`), template: inFolder(`${name}/page.typ`) };
    };
    const bold = () => readFileSync(join(assets().fontsDir, "Geist-SemiBold.ttf"));
    const addFonts = (a: RenderAssets) => {
      mkdirSync(join(a.fontsDir, "nested"));
      writeFileSync(join(a.fontsDir, "nested", "Geist-Regular.ttf"), bold());
      writeFileSync(join(a.fontsDir, "Extra.ttf"), bold());
    };

    it("says what they are: the hash of the program of this computer, of the drawing file and of each font", async () => {
      const { identity } = await realRenderer();
      expect(identity).toEqual({
        typst: "0.15.1",
        program: sha256(readFileSync(assets().program)),
        template: drawingHash(readFileSync(assets().template)),
        fonts: Object.fromEntries(Object.keys(PINS.fonts).map((file) => [file, sha256(readFileSync(join(assets().fontsDir, file)))])),
      });
      expect((await drawingWith(template("identity.typ", (s) => `${s}\n`))).identity.template).not.toBe(identity.template);
    });

    it("whatever other fonts are in or under the font folder, also when each path is relative", async () => {
      const a = copied("extra");
      addFonts(a);
      const here = (path: string) => relative(process.cwd(), path);
      await same({ ...a, program: here(a.program), fontsDir: here(a.fontsDir), template: here(a.template) });
    });

    it("whatever changes in those files after the check", async () => {
      const a = copied("after");
      await same(a, () => {
        addFonts(a);
        writeFileSync(join(a.fontsDir, "Geist-Regular.ttf"), bold());
        rmSync(join(a.fontsDir, "Geist-SemiBold.ttf"));
        writeFileSync(a.template, "#panic()");
      });
    });
  });

  // Each drawing has two faults that do not touch each other, because a drawing costs three runs of Typst.
  describe("a drawing file that reports more than it prints does not pass the image check", () => {
    type Fault = [name: string, change: (s: string) => string, problem: RegExp];
    const drawnProblems = async (faults: readonly Fault[], pages: PageModel[] = smallPages()) => {
      let a = assets();
      for (const [name, change] of faults) a = template(`${name.replaceAll(" ", "-")}.typ`, change, a);
      const out = await renderDrawing(a, pages);
      expect(checkPositions(pages, out.positions)).toEqual([]);
      expect(checkTexts(pages, out.texts)).toEqual([]);
      // The PDF is drawn by the same file, and its own check stops it too.
      expect(checkPdf(pages, out.texts, out.pdf)).toHaveLength(pages.length);
      return checkImages(pages, out.images).join("\n");
    };
    const PAIRS: readonly { pages?: () => PageModel[]; faults: readonly [Fault, Fault] }[] = [
      {
        // Full example pages so ink checks on late questions of the back page (question-8) are exercised end to end.
        pages: goodPages,
        faults: [
          ["hides the text", (s) => s.replace("else { it }", "else { hide(it) }"), /^Page 381: "heading" must print "3-20" and the image has no ink there\.$[^]*^Page 382: "question-8" must print/m],
          ["prints the QR code of the first page on each page", (s) => s.replace("for ink in region.ink {", 'for ink in if region.role == "qr" { model.pages.first().regions.last().ink.map(ink => { ink.rect.x += region.rect.x - model.pages.first().regions.last().rect.x; ink }) } else { region.ink } {'), /^Page 382: the QR code reads "https:\/\/unicalearning\.com\/tutor\/p\/example-front-381" and must read "https:\/\/unicalearning\.com\/tutor\/p\/example-back-382"\.$/m],
        ],
      },
      {
        faults: [
          ["hides one text", (s) => s.replace("else { it }", 'else if it.text == "×" { hide(it) } else { it }'), /^Page 381: "question-1" must print "×" and the image has no ink there\.$/m],
          ["prints the QR code a second time", (s) => s.replace("      if reports { report(region.id) }", '      if reports { report(region.id) }\n      if region.role == "qr" { place(origin, dx: -points(region.rect.w) * 3, dy: -points(region.rect.h), block(width: points(region.rect.w), height: points(region.rect.h), for ink in region.ink { put(ink.rect, region.rect, drawers.at(ink.kind)(ink)) })) }'), /^Page 381: the image has a second QR code, which reads "https:\/\/unicalearning\.com\/tutor\/p\/example-front-381"\.$/m],
        ],
      },
      {
        faults: [
          ["prints white text", (s) => s.replace("fill: luma(style.grey), ink.text", "fill: white, ink.text"), /"label-1" must print "\(1\)"/],
          ["leaves out the QR squares", (s) => s.replace("for ink in region.ink", 'for ink in if region.role == "qr" { () } else { region.ink }'), /^Page 381: the image has no QR code that can be read in its box\.$[^]*^Page 382: the image has no QR code/m],
        ],
      },
      {
        faults: [
          ["leaves out all filled squares", (s) => s.replace("fill: colors.at(ink.color), stroke: none", "fill: none, stroke: none"), /the image has no ink for a part of "question-1"/],
          ["leaves out the outlines", (s) => s.replace("points(ink.width) + colors.at(ink.color)", "none"), /the image has no ink for a part of "answer-1"/],
        ],
      },
    ];
    for (const { pages, faults } of PAIRS) {
      let problems: Promise<string> | undefined;
      const all = () => problems ??= drawnProblems(faults, pages ? pages() : smallPages());
      it.each(faults)("%s", async (_name, _change, problem) => { expect(await all()).toMatch(problem); });
    }
  });

  it("prints ink for every character that may be printed, in each pinned font", async () => {
    const [page] = goodPages();
    const characters = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((c) => isPrintable(c) && c !== " ");
    const all = FONT_ROLES.map((role, f): PageModel => {
      const ink = characters.map((c, i): Ink => ({ kind: "text", rect: { x: 122 + (i % 12) * 30, y: 100 + Math.floor(i / 12) * 28, w: 24, h: 24 }, role, text: c, align: "center" }));
      return { ...page, page: f + 1, regions: page.regions.filter((r) => r.role === "heading" || r.role === "qr").map((r) => (r.role === "heading" ? { ...r, rect: { x: 112, y: 100, w: 464, h: 560 }, ink } : r)) };
    });
    const out = await (await usualRenderer()).render(all);
    expect(checkTexts(all, out.texts)).toEqual([]);
    expect(checkFit(all, out.texts)).toEqual([]);
    expect(checkImages(all, out.images)).toEqual([]);
    expect(checkPdf(all, out.texts, out.pdf)).toEqual([]);
  });

  it("draws any text that may be printed where it reports it, with no move of a letter but the kerning of its fonts", async () => {
    const [page] = goodPages();
    const printable = Array.from({ length: 0x3000 }, (_, code) => String.fromCharCode(code)).filter(isPrintable);
    const region = (inks: Ink[], role: Region["role"], i: number): Region => ({ id: `${page.id}/texts-${i}`, role, rect: { x: 0, y: 0, w: 1200, h: 1320 }, item: null, part: null, ink: inks });
    // Any text in any size, weight, place and role, such as one that ends in points or a dash, which some typesetters hang over the edge.
    const word = fc.array(fc.constantFrom(...printable, ".", ".", "-", "–", "“", "”", "’"), { minLength: 1, maxLength: 16 }).map((c) => c.join("").trim()).filter((text) => text !== "");
    // Any text in any role of a pinned font, place and alignment, such as one that ends in points or a dash, which some typesetters hang over the edge.
    const any = fc.record({ text: word, role: fc.constantFrom(...ROLES_UP_TO_18), align: fc.constantFrom("left" as const, "center" as const, "right" as const), region: fc.constantFrom("heading" as const, "instruction" as const, "footer" as const, "label" as const, "question" as const) });
    const asked = [...["....", "a.", "one-", "“to”", "‘J’", "A–"].flatMap((text) => (["left", "center", "right"] as const).map((align) => ({ text, role: "page-title" as const, align, region: "footer" as const }))), ...fc.sample(any, { numRuns: 120, seed: 137 })];
    const texts = asked.map(({ region: role, ...text }, i) => region([{ kind: "text", rect: { x: (i % 3) * 400, y: Math.floor(i / 3) * 28 + 10, w: 390.3, h: 26 }, ...text }], role, i));
    // Every pair of characters, both ways round: "a" beside each later character, in each pinned font.
    const lineOf = (role: TypeRoleName) => TYPE_ROLES[role].size * 1.5;
    const pairs = FONT_ROLES.map((role, f) => region(printable.flatMap((a, i): Ink[] => (a === " " ? [] : [{ kind: "text", role, align: "left", rect: { x: 10, y: lineOf(role) * i, w: 3500, h: lineOf(role) }, text: printable.slice(i).concat(" ").reduce((text, b) => `${text}${b}${a}`, a) }])), "heading", f));
    const digits = [..."0123456789"];
    const numbers = FONT_ROLES.map((role, f) => region(digits.flatMap((a, i) => ["", ...digits].map((b, j): Ink => ({ kind: "text", role, align: "left", rect: { x: 10 + 50 * j, y: 30 * i, w: 49, h: 29 }, text: a + b }))), "question", f));
    const pages = [texts, ...pairs.map((r) => [r]), ...numbers.map((r) => [r])].map((regions, i): PageModel => ({ ...page, page: i + 1, size: i === 0 ? { w: 1200, h: 1320 } : i <= FONT_ROLES.length ? { w: 3600, h: 3600 } : { w: 600, h: 320 }, regions }));
    const out = await renderDrawing(assets(), pages);
    expect([checkTexts(pages, out.texts), checkFit(pages, out.texts), checkPdf(pages, out.texts, out.pdf)]).toEqual([[], [], []]);
    const kerning = FONT_ROLES.map((role, f) => {
      const width = new Map(out.texts.filter((t) => t.sheet === 2 + FONT_ROLES.length + f).map((t) => [t.text, t.natural.w]));
      const of = (text: string) => width.get(text) ?? Number.NaN;
      return Math.max(...digits.flatMap((a) => digits.map((b) => of(a + b) - of(a) - of(b)))) / TYPE_ROLES[role].size;
    });
    for (const widest of kerning) expect(widest).toBeLessThanOrEqual(DIGIT_KERNING);
    expect(Math.max(...kerning)).toBeGreaterThan(DIGIT_KERNING - 0.002);
  });

  describe("the fit of text", () => {
    /** A page of invented texts and nothing else: a name and a list of inks for each rectangle. */
    const invented = (inks: Record<string, Ink>): PageModel[] => {
      const [page] = goodPages();
      return [{ ...page, regions: Object.entries(inks).map(([name, ink]): Region => ({ id: `${page.id}/${name}`, role: "question", rect: ink.rect, item: null, part: null, ink: [ink] })) }];
    };
    const draw = async (pages: PageModel[]) => reportDrawing(assets(), pages);
    const box = (row: number, w: number, h: number, x = 100): Rect => ({ x, y: 100 + row * 40, w, h });
    const line = (text: string, rect: Rect, align: "left" | "center" | "right", role: TypeRoleName = "example-maths"): Ink => ({ kind: "text", rect, role, text, align });

    it("on one line is measured, and what does not fit is named and is not made to fit", async () => {
      const pages = invented({
        "fits-left": line("100", box(0, 32.4, 28), "left"), "fits-center": line("100", box(0, 32.4, 28, 200), "center"), "fits-right": line("100", box(0, 32.4, 28, 300), "right"),
        "wide-left": line("100", box(1, 32, 28), "left"), "wide-center": line("100", box(1, 32, 28, 200), "center"), "wide-right": line("100", box(1, 32, 28, 300), "right"),
        "wide-words": line("Two words and more", box(2, 100, 28), "left", "unit-code"), "wide-hyphens": line("one-two-three-four", box(2, 80, 28, 300), "center", "unit-code"),
        "high": line("8", box(3, 30, 12), "center"), "deep": line("gypq", box(3, 100, 14, 200), "left"), "not-deep": line("8888", box(3, 100, 14, 320), "left"),
        "tall": line("2", box(5, 30, 13), "center"), "bold": line("100", box(4, 25, 28), "left", "page-title"),
      });
      const out = await draw(pages);
      expect(checkTexts(pages, out.texts)).toEqual([]);
      expect(checkFit(pages, out.texts)).toEqual([
        // Geist Mono is 0.6 of its size wide for each character: 3 x 10.8 at 18 points, 18 x 9 at 15 points.
        ...["left", "center", "right"].map((side) => `Page 381: the text "100" of "wide-${side}" is 32.4 points wide and its place is 32.`),
        'Page 381: the text "Two words and more" of "wide-words" is 162 points wide and its place is 100.',
        'Page 381: the text "one-two-three-four" of "wide-hyphens" is 162 points wide and its place is 80.',
        'Page 381: the text "8" of "high" is 13.36 points high and its place is 12.',
        'Page 381: the text "gypq" of "deep" is 18.61 points high and its place is 14.',
        'Page 381: the text "2" of "tall" is 13.36 points high and its place is 13.',
        'Page 381: the text "100" of "bold" is 25.94 points wide and its place is 25.',
      ]);
    });

    it("draws fact text with the approved -0.22 px tracking between characters", async () => {
      const pages = invented({ fact: line("123", box(0, 60, 28), "left", "horizontal-fact") });
      const out = await renderDrawing(assets(), pages);
      expect(out.texts).toHaveLength(1);
      expect(out.texts[0].natural.w).toBeCloseTo(3 * 16.5 * 0.6 - 2 * 0.165, 8);
      expect(checkPdf(pages, out.texts, out.pdf)).toEqual([]);
    });

    const flow = (tokens: Extract<Ink, { kind: "flow" }>["tokens"], rect: Rect): Ink => ({ kind: "flow", rect, role: "body-large", tokens });
    const words = (text: string) => text.split(" ").map(wordToken);

    it("in a flow wraps between tokens and after hyphens and nowhere else, and what does not fit is named", async () => {
      const STORY = [...words("Mia has twenty-one hand-woven mats. She sells"), mathToken("21 - 5 = 16"), ...words("mats and/or rugs, 4–6 each day.")];
      const pages = invented({
        "story": flow(STORY, { x: 100, y: 100, w: 100, h: 150 }),
        "low": flow(STORY, { x: 300, y: 100, w: 100, h: 100 }),
        "word": flow(words("an extraordinarily long word"), { x: 100, y: 300, w: 60, h: 120 }),
        "part": flow(words("a well-extraordinarily made mat"), { x: 200, y: 300, w: 60, h: 120 }),
        "math": flow([wordToken("so"), mathToken("10 + 20 + 30"), wordToken("is")], { x: 300, y: 300, w: 60, h: 120 }),
      });
      const out = await draw(pages);
      expect(checkTexts(pages, out.texts)).toEqual([]);
      const problems = checkFit(pages, out.texts);
      expect(problems.filter((p) => p.includes('"story"'))).toEqual([]);
      expect(problems.filter((p) => p.includes('"low"'))).toEqual(["each", "day."].map((token) => `Page 381: the token "${token}" of "low" is below its place.`));
      const told = problems.join("\n");
      expect(told).toMatch(/^Page 381: the token "extraordinarily" of "word" is 84\.92 points wide and its place is 60\.$/m);
      expect(told).toMatch(/^Page 381: the token "well-extraordinarily" of "part" is 84\.92 points wide in the part "extraordinarily" and its place is 60\.$/m);
      expect(told).toMatch(/^Page 381: the token "10 \+ 20 \+ 30" of "math" is \d+\.\d+ points wide and its place is 60\.$/m);
      const own = out.texts.slice(0, STORY.flatMap((t) => t.pieces).length);
      const lines = [...new Set(own.map((t) => t.start.y))].map((y) => own.filter((t) => t.start.y === y).map((t) => t.text).join("|"));
      expect(lines).toEqual(["Mia|has|twenty-", "one|hand-|woven", "mats.|She|sells", "21 - 5 = 16|mats", "and/or|rugs,|4–6", "each|day."]);
    });

    it("in a flow that fits passes the checks of the image and the PDF", async () => {
      const [page] = goodPages();
      const ink = flow([...words("Mia has twenty-one hand-woven mats."), mathToken("21 - 5 = 16")], { x: 130, y: 300, w: 110, h: 100 });
      const pages = [{ ...page, regions: [...page.regions.filter((r) => r.role === "qr"), { id: `${page.id}/question-1`, role: "question", rect: ink.rect, item: null, part: null, ink: [ink] } satisfies Region] }];
      const out = await renderDrawing(assets(), pages);
      const inline = out.texts.find((run) => run.text === "21 - 5 = 16");
      expect(inline).toMatchObject({ font: "geist", weight: 400, size: 13 });
      expect([checkTexts(pages, out.texts), checkFit(pages, out.texts), checkImages(pages, out.images), checkPdf(pages, out.texts, out.pdf)]).toEqual([[], [], [], []]);
    });

    it("in a flow whose line starts with a \"j\" passes the image check, though the \"j\" prints left of its rectangle", async () => {
      // The "j" of Geist Regular starts 5 font units left of its advance box. A flow that starts at the left edge of a pixel
      // printed ink in the pixel before it, which the image check took for ink that the model does not have.
      const [page] = goodPages();
      const flows = [271, 272, 273].map((pixel, i): Region => {
        const ink = flow(words("juice boxes for the class"), { x: (pixel * 72) / 150, y: 200 + i * 150, w: 80, h: 100 });
        return { id: `${page.id}/question-${i + 1}`, role: "question", rect: ink.rect, item: null, part: null, ink: [ink] };
      });
      const pages = [{ ...page, regions: [...page.regions.filter((r) => r.role === "qr"), ...flows] }];
      const out = await renderDrawing(assets(), pages);
      expect(out.texts.filter((run) => run.text === "juice")).toHaveLength(3);
      expect([checkTexts(pages, out.texts), checkFit(pages, out.texts), checkImages(pages, out.images)]).toEqual([[], [], []]);
    });

    const TEXT = "text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), ink.text)";
    it.each<[string, (s: string) => string, RegExp]>([
      ["puts each text at the left", (s) => s.replace("sides.at(ink.align) + horizon", "left + horizon"), /"2" of "question-1" starts at/],
      ["puts each text at the top", (s) => s.replace("sides.at(ink.align) + horizon", "sides.at(ink.align) + top"), /of "heading" starts at/],
      ["draws smaller and lighter letters", (s) => s.replace("size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), ink.text", "size: points(style.size) * 0.9, weight: 400, tracking: points(style.tracking), fill: luma(style.grey), ink.text"), /of "heading" is geist of the size 13\.05 and the weight 400, and its role "page-title" is Geist of 14\.5 and 600/],
      ["uses a size from a helper call", (s) => s.replace("size: points(style.size)", "size: points(11)"), /of "heading" is geist of the size 11 and the weight 600/],
      ["uses a parenthesized weight", (s) => s.replace("weight: style.weight", "weight: (400)"), /of "heading" is geist of the size 14\.5 and the weight 400/],
      ["uses a parenthesized size and weight", (s) => s.replace("size: points(style.size), weight: style.weight", "size: (17pt), weight: (450)"), /of "heading" is geist of the size 17 and the weight/],
      ["draws in another family", (s) => s.replace("font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), ink.text", 'font: "Geist", size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), ink.text'), /"2" of "question-1" is geist of the size 21 and the weight 400, and its role "column-maths" is Geist Mono of 21 and 400/],
      ["makes each text narrower", (s) => s.replace(TEXT, `scale(x: 90%, ${TEXT})`), /"Multiplying 2 digits by 1 digit" of .* was not drawn at its place/],
      ["leaves room between the letters", (s) => s.replace("tracking: points(style.tracking)", "tracking: 1em"), /of "heading" is \d+\.?\d* points wide and its place is 255\.75/],
    ])("a drawing file that %s stops", async (_name, change, problem) => {
      const pages = smallPages().slice(0, 1);
      const out = await reportDrawing(template("fit.typ", change), pages);
      expect([...checkTexts(pages, out.texts), ...checkFit(pages, out.texts)].join("\n")).toMatch(problem);
    });

    it.each<[string, (s: string) => string, RegExp, RegExp]>([
      ["moves what it prints, and not what it reports", (s) => s.replace("else { it }", "else { box(move(dx: 6 * 1pt, it)) }"), /^$/, /^Page 381: the PDF draws the text "3-20" at \(118, 51\)/],
      ["cuts what it prints", (s) => s.replace("height: points(rect.h), body)", "height: points(rect.h), clip: not reports, body)"), /^$/, /^The PDF has the drawing command "W/],
      ["prints a dark red in place of black", (s) => s.replace("(black: black)", '(black: rgb("#300000"))'), /the image has a colour that is not a grey/, /^The PDF has a colour that is not a grey\.$/],
      ["prints a dark grey in place of black", (s) => s.replace("(black: black)", '(black: luma(40))'), /the image has the grey 40, which the model does not use/, /in the grey 0\.1\d*, and it must be black/],
      ["prints a text in another grey than its role", (s) => s.replace("fill: luma(style.grey), ink.text", "fill: luma(style.grey + 30), ink.text"), /^$/, /^Page 381: the PDF draws the text "3-20" in the grey 0\.16\d*, and its role "unit-code" has 0\.05/],
      ["prints a square in each answer area", (s) => s.replace("if reports { report(region.id) }", 'if reports { report(region.id) }\n      if region.role == "answer" { place(center + horizon, rect(width: 1pt, height: 1pt, fill: luma(240))) }'), /the image has ink that the model does not have, at .* in "answer-1"/, /^Page 381: the PDF draws a fill .* and the model has an outline/],
    ])("a drawing file that %s stops", async (_name, change, imageProblem, pdfProblem) => {
      const pages = smallPages().slice(0, 1);
      const out = await renderDrawing(template("print.typ", change), pages);
      expect([checkTexts(pages, out.texts), checkFit(pages, out.texts)]).toEqual([[], []]);
      expect(checkPdf(pages, out.texts, out.pdf).join("\n")).toMatch(pdfProblem);
      if (imageProblem.source !== "^$") expect(checkImages(pages, out.images).join("\n")).toMatch(imageProblem);
    });
  });

  it("a QR text of any length that has a code can be read back from its page image", async () => {
    const [front] = smallPages();
    const box = front.regions.find((r) => r.role === "qr");
    if (!box) throw new Error("no QR code");
    const qrPage = (qr: string): PageModel[] => {
      const squares = qrSquares(box.rect, qr);
      return typeof squares === "string" ? [] : [{ ...front, qr, regions: [{ ...box, id: `qr-${qr.length}`, ink: squares }] }];
    };
    const texts = Array.from({ length: 100 }, (_, i) => `https://unicalearning.com/tutor/p/${"abcDEF0123456789-".repeat(6)}`.slice(0, i + 1));
    const longest = texts.filter((t) => qrPage(t).length > 0).at(-1) ?? "";
    expect(longest.length).toBeGreaterThan(60);
    const pages = [texts[0], texts[14], texts[40], longest].flatMap(qrPage);
    expect(pages).toHaveLength(4);
    expect(checkImages(pages, (await (await usualRenderer()).render(pages)).images)).toEqual([]);
  });

  it.each<[string, (s: string) => string]>([
    ["moves a rectangle", (s) => s.replace("dx: points(rect.x - from.x)", "dx: points(rect.x - from.x + 1)")],
    ["makes a rectangle wider", (s) => s.replace("width: points(rect.w)", "width: points(rect.w + 1)")],
    ["skips a rectangle", (s) => s.replace("for region in sheet.regions", "for region in sheet.regions.slice(1)")],
  ])("a drawing file that %s does not match the model", async (_name, change) => {
    const pages = smallPages().slice(0, 1);
    const out = await reportDrawing(template("moved.typ", change), pages);
    expect(checkPositions(pages, out.positions)).not.toEqual([]);
  });

  it.each<[string, (s: string) => string]>([
    ["adds a digit", (s) => s.replace("ink.text),", 'ink.text + "1"),')],
    ["leaves text out", (s) => s.replace("ink.text),", "[]),")],
    ["prints text of its own", (s) => s.replace("if reports { report(region.id) }", "if reports { report(region.id) }\n      place(origin)[more]")],
    ["puts text in another place", (s) => s.replace("dy: points(rect.y - from.y)", "dy: points(rect.y - from.y + 1)")],
  ])("a drawing file that %s does not match the model", async (_name, change) => {
    const pages = smallPages().slice(0, 1);
    const out = await reportDrawing(template("text.typ", change), pages);
    expect(checkTexts(pages, out.texts)).not.toEqual([]);
  });

  it("puts the font of each role that the pages use into the PDF, and no other: a page with no notation needs no math font", async () => {
    const { pages, out } = await example();
    const text = Buffer.from(out.pdf).toString("latin1");
    const used = new Set(pages.flatMap((p) => p.regions.flatMap((r) => r.ink.flatMap((ink) => (ink.kind === "text" || ink.kind === "flow" ? [`${TYPE_ROLES[ink.role].font}.ttf`] : [])))));
    expect([...new Set([...text.matchAll(/\/[A-Z]{6}\+([\w-]+)/g)].map((m) => `${m[1]}.ttf`))].sort()).toEqual([...used].sort());
    expect([...used].every((file) => file in PINS.fonts)).toBe(true);
  });

  it("writes nothing about the child or the time into the PDF", async () => {
    const text = Buffer.from((await example()).out.pdf).toString("latin1");
    expect(text).not.toMatch(/example-child|CreationDate|ModDate|20\d\d-\d\d-\d\dT/);
  });

  // One at a time: they change the environment and list the temp folder, which is of these tests alone.
  describe.sequential("environment isolation, read-only bundles and temp cleanup", () => {
    const usual = process.env.TMPDIR;
    beforeAll(() => {
      process.env.TMPDIR = inFolder("private-temp");
      mkdirSync(process.env.TMPDIR);
    });
    afterAll(() => {
      if (usual === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = usual;
    });
    const listTempWorkDirs = () => readdirSync(tmpdir()).filter((name) => name.startsWith("workbook-v2-"));

    it("does not leak process.env or TYPST_FONT_PATHS to Typst", async () => {
      const spyProgram = inFolder("env-spy.sh");
      writeFileSync(spyProgram, "#!/bin/sh\nenv >&2\nexit 1\n", { mode: 0o755 });
      const spyPins = { ...PINS, targets: { ...PINS.targets, [assets().target]: { archiveSha256: "0".repeat(64), programSha256: sha256(readFileSync(spyProgram)) } } };
      const extraFonts = inFolder("env-fonts");
      mkdirSync(extraFonts, { recursive: true });
      cpSync(join(assets().fontsDir, "Geist-Regular.ttf"), join(extraFonts, "Geist-Regular.ttf"));
      const prevSecret = process.env.UNICA_TEST_SECRET;
      const prevFontPaths = process.env.TYPST_FONT_PATHS;
      process.env.UNICA_TEST_SECRET = "must-not-reach-typst";
      process.env.TYPST_FONT_PATHS = extraFonts;
      try {
        let message = "";
        try {
          await renderWith({ ...assets(), program: spyProgram }, smallPages(), spyPins);
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
        }
        expect(message).toContain("NODE_ENV=production");
        expect(message).not.toContain("UNICA_TEST_SECRET");
        expect(message).not.toContain("must-not-reach-typst");
        expect(message).not.toContain("TYPST_FONT_PATHS");
        await expect(renderDrawing(template("env-font.typ", (s) => s.replace("font: style.family", 'font: "Helvetica"')))).rejects.toThrow(/unknown font family/);
      } finally {
        if (prevSecret === undefined) delete process.env.UNICA_TEST_SECRET;
        else process.env.UNICA_TEST_SECRET = prevSecret;
        if (prevFontPaths === undefined) delete process.env.TYPST_FONT_PATHS;
        else process.env.TYPST_FONT_PATHS = prevFontPaths;
      }
    });

    it("works when the bundle folder is read-only, both with and without execute permission on the program", async () => {
      const bundle = inFolder("ro-bundle");
      const fontsDir = join(bundle, "fonts");
      const program = join(bundle, "typst");
      const tmpl = join(bundle, "page.typ");
      mkdirSync(fontsDir, { recursive: true });
      // A clone where the disk can make one: the program has 45 MB.
      cpSync(assets().program, program, { mode: constants.COPYFILE_FICLONE });
      cpSync(assets().template, tmpl);
      for (const file of Object.keys(PINS.fonts)) cpSync(join(assets().fontsDir, file), join(fontsDir, file));

      const { pages, out: baseline } = await smallExample();

      const lockReadOnly = (programMode: number) => {
        for (const file of Object.keys(PINS.fonts)) chmodSync(join(fontsDir, file), 0o444);
        chmodSync(fontsDir, 0o555);
        chmodSync(tmpl, 0o444);
        chmodSync(program, programMode);
        chmodSync(bundle, 0o555);
      };
      const unlock = () => {
        chmodSync(bundle, 0o755);
        chmodSync(fontsDir, 0o755);
        chmodSync(program, 0o755);
        chmodSync(tmpl, 0o644);
        for (const file of Object.keys(PINS.fonts)) chmodSync(join(fontsDir, file), 0o644);
      };

      try {
        // Case 1: read-only bundle where program keeps execute bit (0o555).
        lockReadOnly(0o555);
        const execOut = await renderWith({ program, target: assets().target, fontsDir, template: tmpl }, pages);
        expect(Buffer.compare(execOut.pdf, baseline.pdf)).toBe(0);
        expect(execOut.images.map((img, i) => Buffer.compare(img, baseline.images[i]))).toEqual([0, 0]);
        unlock();

        // Case 2: read-only bundle where program lost execute bit (0o444), staged in temp with copyIfNotExecutable.
        lockReadOnly(0o444);
        const before = new Set(listTempWorkDirs());
        const stagedOut = await renderWith({ program, target: assets().target, fontsDir, template: tmpl, copyIfNotExecutable: true }, pages);
        expect(Buffer.compare(stagedOut.pdf, baseline.pdf)).toBe(0);
        expect(stagedOut.images.map((img, i) => Buffer.compare(img, baseline.images[i]))).toEqual([0, 0]);
        expect(listTempWorkDirs().filter((name) => !before.has(name))).toEqual([]);

        // Tampered non-executable program is still refused by SHA-256 even when copyIfNotExecutable is true.
        unlock();
        writeFileSync(program, "not-the-pinned-binary");
        lockReadOnly(0o444);
        await expect(renderWith({ program, target: assets().target, fontsDir, template: tmpl, copyIfNotExecutable: true }, pages)).rejects.toThrow(/is not the pinned Typst/);
      } finally {
        unlock();
      }
    });

    /** A stand-in for Typst. `body` runs in the folder of one drawing. */
    const standIn = async (name: string, body: string, timeoutMs?: number) => {
      const program = inFolder(name);
      writeFileSync(program, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      const pins = { ...PINS, targets: { ...PINS.targets, [assets().target]: { archiveSha256: "0".repeat(64), programSha256: sha256(readFileSync(program)) } } };
      return openRenderer({ ...assets(), program }, pins, { timeoutMs });
    };

    it("draws two different books at the same time, each in its own folder", async () => {
      const meet = inFolder("meet");
      mkdirSync(meet);
      // Each drawing writes its folder and its pages, then waits until it sees two folders. Alone it would wait for ever.
      const renderer = await standIn("meets.sh", `echo "$(pwd)" > "${meet}/$(basename "$(pwd)")"; cp pages.json "${meet}/$(basename "$(pwd)").json"; while [ "$(ls "${meet}" | grep -v json | wc -l)" -lt 2 ]; do sleep 0.02; done; echo met >&2; exit 1`, 10_000);
      const [front, back] = smallPages();
      const results = await Promise.allSettled([renderer.render([front]), renderer.render([back])]);
      expect(results.map((r) => (r.status === "rejected" ? String(r.reason) : "drawn"))).toEqual([expect.stringContaining("met"), expect.stringContaining("met")]);
      const pagesSeen = readdirSync(meet).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(meet, f), "utf8")).pages[0].page);
      expect(pagesSeen.sort()).toEqual([front.page, back.page]);
      expect(listTempWorkDirs()).toEqual([]);
    });

    it("draws the same bytes at the same time, also from a program that may not run", async () => {
      const noExec = inFolder("concurrent-noexec");
      cpSync(quick().assets.program, noExec);
      chmodSync(noExec, 0o444);
      const pages = smallPages();
      const [plain, copied] = await Promise.all([usualRenderer(), openRenderer({ ...assets(), program: noExec, copyIfNotExecutable: true }, quick().pins)]);
      const [one, two, three] = await Promise.all([plain.render(pages), copied.render(pages), copied.render(pages)]);
      for (const other of [two, three]) {
        expect(Buffer.compare(one.pdf, other.pdf)).toBe(0);
        expect(one.images.map((image, i) => Buffer.compare(image, other.images[i]))).toEqual([0, 0]);
      }
      expect(listTempWorkDirs()).toEqual([]);
    });

    it("removes its folder after a failure", async () => {
      await expect(renderDrawing(template("cleanup-err.typ", (s) => `${s}\n#unknown-fn()`))).rejects.toThrow(/Typst reported:/);
      expect(listTempWorkDirs()).toEqual([]);
    });

    it("kills a program that started and does not end, and removes its folder", async () => {
      // All three runs of a drawing must have started when the time is over. A busy computer gets more time for that.
      let ids: number[] = [];
      for (let limit = 400; ids.length < 3 && limit <= 25_600; limit *= 4) {
        const started = inFolder(`started-${limit}`);
        const renderer = await standIn(`slow-${limit}.sh`, `echo $$ >> "${started}"; exec sleep 60`, limit);
        const before = Date.now();
        await expect(renderer.render(smallPages())).rejects.toThrow(/Typst reported:/);
        expect(Date.now() - before).toBeLessThan(limit + 20_000);
        ids = existsSync(started) ? readFileSync(started, "utf8").trim().split("\n").map(Number) : [];
        for (const id of ids) expect(() => process.kill(id, 0)).toThrow(/ESRCH/);
        expect(listTempWorkDirs()).toEqual([]);
      }
      expect(ids).toHaveLength(3);
    }, 60_000);

    it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 60_001, 2_147_483_647, 2_147_483_648])("refuses a time limit of %s ms", async (timeoutMs) => {
      await expect(openRenderer(assets(), PINS, { timeoutMs })).rejects.toThrow("The time limit must be a whole number of milliseconds from 1 to 60000.");
    });

    it.each<[string, (place: string) => void]>([
      ["a named pipe", (place) => execFileSync("mkfifo", [place])],
      ["a folder", (place) => mkdirSync(place)],
      ["a link", (place) => symlinkSync(assets().program, place)],
    ])("does not wait for or follow %s in the place of the program", async (name, make) => {
      const place = inFolder(`odd-${name.replaceAll(" ", "-")}`);
      make(place);
      await expect(openRenderer({ ...assets(), program: place })).rejects.toThrow(/is not at/);
    });
  });
});
