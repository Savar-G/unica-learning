// The test of each template (architecture spec 11.1, per template): every place of both sides holds the widest question
// that the template takes, the page passes the page rules, and Typst draws every rectangle where the model puts it, with
// the three fit and ink layers of a book (11.4). Every question is made by a registered shape, as a bank row makes it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SnapshotSheet } from "../bank/snapshot";
import { checkLayout } from "../checks/layout-check";
import { placeProblems } from "../checks/level-check";
import { checkPage } from "../checks/page-rules";
import { bottom } from "../checks/rects";
import { CONTENT_WIDTH, contentLeft, DIVISION_REVIEW, MIXED_DIVISION_TEMPLATE, isMixedBookDivision, PRINT_RULES, isExampleTemplate, isOpenTemplate, PAPER, type Answer, type BookItem, type Face, type PageModel, type Rect, type Side } from "../contract";
import { lineGraphOf } from "../line-graph";
import type { Renderer } from "../renderer";
import { SHAPES } from "../shapes";
import { fractionAdd } from "../shapes/fraction-add";
import { fractionAddGuided } from "../shapes/fraction-add-guided";
import { mulLine } from "../shapes/mul-line";
import { formsOf, type Shape } from "../shapes/shape";
import { inventedBook } from "../testing/sample";
import { SHAPE_REGISTRATIONS } from "../testing/shape-registrations";
import { quickRenderer, skipTypstTests } from "../testing/typst";
import { buildPages } from "./build-pages";
import { bookGuidedColumn, bookGuidedPlace } from "./book-guided-fraction";
import { isDivisionReviewTemplate } from "./division-continuations";
import { isBookFractionTemplate } from "./guided-fraction";
import { fitDrawnWorkbookPages } from "./row-fit";
import { STACKED_REWRITE_TEMPLATE } from "./fraction-rewrite-place";
import { LAYOUTS, LEVEL_3_LAYOUTS, needsOf, placeProblem, placesForPage, sidePlaces, supportsGraphTemplate, TEMPLATES, type ItemPlace, type PageTemplate } from "./templates";
import { WORKSHEET_EQUALS_BOX_GAP } from "./worksheet-math-ink";

const SIDES: readonly Side[] = ["front", "back"];

it("keeps the final equals signs next to a shared compact fraction answer column", () => {
  const template = TEMPLATES.get("book-guided-fractions");
  if (!template) throw new Error("missing compact fraction template");
  const places = sidePlaces(template, "front", 2).places;
  const questions: Parameters<typeof fractionAdd.face>[0][] = [
    { operands: [{ whole: 0, top: 1, bottom: 3 }, { whole: 0, top: 1, bottom: 6 }] },
    { operands: [{ whole: 0, top: 1, bottom: 12 }, { whole: 0, top: 1, bottom: 16 }] },
  ];
  const rows = questions.map((question, i) => ({
    face: fractionAdd.face(question), answer: fractionAdd.answer(question), number: i + 1,
  }));
  const column = bookGuidedColumn(places, rows);
  expect(column).toBeDefined();
  for (const [i, { face, answer, number }] of rows.entries()) {
    if (face.kind !== "equation") throw new Error("expected a fraction equation");
    const layout = bookGuidedPlace(places[i], face, answer, column, number);
    const equals = layout?.ink.at(-1);
    const result = layout?.areas.at(-1);
    if (!result || equals?.kind !== "text") throw new Error("expected a final equals and answer box");
    expect(equals.text).toBe("=");
    expect(result.answer.x).toBe(column?.left);
    expect(result.answer.x - equals.rect.x - equals.rect.w).toBeCloseTo(WORKSHEET_EQUALS_BOX_GAP, 2);
  }
});

/** A question that some row of the bank can print: its shape, and the face and answer of its widest form. */
interface Candidate { shape: string; shapeVersion: number; question: unknown; face: Face; answer: Answer; size: number }

const sizeOf = (face: Face, answer: Answer) => Object.values(needsOf(face, answer)).reduce((sum, n) => sum + n, 0);

