import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runScanCrops } from "../scan-crops";
import { memoryScanCropStore } from "../scan-crops-memory";
import { regionsProblem } from "../workbook-print-contract";
import { printedPixels } from "../workbook-print-layout";
import { planBook } from "../workbook-v2/build/build-book";
import { checkDrawing } from "../workbook-v2/checks/drawn";
import { questionRows, regionsByItem } from "../workbook-v2/checks/printed-answers";
import { ENGINE_VERSION, type BookItem, type Notation, type Rect } from "../workbook-v2/contract";
import { itemRegions } from "../workbook-v2/layout/build-pages";
import { TEMPLATES } from "../workbook-v2/layout/templates";
import { SHAPES } from "../workbook-v2/shapes";
import { fractionExpression } from "../workbook-v2/shapes/expression-shapes";
import { expressionFace } from "../workbook-v2/shapes/fraction";
import { quickRenderer, skipTypstTests } from "../workbook-v2/testing/typst";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { writeBook } from "./contract-writer";
import { allocationOf } from "./input";
import { PARENT, request } from "./publish.fixtures";

vi.mock("server-only", () => ({}));

const number = (text: string): Notation => ({ kind: "num", text });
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
const EXPRESSION_TEMPLATE = "expressions-1x10";
const variable = { kind: "var", name: "x" } as const;
const integral: Notation = { kind: "integral", lower: number("0"), upper: number("2"), body: variable, variable };

/** A taller cell for the print test while the production geometry is being built. */
const room = (rect: Rect): Rect => ({ ...rect, y: rect.y - 12, h: rect.h + 24 });

describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("typed notation on an equation face", () => {
  it("prints grouped fractions and a bounded integral with the same answer areas as the scan contract", async () => {
    const snapshot = {
      ...CONFORMANCE_SNAPSHOT,
      sheets: CONFORMANCE_SNAPSHOT.sheets.map((sheet) => sheet.id !== "times-facts" ? sheet : {
        ...sheet, front: {
          instruction: "Find the value.", template: EXPRESSION_TEMPLATE,
          rows: [
            { id: "integral-slot", shape: fractionExpression.id, items: 1, limits: { expressions: ["3/2 + 1/2"] } },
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
      face: (question: Parameters<typeof fractionExpression.face>[0]) =>
        question.expression === EXPRESSION ? expressionFace(grouped) : fractionExpression.face(question),
    });
    const folder = mkdtempSync(join(tmpdir(), "workbook-v2-equation-notation-"));
    try {
      const renderer = await quickRenderer(folder);
      const book = planBook({ snapshot, book: allocation.allocation.book }, shapes);
      if (!book.ok) throw new Error(book.problems.join("\n"));
      const item = book.items.find((i) => i.rowId === "grouped-fraction");
      const integralSlot = book.items.find((i) => i.rowId === "integral-slot");
      const template = TEMPLATES.get(EXPRESSION_TEMPLATE);
      if (!item || !integralSlot || !template) throw new Error("Fixture is missing an equation slot");
      // The integral generator is still being built. Use an invented integral with a known answer in the second slot.
      const integralItem: BookItem = { ...integralSlot,
        shape: "integral.definite", shapeVersion: 1, question: { lower: 0, upper: 2, integrand: "x" },
        face: expressionFace(integral), answer: { parts: [{ name: "answer", kind: "fraction", value: "2" }] },
        steps: [{ text: "2", marks: [] }],
      };
      const items = book.items.map((one) => one === integralSlot ? integralItem : one);
      const pages = book.pages.map((page) => ({
        ...page, regions: [
          ...page.regions.filter((region) => region.item !== integralItem.id),
          ...(page === book.pages[0] ? itemRegions(
            template.sides[page.side].places[integralItem.number - 1], integralItem, (name) => `${page.id}/${name}`,
          ) : []),
        ].map((region) => region.role === "question" && (region.item === item.id || region.item === integralItem.id)
          ? { ...region, rect: room(region.rect), ink: region.ink.map((ink) => ink.kind === "math" ? { ...ink, rect: room(ink.rect) } : ink) }
          : region),
      }));
      const printed = await renderer.render(pages);
      expect(checkDrawing(pages, items, printed)).toEqual([]);
      const regions = regionsByItem(pages);
      const own = regions.get(item.id) ?? [];
      expect(own.find((region) => region.role === "question")?.ink[0]).toMatchObject({ kind: "math", notation: grouped });
      const rows = questionRows(own, item.face);
      expect(rows).toEqual(["(2⁄5 + 1⁄10) × 3=□"]);
      expect(fractionExpression.solveAgain(rows)).toEqual({ question: { expression: EXPRESSION }, answer: item.answer });
      expect(questionRows(regions.get(integralItem.id) ?? [], integralItem.face)).toEqual(["∫[0,2] x dx=□"]);
      const { payload } = writeBook({
        status: "built",
        record: { ...renderer.identity, engine: ENGINE_VERSION, bookId: book.bookId, snapshot: book.snapshot, inputHash: book.inputHash },
        pdf: printed.pdf, pages: pages.map((model, index) => ({ model, image: printed.images[index] })),
        positions: printed.positions, items, notices: book.notices,
      }, allocation);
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
