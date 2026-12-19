import { describe, expect, it, vi } from "vitest";
import { runScanCrops, scanPartPath } from "@/lib/scan-crops";
import { memoryScanCropStore } from "@/lib/scan-crops-memory";
import { buildBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { checkPage } from "@/lib/workbook-v2/checks/page-rules";
import { PRINT_RULES, WORKED_LINEAR_EQUATIONS, WORKED_POLYNOMIALS } from "@/lib/workbook-v2/contract";
import { WORKSHEET_EQUALS_RIGHT_BEARING } from "@/lib/workbook-v2/layout/worksheet-math-ink";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { skipTypstTests, testAssets } from "@/lib/workbook-v2/testing/typst";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { writeBook } from "./contract-writer";
import { allocationOf } from "./input";
import { PARENT, request } from "./publish.fixtures";
import { markedFront, views } from "./scan-geometry.fixtures";

vi.mock("server-only", () => ({}));

const equations = [
  "(13/14)(x + 15) = (12/13)(x - 13) + 14",
  "(3/4)(x + 5) = (2/3)(x - 3) + 4",
  "(x + 2)/3 = 1/2",
  "0.25(x + 2) = 0.5x",
];

const workedRows = [
  { template: WORKED_LINEAR_EQUATIONS, instruction: "Solve for x. Show your work.",
    rows: [{ id: "solve-grouped", shape: "eq.linear-exact", items: 4, limits: { equations } }] },
  { template: WORKED_POLYNOMIALS, instruction: "Expand and collect like terms.",
    rows: [{ id: "expand-product", shape: "poly.expand-product", items: 4, limits: {
      products: ["(9a+8b)(7c-6d)", "(4a-7b)(6c+5d)", "(3x+4)(5x-2)", "(2x^2+3x-4)(5x+6)"],
    } }] },
];

describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("worked equation sheets", () => {
  it.each(workedRows)("$template excludes working ink from the published answer crops", async front => {
    const snapshot = {
      ...CONFORMANCE_SNAPSHOT,
      sheets: CONFORMANCE_SNAPSHOT.sheets.map(sheet => sheet.id !== "times-facts" ? sheet : {
        ...sheet,
        front,
      }),
    };
    const fixture = request({ snapshot, sheets: request().sheets.slice(0, 2) });
    const planned = allocationOf(fixture, {
      workbookId: "77777777-7777-4777-8777-777777777777", parentId: PARENT, allocatedAt: "2026-12-13T12:00:00Z",
      qrTokens: Array.from({ length: 4 }, (_, i) => `equation${String(i).padStart(16, "0")}`),
    });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const allocation = { ...planned.candidate, parentId: PARENT, workbookNumber: 1 };
    const renderer = await openRenderer(testAssets());
    const built = await buildBook({ snapshot, book: allocation.allocation.book }, renderer, wholeBook(allocation.allocation.pagesPerDay));
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    const { model, image } = built.pages[0];
    expect(checkPage(model, built.items, true)).toEqual([]);
    const rects = model.regions.filter(region => region.role === "answer");
    expect(rects).toHaveLength(4);
    expect(new Set(rects.map(({ rect }) => rect.x)).size).toBe(1);
    const { texts } = await renderer.report([model]);
    const equals = texts.filter(text => text.text === "=");
    expect(equals).toHaveLength(front.template === WORKED_POLYNOMIALS ? 0 : rects.length);
    for (const [i, box] of rects.entries()) {
      const reach = model.regions.find(region => region.item === box.item && region.role === "reach");
      const work = model.regions.find(region => region.item === box.item && region.role === "work");
      if (!reach || !work) throw new Error("Expected one answer reach and one writing area");
      expect(work.rect.y).toBeGreaterThan(reach.rect.y + reach.rect.h);
      expect(work.rect.h).toBeGreaterThanOrEqual(3 * PRINT_RULES.workLine);
      if (front.template === WORKED_LINEAR_EQUATIONS) {
        expect(box.rect.x - PRINT_RULES.answer.outline / 2 - (equals[i].end.x - WORKSHEET_EQUALS_RIGHT_BEARING)).toBeCloseTo(4, 2);
      }
    }

    const { payload } = writeBook(built, allocation);
    const page = payload.pages[0];
    const photo = await markedFront(built, views[2], true);
    const now = Date.parse("2026-12-13T12:00:00Z");
    const memory = memoryScanCropStore({ now: () => now });
    const ref = { parent: PARENT, photo: "worked-equation-photo" };
    const lease = "worked-equation-lease";
    memory.printed.set(page.image.path, image);
    memory.photos.set(ref.photo, {
      parent: PARENT, state: "saved", createdAt: now, expiresAt: now + 100_000, bytes: photo.bytes, storedBytes: photo.bytes.length,
      frame: {
        book: { printedRevision: payload.workbook.printedRevision }, printedRevision: payload.workbook.printedRevision,
        page: { printContract: page.printContract, qrToken: page.qrToken, imagePath: page.image.path, others: [],
          questions: payload.questions.filter(question => question.pageNumber === page.number) },
      },
    });
    const result = await runScanCrops(memory.store, ref, lease);
    const saved = memory.calibrations.get(ref.photo)?.result;
    if (result.status !== "ready" || !saved) throw new Error(JSON.stringify(result));
    await photo.verify(saved, n => memory.objects.get(scanPartPath(ref.parent, ref.photo, lease, `crop-${n}`)));
  }, 30_000);
});