/** The widest form of each case of each registered shape, and the word problems of the invented book. Largest first. */
function candidates(): Candidate[] {
  const found: Candidate[] = [];
  for (const { id, cases } of SHAPE_REGISTRATIONS) {
    const shape = SHAPES.get(id) as Shape | undefined;
    if (!shape) continue;
    for (const { limits } of cases) {
      for (const { question, answer } of formsOf(shape, limits)) {
        const face = shape.face(question);
        found.push({ shape: id, shapeVersion: shape.version, question, face, answer, size: sizeOf(face, answer) });
      }
    }
  }
  for (const item of inventedBook().items.filter((i) => i.face.kind === "story")) {
    found.push({ shape: item.shape, shapeVersion: item.shapeVersion, question: item.question, face: item.face, answer: item.answer, size: sizeOf(item.face, item.answer) + (item.face.kind === "story" ? item.face.tokens.length : 0) });
  }
  const question = { a: 235, b: 30 };
  const face = mulLine.face(question), answer = mulLine.answer(question);
  found.push({ shape: mulLine.id, shapeVersion: mulLine.version, question, face, answer, size: sizeOf(face, answer) });
  const operands: Parameters<typeof fractionAdd.answer>[0]["operands"] = [
    { whole: 0, top: 1, bottom: 3 }, { whole: 0, top: 1, bottom: 6 },
  ];
  const direct = { operands };
  const guided = { operands, guide: "one" as const };
  for (const [shape, question, face, answer] of [
    [fractionAdd, direct, fractionAdd.face(direct), fractionAdd.answer(direct)],
    [fractionAddGuided, guided, fractionAddGuided.face(guided), fractionAddGuided.answer(guided)],
  ] as const) found.push({ shape: shape.id, shapeVersion: shape.version, question, face, answer, size: sizeOf(face, answer) });
  // Literal rewrite faces exercise the printer independently of which banks register the shape.
  const examples = [
    [{ text: "1/2" }, { text: "=" }, { blank: "blank-1" }, { text: "/" }, { text: "14" }],
    [{ text: "1/5" }, { text: "=" }, { blank: "blank-1" }, { text: "/" }, { text: "35" },
      { text: "2/7" }, { text: "=" }, { blank: "blank-2" }, { text: "/" }, { text: "35" }],
  ];
  examples.forEach((tokens, i) => {
    const face: Face = { kind: "equation", tokens };
    const answer: Answer = { parts: (i === 0 ? ["7"] : ["7", "10"]).map((value, j) => ({
      name: `blank-${j + 1}`, kind: "whole-number", value,
    })) };
    found.push({ shape: "frac.rewrite", shapeVersion: 1, question: {}, face, answer, size: sizeOf(face, answer) });
  });
  return found.sort((a, b) => b.size - a.size);
}

/** The widest question that one place takes. */
function widestFor(template: PageTemplate, place: ItemPlace, all: readonly Candidate[]): Candidate | undefined {
  return all.find((c) => supportsGraphTemplate(template, c.shape) && placeProblem(template, place, c.face, c.answer) === null && (!("graph" in place) || lineGraphOf(c.shape, c.question) !== null));
}

/**
 * One sheet of a template with `count` questions on each side, in the places that the planner gives them, each place full
 * (every place by default). Its first page is the first of a day, with the time log.
 */
function fullSheet(template: PageTemplate, index: number, all: readonly Candidate[], count?: number): { pages: PageModel[]; items: BookItem[] } | string {
  const sheetId = `template-${index + 1}`;
  const templateFor = (side: Side) => template.id === MIXED_DIVISION_TEMPLATE && side === "front"
    ? TEMPLATES.get("facts-2x8")! : template;
  const side = (side: Side) => ({
    ...(isMixedBookDivision(templateFor(side).id) && { rowFit: "balanced" as const }),
    instruction: templateFor(side).id === MIXED_DIVISION_TEMPLATE
      ? "Divide. Do the four facts above, and then write the quotient and remainder in each box."
      : "Answer each question.",
    template: templateFor(side), rows: [],
    ...(template.id.startsWith("example-book-") && {
      authoredExample: template.id.includes("facts")
        ? { equation: "7 × 3 = 21", explanation: "Multiply the two numbers." }
        : isBookFractionTemplate(template.id)
          ? { equation: "1/4 + 1/4 = 1/2", explanation: "Add the numerators when the denominators are the same." }
          : { equation: "LCM(8, 12) = 24", explanation: "Find the first common multiple." },
    }),
  });
  const sheet = { id: sheetId, firstPage: 2 * index + 1, topic: { id: "t", code: "3-1", title: "Every layout" }, front: side("front"), back: side("back") } as unknown as SnapshotSheet;
  const items: BookItem[] = [];
  for (const s of SIDES) {
    // The planner puts the questions of a side in the first places that `placesForPage` gives for their count.
    const wanted = count ?? template.sides[s].places.length;
    const assigned = templateFor(s);
    const places = placesForPage(assigned, s, wanted).slice(0, wanted);
    for (const [i, place] of places.entries()) {
      const allowed = isMixedBookDivision(assigned.id)
        ? all.filter(candidate => candidate.shape === ("above" in place ? "div.mental-bracket"
          : assigned.id === MIXED_DIVISION_TEMPLATE ? "div.fact"
          : assigned.id === "book-mixed-division-6-4" && i < 2 ? "div.check" : "mul.line"))
        : isBookFractionTemplate(assigned.id) ? all.filter(candidate =>
          candidate.shape === (assigned.id === "example-book-fractions-1x8" ? "frac.add" : "frac.add-guided")) : all;
      const widest = widestFor(assigned, place, allowed);
      if (!widest) return `${template.id}, ${s} side, place ${i + 1}: no registered question fits`;
      const { shape, shapeVersion, question, face, answer } = widest;
      items.push({ shape, shapeVersion, question, face, answer, id: `${sheetId}/1/${s}/${i + 1}`, sheetId, side: s, rowId: "row", number: i + 1, steps: [], difficulty: 0 });
    }
  }
  const built = buildPages([{ sheet, levelName: "3", attempt: 1, qr: { front: `https://unicalearning.com/tutor/p/${sheetId}-front`, back: `https://unicalearning.com/tutor/p/${sheetId}-back` }, items, startsDay: true }]);
  return built.ok ? { pages: built.pages, items } : built.problems.join(" ");
}

