import { describe, expect, it, vi } from "vitest";
import { runScanCrops, scanPartPath } from "@/lib/scan-crops";
import { memoryScanCropStore } from "@/lib/scan-crops-memory";
import type { Raster } from "@/lib/scan-calibration";
import { greyRaster } from "@/lib/scan-synthetic";
import { buildBook, planBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { levelFivePageProblems } from "@/lib/workbook-v2/checks/level-five-pages";
import { checkPage } from "@/lib/workbook-v2/checks/page-rules";
import type { PageModel, Region } from "@/lib/workbook-v2/contract";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { inventedNewRulesLevelFive } from "@/lib/workbook-v2/testing/invented-level-five";
import { skipTypstTests, testAssets } from "@/lib/workbook-v2/testing/typst";
import { writeBook } from "./contract-writer";
import { allocationOf } from "./input";
import { PARENT, request } from "./publish.fixtures";
import { markedFront, views } from "./scan-geometry.fixtures";

vi.mock("server-only", () => ({}));

// .design/decisions.md, "Workbook question starts": on a page of a book on the source content rules every question starts
// beside its number, and the boxes stand in one column just after the widest question. The scan regions follow the print.
// Each page type: its sheets, the place of the page in the book, its template and its columns.
const BOOKS = [
  ["ordinary fractions", ["invented-8-2", "invented-8-3"], 0, "example-book-compact-fractions", 1],
  ["facts", ["invented-1-2", "invented-1-3"], 0, "example-book-facts-2x8", 2],
  ["common multiples", ["invented-5-2", "invented-5-3"], 0, "example-book-lcm-1x8", 1],
  ["mixed division", ["invented-1-3", "invented-1-4"], 2, "book-mixed-division-6-4", 2],
  ["the rewrite review", ["invented-5-2", "invented-5-3"], 2, "fraction-rewrite-review-2-plus-4", 1],
] as const;

const products = (id: string, items: number, min: number, max: number) => ({ id, shape: "mul.line", items, limits: { a: { min, max }, b: { min: 2, max: 9 },
  product: { min: 24, max: 8991 }, onesRowCarries: { min: 0, max: 2 }, endsInZeroA: "allowed", endsInZeroB: "allowed", zeroInsideProduct: "allowed" } });
const brackets = (items: number) => ({ id: "brackets", shape: "div.mental-bracket", items, limits: { dividend: { min: 12, max: 999 }, divisor: { min: 2, max: 9 }, remainder: "any" } });
const pairs = (items: number) => ({ id: "pairs", shape: "frac.rewrite", items, limits: { bottom: { min: 2, max: 20 }, target: { min: 2, max: 24 }, mode: "pair", practice: "expand-simplest" } });
/**
 * The two page types that the invented level does not have, each on the front of the second sheet, with no Solution.
 */
const MIXED_SHEETS: Record<string, { front?: object; back?: object }> = {
  "invented-1-3": { front: { template: "division-review-2x3", rows: [brackets(6)] }, back: { template: "book-facts-2x8", rows: [products("lines", 16, 12, 999)] } },
  "invented-1-4": { front: { template: "book-mixed-division-6-4", rows: [products("short", 3, 12, 99), products("long", 3, 100, 999), brackets(4)] } },
  "invented-5-2": { back: { template: "book-rewrite-pairs-1x8", instruction: "Write both fractions over one bottom number.", rows: [pairs(8)] } },
  "invented-5-3": { front: { template: "fraction-rewrite-review-2-plus-4", instruction: "Find the LCMs. Use them to rewrite the matching pairs below.", rows: [
    { id: "multiples", shape: "lcm.pair", items: 2, limits: { numbers: { min: 2, max: 20 }, form: "any", multiple: { min: 2, max: 24 }, pairs: [[3, 7], [8, 12]] } }, pairs(6)] } },
};

/** The fronts of the first three page types, each with the Solution stored in its sheet. */
const SOLVED_FRONTS: Record<string, object> = {
  "invented-8-2": { template: "example-book-fractions-1x8", authoredExample: { equation: "1 1/2 + 2 1/3 = 1 3/6 + 2 2/6 = 3 5/6", explanation: "Rewrite both fractions. Then add." } },
  "invented-1-2": { template: "example-book-facts-2x8", authoredExample: { equation: "12 × 4 + 3 = 51", explanation: "Multiply first. Then add the ones." } },
  "invented-5-2": { template: "example-book-lcm-1x8", authoredExample: { equation: "LCM(4, 6) = 12", explanation: "List the multiples of both numbers." } },
};

function plannedBook(sheetIds: readonly string[], at: number) {
  const snapshot = inventedNewRulesLevelFive();
  if (!at) Object.assign(snapshot.sheets.find(({ id }) => id === sheetIds[0])!.front, SOLVED_FRONTS[sheetIds[0]]);
  else for (const sheet of snapshot.sheets.filter(({ id }) => sheetIds.includes(id))) {
    for (const side of ["front", "back"] as const) if (MIXED_SHEETS[sheet.id][side]) Object.assign(sheet[side], { rowOrder: "authored", rowFit: "balanced", ...MIXED_SHEETS[sheet.id][side] });
  }
  const sheets = sheetIds.map((sheetId, i) => ({ sheetId, attempt: 1, day: 1, startsDay: i === 0, reason: "new" as const }));
  const planned = allocationOf(request({ snapshot, region: undefined, pagesPerDay: 4, sheets }), {
    workbookId: "77777777-7777-4777-8777-777777777777", parentId: PARENT, allocatedAt: "2026-12-16T12:00:00Z",
    qrTokens: Array.from({ length: 4 }, (_, i) => `starts${String(i).padStart(18, "0")}`),
  });
  if (!planned.ok) throw new Error(planned.problems.join("\n"));
  return { snapshot, allocation: { ...planned.candidate, parentId: PARENT, workbookNumber: 1 } };
}

const end = ({ rect }: Pick<Region, "rect">) => rect.x + rect.w;
/** Each question of a page that ends with an equals sign before its box: its number, what it prints and the box. */
const rowsOf = (page: PageModel) => page.regions.filter(region => region.role === "question" && endsWithEquals(region)).map(question => {
  const own = (role: Region["role"]) => page.regions.find(region => region.role === role && region.item === question.item)!;
  return { label: own("label"), question, answer: own("answer"), start: Math.min(...question.ink.map(({ rect }) => rect.x)), end: Math.max(...question.ink.map(end)) };
});
const endsWithEquals = ({ ink }: Region) => ink.map(mark => mark.kind === "text" ? mark.text : "").at(-1) === "=";
type Row = ReturnType<typeof rowsOf>[number];
const columnsOf = (rows: readonly Row[]) => [...new Set(rows.map(({ label }) => label.rect.x))].map(x => rows.filter(({ label }) => label.rect.x === x));

describe("where the questions of a page start", () => {
  it.each(BOOKS)("starts %s beside their numbers, with the boxes just after the widest question", (_name, sheetIds, at, template, columns) => {
    const { snapshot, allocation } = plannedBook(sheetIds, at);
    const plan = planBook({ snapshot, book: allocation.allocation.book });
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    const page = plan.pages[at];
    expect(page).toMatchObject({ template, sourceLayout: true, leftAnchored: true });
    expect(checkPage(page, plan.items)).toEqual([]);
    const groups = columnsOf(rowsOf(page));
    expect(groups).toHaveLength(columns);
    for (const rows of groups) {
      const gaps = rows.map(row => row.start - end({ rect: row.label.ink[0].rect }));
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01);
      expect(new Set(rows.map(({ answer }) => Math.round(answer.rect.x * 100))).size).toBe(1);
      const before = rows.map(row => row.answer.rect.x - row.end);
      expect(Math.min(...before)).toBeGreaterThan(0);
      expect(Math.min(...before)).toBeLessThan(5);
      expect(Math.max(...before)).toBeGreaterThan(8);
    }

    // The layout before this rule: each question ends at its box, so a short one starts further right.
    const pushed = structuredClone(page);
    for (const row of rowsOf(pushed)) {
      const dx = row.answer.rect.x - row.end - 3.18;
      for (const mark of row.question.ink) mark.rect.x += dx;
    }
    const starts = (pages: PageModel[]) => levelFivePageProblems(pages).filter(problem => problem.includes("reference gap after its question number"));
    expect(starts([{ ...page, page: 3 }])).toEqual([]);
    expect(starts([{ ...pushed, page: 3 }])).toEqual(["Page 3: each expression must match the reference gap after its question number."]);
    expect(checkPage(pushed, plan.items)).not.toEqual([]);
  });
});

