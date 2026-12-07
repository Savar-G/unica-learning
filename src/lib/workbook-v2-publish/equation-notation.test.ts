import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runScanCrops } from "../scan-crops";
import { memoryScanCropStore } from "../scan-crops-memory";
import { regionsProblem } from "../workbook-print-contract";
import { printedPixels } from "../workbook-print-layout";
import { buildBook, wholeBook } from "../workbook-v2/build/build-book";
import { checkPage } from "../workbook-v2/checks/page-rules";
import { printedAnswerProblem, questionRows, regionsByItem } from "../workbook-v2/checks/printed-answers";
import { PRINT_RULES, type Notation } from "../workbook-v2/contract";
import type { MathInk } from "../workbook-v2/checks/texts";
import type { Renderer, Rendering } from "../workbook-v2/renderer";
import { itemRegions } from "../workbook-v2/layout/build-pages";
import { TEMPLATES } from "../workbook-v2/layout/templates";
import { SHAPES } from "../workbook-v2/shapes";
import { decimalColumn, decimalExpression, decimalFromFraction, fractionExpression } from "../workbook-v2/shapes/expression-shapes";
import { expressionFace } from "../workbook-v2/shapes/fraction";
import { quickRenderer, skipTypstTests } from "../workbook-v2/testing/typst";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { writeBook } from "./contract-writer";
import { allocationOf } from "./input";
import { PARENT, request } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

const number = (text: string): Extract<Notation, { kind: "num" }> => ({ kind: "num", text });
const stacked = (top: string, bottom: string): Notation => ({
  kind: "frac", form: "stacked", num: number(top), den: number(bottom),
});
const grouped: Notation = {
  kind: "row", items: [
    { kind: "group", body: { kind: "row", items: [stacked("2", "5"), { kind: "sign", sign: "+" }, stacked("1", "10")] } },
    { kind: "sign", sign: "×" }, number("3"),
  ],
};
const EXPRESSION = "(2/5 + 1/10) × 3";
const SUBTRACTION = "1 1/2 - 1/4";
const mixedSubtraction: Notation = {
  kind: "row", items: [
    { kind: "mixed", whole: number("1"), num: number("1"), den: number("2") },
    { kind: "sign", sign: "−" }, stacked("1", "4"),
  ],
};
const INTEGRAL_FIXTURE = "3/2 + 1/2";
const variable = { kind: "var", name: "x" } as const;
const integral: Notation = { kind: "integral", lower: number("0"), upper: number("2"), body: variable, variable };

it.each([
  [fractionExpression, "1 1⁄2 − 1⁄4", "1 1/2 - 1/4", "1 1/4"],
  [decimalExpression, "1.75 − 1⁄4", "1.75 - 1/4", "1 1/2"],
  [decimalColumn, "1.75 − 0.25", "1.75 - 0.25", "1.5"],
  [decimalFromFraction, "1 1⁄4", "1 1/4", "1.25"],
] as const)("$0.id reads typed notation back into the bank's expression", (shape, printed, expression, value) => {
  expect(shape.solveAgain([`${printed}=□`])).toEqual({
    question: { expression },
    answer: { parts: [{ name: "answer", kind: shape.answerKind, value }] },
  });
});

it("fits notation in the prompt band above a coordinate grid", () => {
  const place = TEMPLATES.get("line-graphs-1x3")?.sides.front.places[0];
  if (!place || !("graph" in place)) throw new Error("Missing the graph template");
  const regions = itemRegions(place, {
    id: "graph-notation", number: 1, shape: "graph.line-grid", question: { rising: 1, falling: 3 },
    face: expressionFace(stacked("7", "2")), answer: { parts: [{ name: "answer", kind: "solution-pair", value: "(1, 2)" }] },
  }, (name) => name);
  const question = regions.find((region) => region.role === "question");
  expect(question?.ink[0]).toMatchObject({ kind: "math", rect: { y: place.slot.y, h: place.graph.y - place.slot.y } });
  expect(question && question.rect.y + question.rect.h).toBeCloseTo(place.graph.y);
  expect(regions.find((region) => region.role === "graph")).toBeDefined();
});

describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("typed notation on an equation face", () => {
  // The grouped fraction is too long for the compact place of a staggered fraction row: it takes the full row from the left.
  it.each([["expressions-1x10", "center", "center"], ["fractions-1x8", "left", "right"]] as const)("prints and scans equations in %s", async (template, align, shortAlign) => {
    const snapshot = {
      ...CONFORMANCE_SNAPSHOT,
      sheets: CONFORMANCE_SNAPSHOT.sheets.map((sheet) => sheet.id !== "times-facts" ? sheet : {
        ...sheet, front: {
          instruction: "Find the value.", template,
          rows: [
            { id: "integral-slot", shape: fractionExpression.id, items: 1, limits: { expressions: [INTEGRAL_FIXTURE] } },
            { id: "mixed-subtraction", shape: fractionExpression.id, items: 1, limits: { expressions: [SUBTRACTION] } },
            { id: "grouped-fraction", shape: fractionExpression.id, items: 1, limits: { expressions: [EXPRESSION] } },
          ],
        },
      }),
    };
    const fixture = request({ snapshot });
    const qrTokens = Array.from({ length: 8 }, (_, i) => `notation${String(i).padStart(16, "0")}`);
    const planned = allocationOf(fixture, { workbookId: "77777777-7777-4777-8777-777777777777", qrTokens, allocatedAt: "2026-12-05T12:00:00.000Z", parentId: PARENT });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const allocation = { ...planned.candidate, parentId: PARENT, workbookNumber: 1 };
    const shapes = new Map(SHAPES).set(fractionExpression.id, {
      ...fractionExpression,
      solveAgain(rows: Parameters<typeof fractionExpression.solveAgain>[0]) {
        // The integral shape is a fixture. Its fixed answer is 2.
        return rows.length === 1 && rows[0] === "∫[0,2] x dx=□"
          ? fractionExpression.solveAgain([`${INTEGRAL_FIXTURE}=□`])
          : fractionExpression.solveAgain(rows);
      },
      face(question: Parameters<typeof fractionExpression.face>[0]) {
        if (question.expression === INTEGRAL_FIXTURE) return expressionFace(integral);
        if (question.expression === EXPRESSION) return expressionFace(grouped);
        if (question.expression === SUBTRACTION) return expressionFace(mixedSubtraction);
        return fractionExpression.face(question);
      },
    });
    const folder = mkdtempSync(join(tmpdir(), "workbook-v2-equation-notation-"));
    try {
      const renderer = await quickRenderer(folder);
      const renders: Rendering[] = [];
      const recorded: Renderer = {
        ...renderer,
        async render(pages) {
          const drawing = await renderer.render(pages);
          renders.push(drawing);
          return drawing;
        },
      };
      const built = await buildBook({ snapshot, book: allocation.allocation.book }, recorded, wholeBook(allocation.allocation.pagesPerDay), shapes);
      if (built.status !== "built") throw new Error(JSON.stringify(built));
      const { items } = built;
      const item = items.find((i) => i.rowId === "grouped-fraction");
      const mixed = items.find((i) => i.rowId === "mixed-subtraction");
      const integralItem = items.find((i) => i.rowId === "integral-slot");
      const [printed] = renders;
      if (!item || !mixed || !integralItem || !printed) throw new Error("Fixture is missing an equation slot or render");
      const pages = built.pages.map(({ model }) => model);
      const regions = regionsByItem(pages);
      const own = regions.get(item.id) ?? [];
      const question = own.find((region) => region.role === "question");
      const slot = own.find((region) => region.role === "slot");
      const [math, equals] = question?.ink ?? [];
      if (math?.kind !== "math" || !slot || !question) throw new Error("Missing the equation's notation cell");
      expect(math.notation).toEqual(grouped);
      expect(math.align).toBe(align);
      expect(math.rect).toMatchObject({ y: slot.rect.y, h: slot.rect.h });
      expect(equals?.rect.h).toBe(PRINT_RULES.textHeight);
      const measured = printed.texts.filter((text) => text.flow === null && text.notation !== undefined);
      expect(measured).toHaveLength(3);
      for (const { natural } of measured) {
        const height = natural.above + natural.below;
        expect(height).toBeGreaterThan(PRINT_RULES.textHeight);
        expect(height).toBeLessThan(slot.rect.h);
      }
      const rows = questionRows(own, item.face);
      expect(rows).toEqual(["(2⁄5 + 1⁄10) × 3=□"]);
      expect(fractionExpression.solveAgain(rows)).toEqual({ question: { expression: EXPRESSION }, answer: item.answer });
      expect(questionRows(regions.get(integralItem.id) ?? [], integralItem.face)).toEqual(["∫[0,2] x dx=□"]);
      expect(printedAnswerProblem(item, own, shapes)).toBeNull();
      expect(questionRows(regions.get(mixed.id) ?? [], mixed.face)).toEqual(["1 1⁄2 − 1⁄4=□"]);
      expect(regions.get(mixed.id)?.find((region) => region.role === "question")?.ink[0]).toMatchObject({ kind: "math", align: shortAlign });
      expect(printedAnswerProblem(mixed, regions.get(mixed.id) ?? [], shapes)).toBeNull();
      const wrong = stacked("2", "5");
      const tamper = (changes: Partial<MathInk>) => ({ ...question, ink: [{ ...math, ...changes }, ...question.ink.slice(1)] });
      const otherAlign = align === "center" ? "right" : "center";
      for (const changes of [{ notation: wrong }, { align: otherAlign }, { role: "example-maths" }] satisfies Partial<MathInk>[]) {
        const page = { ...pages[0], regions: pages[0].regions.map((region) => region === question ? tamper(changes) : region) };
        expect(checkPage(page, items)).toEqual(expect.arrayContaining([expect.stringContaining('must print "(2⁄5 + 1⁄10) × 3"')]));
      }
      expect(printedAnswerProblem(item, own.map((region) => region === question ? tamper({ notation: wrong }) : region), shapes))
        .toEqual({ rows: ["2⁄5=□"], problem: "the printed question cannot be read as frac.expression" });
      const changedQuestion = (changed: typeof question) => ({ ...pages[0], regions: pages[0].regions.map((region) => region === question ? changed : region) });
      expect(checkPage(changedQuestion(tamper({ notation: number("[a]") })), items))
        .toEqual(expect.arrayContaining([expect.stringContaining("has an unfilled notation number")]));
      const short = { y: math.rect.y + (math.rect.h - PRINT_RULES.textHeight) / 2, h: PRINT_RULES.textHeight };
      expect(checkPage(changedQuestion({ ...tamper({ rect: { ...math.rect, ...short } }), rect: { ...question.rect, ...short } }), items))
        .toEqual(expect.arrayContaining([expect.stringContaining("must give its notation the height of its equation row")]));
      const { payload } = writeBook(built, allocation);
      const model = pages[0];
      const image = payload.pages[0].image;
      for (const [equation, prompt, answerValue] of [
        [item, "(2⁄5 + 1⁄10) × 3 = □", "1 1/2"],
        [integralItem, "∫[0,2] x dx = □", "2"],
      ] as const) {
        expect(payload.itemAnswers.find((answer) => answer.itemId === equation.id))
          .toMatchObject({ prompt, answerKind: "fraction", answerValue });
        const saved = payload.questions.find((question) => question.pageNumber === 1 && question.number === equation.number);
        const box = regions.get(equation.id)?.find((region) => region.role === "answer");
        const reach = regions.get(equation.id)?.find((region) => region.role === "reach");
        if (!saved || !box || !reach) throw new Error("The answer area did not reach the scan contract");
        expect(regionsProblem(saved.regions, image)).toBeNull();
        expect(saved.regions).toEqual([{
          id: "answer", kind: "box",
          box: printedPixels(box.rect, model.size, image), reach: printedPixels(reach.rect, model.size, image),
        }]);
      }
      const page = payload.pages[0];
      const questions = payload.questions.filter((question) => question.pageNumber === 1);
      const bytes = printed.images[0];
      const now = Date.parse("2026-12-05T12:00:00Z");
      const revision = payload.workbook.printedRevision;
      const ref = { parent: PARENT, photo: "notation-photo" };
      const memory = memoryScanCropStore({ now: () => now });
      memory.printed.set(page.image.path, bytes);
      memory.photos.set(ref.photo, {
        parent: PARENT, state: "saved", createdAt: now, expiresAt: now + 100_000, bytes, storedBytes: bytes.length,
        frame: {
          book: { printedRevision: revision }, printedRevision: revision,
          page: { printContract: page.printContract, qrToken: page.qrToken, imagePath: page.image.path, others: [], questions },
        },
      });
      expect(await runScanCrops(memory.store, ref, "notation-lease")).toMatchObject({ status: "ready", notSupported: [] });
      expect(memory.calibrations.get(ref.photo)?.result?.crops?.map((crop) => crop.number))
        .toEqual(questions.map((question) => question.number));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 30_000);
});