const ALL = [...TEMPLATES.values()];
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const rounded = (r: Rect): Rect => ({ x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) });
const moved = (r: Rect, dx: number): Rect => rounded({ ...r, x: r.x + dx });
/** The rectangles of a place, in a fixed order. */
const rectsOf = (value: unknown): Rect[] => {
  if (Array.isArray(value)) return value.flatMap(rectsOf);
  if (!value || typeof value !== "object") return [];
  if ("x" in value && "y" in value && "w" in value && "h" in value) return [value as Rect];
  return Object.values(value).flatMap(rectsOf);
};

describe("every template", () => {
  it("covers each Level 3 layout and its example sheet, with and without answer boxes", () => {
    for (const id of LEVEL_3_LAYOUTS) {
      expect(TEMPLATES.has(id), id).toBe(true);
      expect(TEMPLATES.get(`${id}-open`)?.open, id).toBe(true);
    }
    expect(LEVEL_3_LAYOUTS.filter(isExampleTemplate)).toEqual([
      "example-columns-2x3", "example-columns-wide-2x3", "example-facts-2x7", "example-facts-2x6", "example-sums-1x7", "example-blanks-1x7",
      "example-sequences-2x1", "example-remainders-1x7", "example-brackets-2x3", "example-brackets-1x3", "example-figures-1x3",
    ]);
    // Each example sheet holds the number its name says on each side: the worked example takes the rest (product spec 16.3).
    for (const id of LEVEL_3_LAYOUTS.filter(isExampleTemplate)) {
      const [, across, down] = /(\d)x(\d)$/.exec(id) ?? [];
      for (const s of SIDES) expect(TEMPLATES.get(id)?.sides[s].places.length, `${id} ${s}`).toBe(Number(across) * Number(down));
    }
    expect([...LAYOUTS.keys()].every((id) => !isOpenTemplate(id) && !isExampleTemplate(id))).toBe(true);
    // The page rules know an example sheet from its id alone, so the id and the panel of each side must agree.
    for (const template of ALL) for (const s of SIDES) expect(template.sides[s].example !== undefined, `${template.id} ${s}`).toBe(isExampleTemplate(template.id));
  });

  it.each(ALL.map((t) => [t.id, t] as const))("%s holds the same number of questions on both sides, and the back respects the spine zone", (id, template) => {
    const { front, back } = template.sides;
    expect(back.places.length).toBe(front.places.length);
    expect(front.places.length).toBeGreaterThan(0);
    // The margins are mirrored: the wide one is at the spine, on the left of a front page and the right of a back page,
    // and everything on the page moves with the content.
    const shift = isDivisionReviewTemplate(id)
      ? PRINT_RULES.outerMargin - PRINT_RULES.spineZone
      : contentLeft("back") - contentLeft("front");
    const expected = front.places.flatMap((place, i) => {
      // The outside column of the reviewed wide grid starts three points closer on the back.
      const compact = id === "facts-2x10-wide-answer" || (isMixedBookDivision(id) && "forms" in place);
      const inset = compact && i % 2 === 1 ? 3 : 0;
      if (id === STACKED_REWRITE_TEMPLATE && "rewrite" in place) {
        expect(place.maxNumeratorDigits).toBe(3);
        expect(place.slot.x + place.slot.w).toBeCloseTo(front.frame.qr.x - PRINT_RULES.line.gap);
        expect(place.question).toEqual(place.slot);
        return [
          moved({ ...place.slot, w: CONTENT_WIDTH }, shift),
          moved(place.label, shift),
          moved({ ...place.question, w: CONTENT_WIDTH }, shift),
        ];
      }
      return rectsOf(place).map((r) => moved(r, shift - inset));
    });
    expect(rectsOf(back.places).map(rounded)).toEqual(expected);
    expect(back.example && rounded(back.example)).toEqual(front.example && moved(front.example, shift));
    // The QR code is in the outer bottom corner of each side, the same size on both.
    expect(front.frame.qr.x + front.frame.qr.w).toBeGreaterThan(PAPER.w / 2);
    expect(back.frame.qr.x).toBeLessThan(PAPER.w / 2);
    expect([back.frame.qr.y, back.frame.qr.w, back.frame.qr.h]).toEqual([front.frame.qr.y, front.frame.qr.w, front.frame.qr.h]);
  });

  it("is frozen with all its parts, so that a change in place throws and cannot move a page that the checks judge by it", () => {
    const parts = (value: unknown): object[] => (value && typeof value === "object" ? [value, ...Object.values(value).flatMap(parts)] : []);
    for (const template of ALL) expect(parts(template).every((part) => Object.isFrozen(part)), template.id).toBe(true);
    const example = TEMPLATES.get("example-facts-2x7-open")!;
    expect(() => { example.sides.front.example!.y += 60; }).toThrow(TypeError);
    expect(() => { TEMPLATES.get("columns-2x4")!.sides.front.places[0].slot.h = 141; }).toThrow(TypeError);
    expect(() => { example.sides.back.places.push(example.sides.back.places[0]); }).toThrow(TypeError);
    expect([example.sides.front.example!.y, TEMPLATES.get("columns-2x4")!.sides.front.places[0].slot.h, example.sides.back.places.length]).toEqual([96, 130, 14]);
  });

  it("with no answer boxes has the rectangles of its template, and prints nothing in its answer areas", () => {
    for (const template of ALL.filter((t) => t.open)) {
      const boxed = TEMPLATES.get(template.id.replace(/-open$/, ""));
      expect(boxed && { ...boxed, id: template.id, open: true }, template.id).toEqual(template);
    }
  });

  describe("full of its widest questions", () => {
    const all = candidates();
    const sheets = ALL.map((template, i) => [template.id, fullSheet(template, i, all)] as const);
    const made = sheets.flatMap(([, sheet]) => (typeof sheet === "string" ? [] : [sheet]));
    const pages = made.flatMap((s) => s.pages);
    const items = made.flatMap((s) => s.items);

    it("can be filled and passes the page rules on both sides", () => {
      expect(sheets.flatMap(([, sheet]) => (typeof sheet === "string" ? [sheet] : []))).toEqual([]);
      expect(pages).toHaveLength(2 * ALL.length);
      expect(pages.flatMap((page) => checkPage(page, items))).toEqual([]);
      expect(pages.flatMap((page) => placeProblems(page, TEMPLATES.get(page.template)!, items.filter((i) => i.id.startsWith(`${page.id}/`))))).toEqual([]);
      for (const page of pages) {
        const answers = page.regions.filter((r) => r.role === "answer");
        expect(answers.every((a) => a.ink.length === (isOpenTemplate(page.template) ? 0 : 1)), page.template).toBe(true);
        if (isDivisionReviewTemplate(page.template)) {
          for (const area of answers.filter((a) => a.part === "remainder")) {
            expect([area.rect.w, area.rect.h]).toEqual([PRINT_RULES.answer.minWidth, PRINT_RULES.answer.minHeight]);
          }
        }
        expect(page.regions.filter((r) => r.role === "example").length, page.template).toBe(isExampleTemplate(page.template) ? 1 : 0);
      }
    });

    it("with each count of questions on both sides, has each question in its planned place and passes the page rules", () => {
      const problems: string[] = [];
      let checked = 0;
      const countsFor = (template: PageTemplate) => {
        if (isMixedBookDivision(template.id)) return [template.sides.back.places.length];
        const step = template.id === DIVISION_REVIEW.template ? 2 : 1;
        return Array.from({ length: template.sides.front.places.length / step }, (_, i) => (i + 1) * step);
      };
      ALL.forEach((template, i) => {
        for (const count of countsFor(template)) {
          const sheet = fullSheet(template, i, all, count);
          if (typeof sheet === "string") { problems.push(`${template.id} with ${count}: ${sheet}`); continue; }
          for (const page of sheet.pages) {
            checked++;
            const onPage = sheet.items.filter((item) => item.id.startsWith(`${page.id}/`));
            expect(onPage, `${template.id} ${page.side} ${count}`).toHaveLength(count);
            problems.push(...checkPage(page, sheet.items), ...placeProblems(page, TEMPLATES.get(page.template)!, onPage).map((p) => `${template.id} ${page.side} ${count}: ${p.message}`));
          }
        }
      });
      expect(problems).toEqual([]);
      expect(checked).toBe(2 * ALL.reduce((sum, t) => sum + countsFor(t).length, 0));
    });

    const skip = skipTypstTests();
    let folder = "";
    let renderer: Promise<Renderer> | undefined;
    beforeAll(() => { folder = mkdtempSync(join(tmpdir(), "workbook-v2-templates-")); });
    afterAll(() => rmSync(folder, { recursive: true, force: true }));

    it.skipIf(skip)("is drawn by Typst with every rectangle where the model puts it, and passes the fit and ink layers", async () => {
      renderer ??= quickRenderer(folder);
      const ready = await renderer;
      const mixedBack = pages.find(page => page.template === MIXED_DIVISION_TEMPLATE);
      expect(mixedBack?.regions.find(region => region.role === "instruction")?.ink).toHaveLength(2);
      const mixedReview = pages.find(page => page.template === "book-mixed-division-6-4");
      expect(items.filter(item => item.id.startsWith(`${mixedReview?.id}/`)).slice(0, 2).map(item => item.shape))
        .toEqual(["div.check", "div.check"]);
      const fitted = await fitDrawnWorkbookPages(ready, pages);
      const drawn = await ready.render(fitted);
      expect(checkLayout({ pages: fitted, items, drawn, wholeBook: false })).toEqual([]);
    }, 120_000);

    it.skipIf(skip).each([
      [STACKED_REWRITE_TEMPLATE, 87.56, 684.236],
      ["example-book-guided-fractions", 168, 699.14],
      ["book-fraction-stories-1x3", 185.003, 699.14],
    ])("fits and checks the balanced answer rows of %s", async (id, firstTop, lastBottom) => {
      renderer ??= quickRenderer(folder);
      const ready = await renderer;
      const front = pages.find(page => page.template === id && page.side === "front");
      if (!front) throw new Error(`The template harness is missing ${id}.`);
      const onPage = items.filter(item => item.id.startsWith(`${front.id}/`));
      const [fitted] = await fitDrawnWorkbookPages(ready, [{ ...front, rowFit: "balanced" }]);
      const answers = fitted.regions.filter(region => region.role === "answer");
      expect(answers[0].rect.y).toBeCloseTo(firstTop, 1);
      expect(bottom(answers[answers.length - 1].rect)).toBeCloseTo(lastBottom, 2);
      expect(checkLayout({ pages: [fitted], items: onPage, drawn: await ready.render([fitted]), wholeBook: false })).toEqual([]);

      const movedItem = onPage[1].id;
      const move = (rect: Rect): Rect => ({ ...rect, y: rect.y + 2 });
      const shifted = { ...fitted, regions: fitted.regions.map(region => region.item !== movedItem ? region : {
        ...region, rect: move(region.rect), ink: region.ink.map(mark => ({ ...mark, rect: move(mark.rect) })),
      }) };
      expect(checkLayout({ pages: [shifted], items: onPage, drawn: await ready.render([shifted]), wholeBook: false }))
        .toContainEqual(expect.objectContaining({ rule: "fit", message: "row 2 misses its measured vertical placement" }));
    }, 30_000);
  });
});

describe("a note after a row of a side that has fewer questions than places", () => {
  // Five facts of facts-2x10: three rows on the left and two on the right, at other heights. A right question below
  // the cut moves by the fixed shift and still stands in the note.
  it("is refused when it stands over a question moved below it", () => {
    const placed = sidePlaces(TEMPLATES.get("facts-2x10")!, "front", 5, { afterRow: 1 });
    expect(placed.note).toBe("the note after row 1 stands over a question that it moves below it");
  });
});