/** The outline that the page prints around a point: the first dark line on each side, in image pixels. */
function outlineAround({ data, width }: Raster, x: number, y: number) {
  const walk = (dx: number, dy: number) => {
    let [px, py] = [Math.round(x), Math.round(y)];
    while (data[py * width + px] > 200) { px += dx; py += dy; }
    return dx ? px : py;
  };
  return { left: walk(-1, 0), right: walk(1, 0), top: walk(0, -1), bottom: walk(0, 1) };
}

describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("the scan regions of those pages", () => {
  it.each(BOOKS)("lie on the drawn boxes of %s, and a photo crops each answer to its own question", async (_name, sheetIds, at, template) => {
    const { snapshot, allocation } = plannedBook(sheetIds, at);
    const built = await buildBook({ snapshot, book: allocation.allocation.book }, await openRenderer(testAssets()), wholeBook(4));
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    const { model, image } = built.pages[at];
    expect(model.template).toBe(template);
    const { payload } = writeBook(built, allocation);
    const page = payload.pages[at];
    const printed = await greyRaster(image);
    const stored = payload.questions.filter(question => question.pageNumber === page.number);
    expect(stored).toHaveLength(model.regions.filter(region => region.role === "question").length);
    for (const question of stored) {
      for (const region of question.regions) {
        const box = region.box!;
        const drawn = outlineAround(printed, box.x + box.width / 2, box.y + box.height / 2);
        for (const [edge, wanted] of [[drawn.left, box.x], [drawn.right, box.x + box.width], [drawn.top, box.y], [drawn.bottom, box.y + box.height]]) {
          expect(Math.abs(edge - wanted), `question ${question.number}`).toBeLessThanOrEqual(2);
        }
        // The question's own area holds what it prints and its boxes.
        expect(question.box.x).toBeLessThanOrEqual(box.x);
        expect(question.box.x + question.box.width).toBeGreaterThanOrEqual(box.x + box.width - 0.01);
      }
    }

    for (const view of views) {
      const photo = await markedFront(built, view, false, at);
      const now = Date.parse("2026-12-16T12:00:00Z"), ref = { parent: PARENT, photo: "question-starts-photo" }, lease = "question-starts-lease";
      const memory = memoryScanCropStore({ now: () => now });
      memory.printed.set(page.image.path, image);
      memory.photos.set(ref.photo, {
        parent: PARENT, state: "saved", createdAt: now, expiresAt: now + 100_000, bytes: photo.bytes, storedBytes: photo.bytes.length,
        frame: { book: { printedRevision: payload.workbook.printedRevision }, printedRevision: payload.workbook.printedRevision,
          page: { printContract: page.printContract, qrToken: page.qrToken, imagePath: page.image.path, others: [], questions: stored } },
      });
      const result = await runScanCrops(memory.store, ref, lease);
      const saved = memory.calibrations.get(ref.photo)?.result;
      if (result.status !== "ready" || !saved) throw new Error(`${view.name}: ${JSON.stringify(result)}`);
      await photo.verify(saved, n => memory.objects.get(scanPartPath(ref.parent, ref.photo, lease, `crop-${n}`)));
    }
  }, 120_000);
});
