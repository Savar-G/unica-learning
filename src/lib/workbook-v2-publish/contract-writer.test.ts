import { markedFront, views } from "./scan-geometry.fixtures";
import { copiedPackage } from "./package-copy";
import { discriminantAnswer } from "../workbook-v2/discriminant";
import fc from "fast-check";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createSession } from "@/lib/maya";
import { teachingPackage } from "@/lib/maya-teaching";
import { workbookAnswerPages } from "@/lib/parent-workbook-answers";
import { checkQuestionPackage } from "@/lib/question-package";
import { storedContent, storedQuestion, type Workbook } from "@/lib/workbook-content";
import { CALIBRATION_VERSION, calibratePhoto, cropMargin, photoPoint, sheetChecker, straightenedPage, type Calibration } from "@/lib/scan-calibration";
import { runScanCrops, scanPartPath, type ScanCalibrationResult } from "@/lib/scan-crops";
import { memoryScanCropStore } from "@/lib/scan-crops-memory";
import { normalizeScanPhoto } from "@/lib/scan-photo-image";
import { blankPage, drawGridLabel, drawGridStroke, fillBox, greyRaster, pagePng } from "@/lib/scan-synthetic";
import { printContractProblem, printContractForPhoto, printedRevision, regionsProblem, storedPrintContract, storedScanPrintContract, type PagePrintContract } from "@/lib/workbook-print-contract";
import { pageUrl } from "@/lib/workbook-render";
import { buildBook, wholeBook, type BuiltBook } from "@/lib/workbook-v2/build/build-book";
import { PAPER, PRINT_RULES, SCAN_LAYOUT_VERSION, SCAN_LAYOUTS, type Rect } from "@/lib/workbook-v2/contract";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import { wordExpression } from "@/lib/workbook-v2/shapes/word-expression";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { skipTypstTests, testAssets } from "@/lib/workbook-v2/testing/typst";
import { DRAWING_REGION, LINE_GRAPH_TEMPLATE } from "@/lib/workbook-v2/line-graph";
import { waitsForTeam } from "@/lib/scan-observation";
import { IMAGE, SCALE, answerValueOf, boxOf, payloadProblem, pngSize, writeBook } from "./contract-writer";
import { CONFORMANCE_SNAPSHOT } from "./conformance-book.fixtures";
import { allocationOf } from "./input";
import { promptOf } from "./package-copy";
import { markPublishedPage } from "./scan.fixtures";
import { drawnPages, memory, PARENT, request, scanConformanceRequest } from "./publish.fixtures";
import type { Allocation } from "./types";

// The contract writer (C1): a built v2 book becomes rows that today's readers accept.

vi.mock("server-only", () => ({}));

const WORKBOOK = "77777777-7777-4777-8777-777777777777";
const tokens = Array.from({ length: 8 }, (_, i) => `contract${String(i).padStart(16, "0")}`);

let built: BuiltBook;
let allocation: Allocation;
beforeAll(async () => {
  // The Level 3 scope under D-347 keeps the existing mixed-form scan contracts.
  const planned = allocationOf(request({ snapshot: CONFORMANCE_SNAPSHOT }), { workbookId: WORKBOOK, qrTokens: tokens,
    allocatedAt: "2026-11-27T02:35:00.000Z", parentId: PARENT });
  if (!planned.ok) throw new Error(planned.problems.join("\n"));
  allocation = { ...planned.candidate, parentId: PARENT, workbookNumber: 3 };
  const result = await buildBook({ snapshot: CONFORMANCE_SNAPSHOT, book: allocation.allocation.book }, fakeRenderer(),
    wholeBook(allocation.allocation.pagesPerDay));
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  built = result;
});

describe("the contract writer", () => {
  it("copies a prose comparison with a unitless symbolic answer", () => {
    const question = wordExpression.generate({ changes: [[8, -2]] }, "copy");
    const item = { ...built.items[0], ...question, shape: wordExpression.id, face: wordExpression.face(question.question) };
    const pkg = copiedPackage(item, { source: "workbook", workbookId: WORKBOOK, page: 1, question: 1 }, 8);
    expect(pkg.text).toMatch(/holds 8 more cards.+holds 2 fewer cards.+expression in x\. □$/);
    expect(pkg.item?.regions).toEqual([{ id: "answer", kind: "box", label: null, answer: { type: "text", value: "x+6" } }]);
    expect(checkQuestionPackage(pkg).status).toBe("not-checked");
  });

  it("copies a discriminant as a valid tick-and-number package", () => {
    const item = { ...built.items[0], answer: discriminantAnswer(1, 3, 0)! };
    const pkg = copiedPackage(item, { source: "workbook", workbookId: WORKBOOK, page: 1, question: 1 }, 10);
    expect(pkg.item?.format).toBe("tick-and-number");
    expect(checkQuestionPackage(pkg).status).toBe("not-checked");
  });
  it("writes a print contract for each page that the scan code reads, with the corners of the scan content box in image pixels", () => {
    const { payload } = writeBook(built, allocation);
    expect(payload.pages.map((p) => [p.number, p.dayLabel, p.printContract.day, p.printContract.pageOfDay])).toEqual([
      [1, "Day 1", 1, 1], [2, "Day 1", 1, 2], [3, "Day 1", 1, 3], [4, "Day 1", 1, 4], [5, "Day 2", 2, 1], [6, "Day 2", 2, 2], [7, "Day 2", 2, 3], [8, "Day 2", 2, 4],
    ]);
    for (const p of payload.pages) expect(printContractProblem(p.printContract, { workbookId: WORKBOOK, page: p.number, image: p.image })).toBeNull();
    const { points } = payload.pages[0].printContract.marks;
    // Layout 3 prints no marks: the points are the corners of its content box, which holds the content and the QR code.
    const { content } = SCAN_LAYOUTS[SCAN_LAYOUT_VERSION].front;
    const milli = (n: number) => Math.round(n * SCALE * 1000) / 1000;
    expect(SCAN_LAYOUT_VERSION).toBe(3);
    expect(points.tl).toEqual({ x: milli(content.x), y: milli(content.y) });
    expect(points.br).toEqual({ x: milli(content.x + content.w), y: milli(content.y + content.h) });
    expect(payload.pages[0].image).toEqual({ path: `${PARENT}/${WORKBOOK}/${payload.pages[0].printContract.fingerprints.image}.png`, width: 1275, height: 1650 });
    expect(payload.pages.map((p) => p.qrToken)).toEqual(tokens);
  });

  it("gives each question a box inside the image, its answer areas as regions, and a copied package that Maya and parent answer keys read", () => {
    const { payload } = writeBook(built, allocation);
    expect(payload.questions).toHaveLength(built.items.length);
    let checkedCount = 0;
    let teachableCount = 0;
    for (const q of payload.questions) {
      const page = payload.pages[q.pageNumber - 1];
      expect(q.box.x + q.box.width).toBeLessThanOrEqual(IMAGE.width);
      expect(q.box.y + q.box.height).toBeLessThanOrEqual(IMAGE.height);
      expect(regionsProblem(q.regions, page.image)).toBeNull();
      const check = checkQuestionPackage(q.package);
      expect(["checked", "not-checked"]).toContain(check.status);
      if (check.status === "checked") checkedCount++;
      if (createSession({ callId: `test-${q.pageNumber}-${q.number}`, package: teachingPackage(q.package) }).package) teachableCount++;
      expect(storedContent({ number: q.number, box: q.box, schemaVersion: payload.schemaVersion, package: q.package }, { source: "workbook", workbookId: WORKBOOK, page: q.pageNumber, question: q.number }).status).toBe("found");
    }
    // Nearly every single-answer arithmetic and story question carries a checked operation that Maya can teach. Maya does
    // not teach a signed number yet: its package keeps the answer for the parent answer key.
    const algebra = built.items.filter(i => i.answer.parts.some(p => ["signed-number", "simplified-expression", "solution-pair", "radical", "simplest-radical", "complex-number", "linear-inequality", "quadratic-solutions"].includes(p.kind))).length;
    expect(algebra).toBeGreaterThan(0);
    expect(checkedCount).toBeGreaterThanOrEqual(payload.questions.length - algebra - 5);
    expect(teachableCount).toBeGreaterThanOrEqual(payload.questions.length - algebra - 6);
    const story = payload.questions.find((q) => q.package.id.startsWith("v2:story-problems/"))!;
    expect(story.package.item?.regions[0]?.kind).toBe("box");
    const bracket = payload.questions.find((q) => q.package.id.startsWith("v2:division-brackets/1/back/"))!;
    expect(bracket.regions.map((r) => r.id)).toEqual(["answer"]);
    expect(bracket.package.item?.format).toBe("write-number");

    // Parent answer keys preserve quantity units on every word problem (both checked operations and fallback stories).
    const book: Pick<Workbook, "id" | "pages"> = {
      id: WORKBOOK,
      pages: payload.pages.map((p) => ({
        number: p.number, dayLabel: p.dayLabel, type: p.type, image: p.image, qrToken: p.qrToken, printContract: p.printContract,
        questions: payload.questions.filter((q) => q.pageNumber === p.number).map((q) => storedQuestion(
          { number: q.number, box: q.box, regions: q.regions, schemaVersion: payload.schemaVersion, package: q.package },
          { source: "workbook", workbookId: WORKBOOK, page: p.number, question: q.number },
        )),
      })),
    };
    const answerPages = workbookAnswerPages(book);
    expect(answerPages).not.toBeNull();
    for (const a of payload.itemAnswers.filter((x) => x.answerKind === "quantity")) {
      const pageKey = answerPages!.find((p) => p.number === a.pageNumber);
      const qKey = pageKey?.questions.find((q) => q.number === a.questionNumber);
      expect(qKey?.answers).toEqual([{ part: 1, value: `${a.answerValue} ${a.unit}`, alternatives: [] }]);
    }
  });

  it("writes one answer row for each printed question, with its exact answer, unit and worked steps", () => {
    const { payload } = writeBook(built, allocation);
    expect(payload.itemAnswers).toHaveLength(built.items.length);
    for (const [i, a] of payload.itemAnswers.entries()) {
      const item = built.items[i];
      expect(a).toMatchObject({ itemId: item.id, questionNumber: item.number, sheetId: item.sheetId, rowId: item.rowId, shape: item.shape, shapeVersion: item.shapeVersion, parts: item.answer.parts, workedSteps: item.steps, prompt: promptOf(item.face) });
      expect(a.itemHash).toMatch(/^[0-9a-f]{64}$/);
    }
    const story = payload.itemAnswers.find((a) => a.shape === "story")!;
    expect(story).toMatchObject({ answerKind: "quantity", unit: expect.any(String), questionId: expect.any(String), phrasingId: expect.any(String), scenarioId: expect.any(String) });
    expect(story.answerValue).toMatch(/^\d+$/);
    expect(new Set(payload.itemAnswers.map((a) => a.itemHash)).size).toBe(payload.itemAnswers.length);
  });

  it.each([
    [[{ name: "answer", kind: "whole-number" as const, value: "32" }], "32"],
    [[{ name: "answer", kind: "quantity" as const, value: "24", unit: "muffins" }], "24"],
    [[{ name: "quotient", kind: "whole-number" as const, value: "9" }, { name: "remainder", kind: "whole-number" as const, value: "1" }], "9 R1"],
    [["thousands", "hundreds", "tens", "ones"].map((name, i) => ({ name, kind: "digit" as const, value: String([4, 3, 0, 7][i]) })), "4, 3, 0, 7"],
  ])("writes the answer %j as %s, with no unit", (parts, text) => {
    expect(answerValueOf(parts)).toBe(text);
  });

  it("writes the sheets, a time log for each day, and the book's printed revision", () => {
    const { payload, files } = writeBook(built, allocation);
    expect(payload.sheets.map((s) => [s.sheetId, s.day, s.frontPageNumber, s.backPageNumber, s.startsDay])).toEqual([
      ["times-facts", 1, 1, 2, true], ["division-brackets", 1, 3, 4, false], ["equal-groups", 2, 5, 6, true], ["story-problems", 2, 7, 8, false],
    ]);
    expect(payload.timeLogs).toEqual([{ day: 1, firstSheetId: "times-facts", pageNumber: 1 }, { day: 2, firstSheetId: "equal-groups", pageNumber: 5 }]);
    expect(payload.workbook.printManifest.days).toEqual([{ day: 1, pages: [1, 2, 3, 4] }, { day: 2, pages: [5, 6, 7, 8] }]);
    // A book shorter than 7 days plans the next book on its last day (UNI-327).
    expect(payload.workbook.printManifest.snapshotDay).toBe(2);
    const revision = printedRevision({ ...payload.workbook, id: WORKBOOK, pages: payload.pages.map((p) => ({ ...p, questions: payload.questions.filter((q) => q.pageNumber === p.number) })) });
    expect(payload.workbook.printedRevision).toBe(revision);
    expect(payloadProblem(payload, PARENT)).toBeNull();
    expect(files.map((f) => f.contentType)).toEqual(["application/pdf", ...Array(8).fill("image/png")]);
    expect(payload.workbook).toMatchObject({ number: 3, levels: [3], levelName: "3", pagesPerDay: 4, engineVersion: built.record.engine, inputHash: allocation.inputHash });
    expect(allocation.allocation).not.toHaveProperty("levelName");
    expect(new Set(payload.questions.map((q) => q.package.level))).toEqual(new Set([3]));
    expect(payloadProblem({ ...payload, workbook: { ...payload.workbook, levels: [4], levelName: "4" } }, PARENT)).toBe("a question package is not of the book's level");
  });

  it("allocates and writes a Calc 1 book: no level number, the name kept, and its ladder place in each question package", async () => {
    const calc = request();
    const snapshot = calc.snapshot as { level: { name: string }; topics: { code: string }[] };
    snapshot.level.name = "Calc 1";
    for (const topic of snapshot.topics) topic.code = `Calc 1-${topic.code.split("-")[1]}`;
    const planned = allocationOf(calc, { workbookId: WORKBOOK, qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: PARENT });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    expect(planned.candidate.allocation).toMatchObject({ levels: [], levelName: "Calc 1", maxItems: 2000 });
    const calcAllocation = { ...planned.candidate, parentId: PARENT, workbookNumber: 3 };
    const result = await buildBook({ snapshot: calc.snapshot, book: calcAllocation.allocation.book }, fakeRenderer(), wholeBook(calcAllocation.allocation.pagesPerDay));
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    const { payload } = writeBook(result, calcAllocation);
    expect(payload.workbook).toMatchObject({ levels: [], levelName: "Calc 1" });
    expect(new Set(payload.questions.map((q) => q.package.level))).toEqual(new Set([13]));
    expect(payloadProblem(payload, PARENT)).toBeNull();
    for (const workbook of [{ levels: [13] }, { levels: [3] }, { levelName: "Calc 3" }]) {
      expect(payloadProblem({ ...payload, workbook: { ...payload.workbook, ...workbook } }, PARENT), JSON.stringify(workbook)).toBe("a v2 book needs one level");
    }
    // Calc 2 is a level, but these question packages carry the place of Calc 1.
    expect(payloadProblem({ ...payload, workbook: { ...payload.workbook, levelName: "Calc 2" } }, PARENT)).toBe("a question package is not of the book's level");
    snapshot.level.name = "Calc 3";
    for (const topic of snapshot.topics) topic.code = `Calc 3-${topic.code.split("-")[1]}`;
    expect(allocationOf(calc, { workbookId: WORKBOOK, qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: PARENT }))
      .toEqual({ ok: false, problems: ["the level of the snapshot is not a level from 1 to 30, Calc 1 or Calc 2"] });
  });

  // recover_scan_time_log (supabase/migrations/20261208004215) saves a read time only from a contract of this shape: a
  // front page of layout 2 or 3 with one time-log capture whose fields are start and finish.
  it("writes the time field of a first page of a day in the shape that the database saves its times from", () => {
    const { payload } = writeBook(built, allocation);
    const firsts = payload.pages.filter((p) => p.printContract.pageOfDay === 1);
    expect(firsts.length).toBeGreaterThan(0);
    for (const { printContract } of firsts) {
      expect(printContract.layout).toEqual({ version: SCAN_LAYOUT_VERSION, side: "front" });
      expect(printContract.captures?.map((c) => [c.kind, c.fields.map((f) => f.name)])).toEqual([["time-log", ["start", "finish"]]]);
    }
  });

  it("sends only calibrated Start and Finish crops after the page already has marks", async () => {
    const { payload } = writeBook(built, allocation);
    const contract = payload.pages[0].printContract, [capture] = contract.captures!;
    const [start, finish] = capture.fields.map(field => field.box);
    const raw = blankPage(IMAGE.width + 260, IMAGE.height + 120);
    const { width, height } = raw;
    const geometry: Calibration = {
      version: CALIBRATION_VERSION, revision: payload.workbook.printedRevision, photo: { width, height },
      marks: contract.marks.points, transform: [1, 0.12, 20, 0.02, 1, 30, 0, 0, 1], quarterTurns: 0, pageFit: 1,
    };
    const ink = (x: number, y: number, grey: number) => {
      const p = photoPoint(geometry, IMAGE, { x, y });
      fillBox(raw, p.x - 12, p.y - 12, 24, 24, grey);
    };
    const greys = [64, 144];
    [start, finish].forEach((box, i) => ink(box.x + box.width / 2, box.y + box.height / 2, greys[i]));
    ink(start.x + start.width / 2, start.y - 28, 0);
    const straight = straightenedPage(raw, geometry, contract);
    expect(straight.data.some(pixel => pixel < 16)).toBe(true);
    const image = await pagePng(straight);
    const calibration: ScanCalibrationResult = { calibration: geometry, parts: ["straight"], sheetCheck: 1 };
    const first = await markPublishedPage(payload, 1, image, calibration, { alreadyScored: true });
    expect(first.status).toBe("finished");
    expect(first.requests).toHaveLength(1);
    const [wire] = first.requests;
    expect(wire.metadata).toEqual([{ item: "c1", region: "c1-1", image: 1 }, { item: "c1", region: "c1-2", image: 2 }]);
    expect(wire.content).toEqual([
      { type: "text", text: JSON.stringify({ items: wire.metadata }) },
      ...[1, 2].map(() => ({ type: "image_url", image_url: { url: expect.stringMatching(/^data:image\/jpeg;base64,/) } })),
    ]);
    expect(JSON.parse(wire.serialized).messages[0].content).toContain("Image 1 is the Start box. Image 2 is the Finish box.");
    for (const [i, box] of [start, finish].entries()) {
      const part = wire.content[i + 1] as { image_url: { url: string } };
      const jpg = Buffer.from(part.image_url.url.split(",")[1], "base64");
      const { data, info } = await sharp(jpg).greyscale().raw().toBuffer({ resolveWithObject: true });
      expect(info).toMatchObject({
        width: Math.round((Math.floor(box.x + box.width) - Math.ceil(box.x)) * 2.5),
        height: Math.round((Math.floor(box.y + box.height) - Math.ceil(box.y)) * 2.5),
      });
      expect(data[Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)]).toBeCloseTo(greys[i], -1);
      expect(data.some(pixel => pixel < 16)).toBe(false);
    }
    expect(first.timeLog).toEqual({ state: "read", start: "9:05", finish: "9:23", minutes: 18 });
    expect(first.calls.filter(action => action === "admit" || action === "settle")).toEqual(["admit", "settle"]);
    expect(first.events).toEqual([]);
    expect(first.rows.every(r => r.observation.result === "right" && r.observation.resultVersion === 2)).toBe(true);

    const cutoff = structuredClone(calibration);
    cutoff.calibration!.photo.width = Math.floor(photoPoint(geometry, IMAGE, { x: finish.x + finish.width / 2, y: finish.y }).x);
    const wrongSize = await sharp(image).extract({ left: 0, top: 0, width: IMAGE.width - 1, height: IMAGE.height }).png().toBuffer();
    const wrongBoxes = structuredClone(payload);
    const [a, b] = wrongBoxes.pages[0].printContract.captures![0].fields;
    [a.box, b.box] = [b.box, a.box];
    for (const [book, bytes, calibrated] of [[payload, image, cutoff], [payload, wrongSize, calibration], [wrongBoxes, image, calibration]] as const) {
      const rejected = await markPublishedPage(book, 1, bytes, calibrated, { alreadyScored: true });
      expect(rejected.status).toBe("finished");
      expect(rejected.requests).toEqual([]);
      expect(rejected.calls).not.toContain("admit");
      expect(rejected.timeLog).toEqual({ state: "unclear", start: null, finish: null, minutes: null });
      expect(rejected.rows).toEqual(first.rows);
    }
  });

  it("refuses a page image of another size and a book with another count of pages than its tokens", () => {
    const narrow = (image: Uint8Array) => {
      const copy = image.slice();
      new DataView(copy.buffer).setUint32(16, 1000);
      return copy;
    };
    const small = { ...built, pages: built.pages.map((p, i) => (i === 2 ? { ...p, image: narrow(p.image) } : p)) };
    expect(() => writeBook(small, allocation)).toThrow(/page 3 is not a PNG of 1275 by 1650 pixels/);
    expect(() => writeBook(built, { ...allocation, allocation: { ...allocation.allocation, qrTokens: tokens.slice(0, 6) } })).toThrow(/QR token/);
  });

  it("refuses a book whose input file is outside its folder, by the store's check", () => {
    const { payload } = writeBook(built, allocation);
    expect(payloadProblem({ ...payload, workbook: { ...payload.workbook, inputPath: `${PARENT}/other/x.json` } }, PARENT)).toMatch(/folder/);
  });
});

describe("a question's box", () => {
  it("holds its slot in whole pixels inside the page image (property)", () => {
    const rect = fc.record({ x: fc.double({ min: 0, max: PAPER.w - 1, noNaN: true }), y: fc.double({ min: 0, max: PAPER.h - 1, noNaN: true }) })
      .chain(({ x, y }) => fc.record({ x: fc.constant(x), y: fc.constant(y), w: fc.double({ min: 0.5, max: PAPER.w - x, noNaN: true }), h: fc.double({ min: 0.5, max: PAPER.h - y, noNaN: true }) }));
    fc.assert(fc.property(rect, (r) => {
      const b = boxOf(r);
      const whole = [b.x, b.y, b.width, b.height].every(Number.isInteger);
      return whole && b.x >= 0 && b.y >= 0 && b.width >= 1 && b.height >= 1 && b.x + b.width <= IMAGE.width && b.y + b.height <= IMAGE.height
        && b.x <= r.x * SCALE && b.y <= r.y * SCALE && b.x + b.width >= Math.min(IMAGE.width, (r.x + r.w) * SCALE) - 1e-9;
    }), { seed: 141 });
  });

  it("reads the size of a PNG from its header, and nothing from other bytes", () => {
    expect(pngSize(built.pages[0].image)).toEqual({ width: 1275, height: 1650 });
    expect(pngSize(new Uint8Array(30))).toBeNull();
  });
});

describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("scanning lines on the frozen Typst grid", () => {
  const fixed = (n: number) => ({ min: n, max: n });
  const base = scanConformanceRequest().snapshot as typeof import("./conformance-book.fixtures").CONFORMANCE_SNAPSHOT;
  const input = request({ snapshot: {
    ...base, level: { id: "level-9", name: "9" },
    topics: base.topics.map(t => ({ ...t, code: t.code.replace(/^3-/, "9-") })),
    sheets: base.sheets.map(sheet => sheet.id !== "times-facts" ? sheet : {
      ...sheet,
      front: { instruction: "Draw the lines. Fill the boxes.", template: LINE_GRAPH_TEMPLATE, rows: [
        { id: "one-line", shape: "line.intercept", items: 1, limits: { slope: fixed(1), ordinate: fixed(1) } },
        { id: "two-lines", shape: "graph.line-grid", items: 1, limits: { x: fixed(0), y: fixed(0) } },
      ] },
    }),
  } });
  let published: ReturnType<typeof writeBook>["payload"];
  let printed: Uint8Array;
  beforeAll(async () => {
    const planned = allocationOf(input, { workbookId: WORKBOOK, qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: PARENT });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const approved = { ...planned.candidate, parentId: PARENT, workbookNumber: 3 };
    const result = await buildBook({ snapshot: input.snapshot, book: approved.allocation.book }, await openRenderer(testAssets()), wholeBook(approved.allocation.pagesPerDay));
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    ({ payload: published } = writeBook(result, approved));
    drawnPages.push(result.pages[0].model, result.pages[1].model);
    printed = result.pages[0].image;
  }, 30_000);

  const one = "1 -1,-2 1,0 3,2", wrong = "1 -1,-1 1,1 3,3";
  const rising = "1 -3,-3 0,0 3,3 2,2.85", falling = "2 -3,3 0,0 3,-3 2,-2.85";
  const pair = rising + "\n" + falling;
  async function run(actual: readonly string[], read: readonly string[], { crop = false, noisy = false, boxBlank = false, boxes = [] as (string | undefined)[] } = {}) {
    const png = await greyRaster(printed);
    const page = published.pages[0], questions = published.questions.filter(q => q.pageNumber === 1);
    const grids = questions.map(q => q.regions.find(r => r.id === DRAWING_REGION)!);
    for (const [i, grid] of grids.entries()) {
      const box = grid.box!, graph = grid.graph!;
      for (const row of actual[i].split("\n").filter(Boolean)) {
        const [label, ...coords] = row.split(" ");
        const [a, , b, at] = coords.map(point => { const [x, y] = point.split(",").map(Number); return { x, y }; });
        drawGridStroke(png, box, graph, a, b);
        if (at) drawGridLabel(png, box, graph, at, Number(label));
      }
      if (noisy) for (let k = 0; k < 6; k++) fillBox(png, box.x + 10 + k * 17, box.y + 10, 1, 1, 73);
    }
    const ref = { parent: PARENT, photo: "graph-photo" }, clock = Date.parse("2026-11-27T12:00:00Z"), revision = published.workbook.printedRevision;
    const memory = memoryScanCropStore({ now: () => clock });
    memory.printed.set(page.image.path, printed);
    const image = await pagePng(png);
    memory.photos.set(ref.photo, { parent: PARENT, state: "saved", createdAt: clock, expiresAt: clock + 100_000, bytes: image, storedBytes: image.length,
      frame: { book: { printedRevision: revision }, printedRevision: revision, page: { printContract: page.printContract, qrToken: page.qrToken, imagePath: page.image.path, others: [], questions } } });
    expect(await runScanCrops(memory.store, ref, "graph-lease")).toMatchObject({ status: "ready", notSupported: [] });
    const calibration = memory.calibrations.get(ref.photo)!.result!;
    expect(calibration.crops?.map(c => c.number)).toEqual([1, 2]);
    if (crop) calibration.calibration!.photo.height = Math.floor(grids[1].box!.y + grids[1].box!.height / 2);
    const straight = memory.objects.get(scanPartPath(ref.parent, ref.photo, "graph-lease", "straight"))!;
    return markPublishedPage(published, 1, straight, calibration, {
      drawings: new Map(read.map((line, i) => [`i${i + 1}`, line])),
      handwriting: new Map(published.itemAnswers.filter(a => a.pageNumber === 1).flatMap((a, i) => boxBlank ? [[`${a.itemId}/answer`, ""]] : boxes[i] === undefined ? [] : [[`${a.itemId}/answer`, boxes[i]!]])),
    });
  }

  it("marks both drawings, keeps the boxed readings, and sends no grid key to the reader", async () => {
    const marked = await run([one, pair], [one, pair], { noisy: true });
    expect(marked.status).toBe("finished");
    expect(marked.rows.map(row => row.observation.regions.map(r => [r.regionId, r.result]))).toEqual([
      [["answer", "right"], ["drawing", "right"]], [["answer", "right"], ["drawing", "right"]],
    ]);
    expect(marked.rows.map(row => row.observation.result)).toEqual(["right", "right"]);
    expect(marked.requests[0].metadata.filter(a => a.kind === "drawing").map(a => Object.keys(a))).toEqual([
      ["item", "region", "box", "reach", "kind", "grid"], ["item", "region", "box", "reach", "kind", "grid"],
    ]);
    expect(JSON.stringify(marked.requests[0].metadata)).not.toContain('"lines":');
  });

  it("marks a wrong line wrong, and leaves correct lines with swapped labels to the team", async () => {
    // Code sees that each label is ink, not which digit it is, so a swapped pair reads like a misread label.
    const swapped = rising.replace(/^1/, "2") + "\n" + falling.replace(/^2/, "1");
    const marked = await run([wrong, swapped], [wrong, swapped]);
    expect(marked.rows.map(row => row.observation.regions.map(r => r.result))).toEqual([["right", "wrong"], ["right", null]]);
    expect(marked.rows.map(row => [row.observation.result, row.observation.state])).toEqual([["wrong", "scored"], [null, "pending"]]);
    expect(waitsForTeam(marked.rows[1])).toBe(true);
  });

  it("preserves boxed marks when strokes are missing, duplicated, or cut off", async () => {
    for (const [actual, read, crop] of [
      [["", pair], [one, pair.replace("\n2", "\n1")], false],
      [[one, pair], [one, pair], true],
      [[one, pair.split("\n").map(row => row.split(" ").slice(0, 4).join(" ")).join("\n")], [one, pair], false],
    ] as const) {
      const marked = await run(actual, read, { crop });
      expect(marked.rows.map(row => row.observation.regions[0].result)).toEqual(["right", "right"]);
      expect(marked.rows[1].observation).toMatchObject({ result: null, state: "pending" });
      expect(waitsForTeam(marked.rows[1])).toBe(true);
      if (!actual[0]) expect(marked.rows[0].observation.result).toBeNull();
      if (crop) expect(marked.requests[0].metadata.filter(a => a.kind === "drawing").map(a => a.item)).toEqual(["i1"]);
    }
  }, 30_000);

  it("never lets a right box hide a missing line, or a right line hide a wrong box", async () => {
    const marked = await run(["", pair], ["", pair], { boxes: [undefined, "(1, 1)"] });
    expect(marked.rows.map(row => row.observation.regions.map(r => [r.regionId, r.result]))).toEqual([
      [["answer", "right"], ["drawing", "blank"]], [["answer", "wrong"], ["drawing", "right"]],
    ]);
    expect(marked.rows.map(row => [row.observation.result, row.observation.state])).toEqual([[null, "pending"], ["wrong", "scored"]]);
    expect(waitsForTeam(marked.rows[0])).toBe(true);
  });

  it("publishes each grid with its key, and refuses a drawing region the scanner could misread", () => {
    const questions = published.questions.filter(q => q.pageNumber === 1), image = published.pages[0].image;
    for (const q of questions) expect(regionsProblem(q.regions, image)).toBeNull();
    expect(questions.map(q => q.regions.map(r => r.id))).toEqual([["answer", "drawing"], ["answer", "drawing"]]);
    const [answer, drawing] = questions[1].regions;
    for (const bad of [{ ...drawing, graph: undefined }, { ...drawing, graph: { ...drawing.graph!, cells: 3 } }, { ...drawing, id: "grid" },
      { ...drawing, box: null }, { ...drawing, reach: drawing.box! }, { ...answer, graph: drawing.graph }]) {
      expect(regionsProblem(bad.id === "answer" ? [bad] : [answer, bad], image)).toMatch(/drawing region has no valid grid/);
    }
  });

  it("treats clear empty grids and boxes as an unfinished page", async () => {
    const marked = await run(["", ""], ["", ""], { boxBlank: true });
    expect(marked.status).toBe("unfinished");
    expect(marked.calls).not.toContain("apply");
  });
});

describe.skipIf(skipTypstTests(process.env.WORKBOOK_V2_REQUIRE_TYPST === "1"))("scanning a published Typst workbook", () => {
  const request = scanConformanceRequest();
  const tokens = Array.from({ length: request.sheets.length * 2 }, (_, i) => `contract${String(i).padStart(16, "0")}`);
  let real: BuiltBook;
  let renderer: Renderer;
  let payload: ReturnType<typeof writeBook>["payload"];
  beforeAll(async () => {
    const planned = allocationOf(request, { workbookId: WORKBOOK, qrTokens: tokens, allocatedAt: "2026-11-27T02:35:00.000Z", parentId: PARENT });
    if (!planned.ok) throw new Error(planned.problems.join("\n"));
    const { store } = memory();
    const full = await store.allocate(planned.candidate);
    if (full.status === "refused") throw new Error(full.reason);
    renderer = await openRenderer(testAssets());
    const result = await buildBook({ snapshot: request.snapshot, book: full.allocation.book }, renderer, wholeBook(full.allocation.pagesPerDay));
    if (result.status !== "built") throw new Error(result.problems.join("\n"));
    real = result;
    // The scan fixtures read each answer from the drawn layout, as they do for a book of the fake renderer.
    drawnPages.push(...real.pages.map((p) => structuredClone(p.model)));
    const written = writeBook(real, full);
    const published = await store.publish(written.payload);
    if (published.status !== "published") throw new Error(JSON.stringify(published));
    payload = store.tables.books[0].payload;
    expect([payload.pages.length, payload.itemAnswers.length]).toEqual([108, 1166]);
  }, 90_000);

  const fromStorage = (i: number) => {
    const page = payload.pages[i];
    return storedPrintContract(JSON.parse(JSON.stringify(page.printContract)), { workbookId: WORKBOOK, page: page.number, image: page.image })!;
  };
  const contractFor = async (token: string) => {
    const i = tokens.indexOf(token);
    return i < 0 ? null : fromStorage(i);
  };
  const calibrate = async (i: number, bytes: Uint8Array, contract: PagePrintContract | null = fromStorage(i), expected = tokens[i]) => {
    const revision = payload.workbook.printedRevision;
    return calibratePhoto({ photo: await greyRaster(bytes), printed: await greyRaster(real.pages[i].image),
      contract: printContractForPhoto({ printedRevision: revision }, { printContract: contract }, { printedRevision: revision }),
      pageLink: pageUrl(expected), writing: payload.questions.filter((q) => q.pageNumber === i + 1).flatMap((q) => q.regions.flatMap((r) => r.box ? [r.box] : [])) });
  };
  // Layout 3 prints no marks: a photo of the page is the page image itself.
  const photoOf = (i: number) => real.pages[i].image;
  const cropFrame = async (i: number, bytes: Uint8Array, { twin, noReach = false }: { twin?: Uint8Array; noReach?: boolean } = {}) => {
    const page = payload.pages[i];
    const scanned = fromStorage(i);
    const questions = payload.questions.filter((q) => q.pageNumber === i + 1).map((q) =>
      noReach ? { ...q, regions: q.regions.map(({ id, kind, box }) => ({ id, kind, box })) } : q);
    const clock = Date.parse("2026-11-27T12:00:00Z");
    const ref = { parent: PARENT, photo: "typst-photo" };
    const memory = memoryScanCropStore({ now: () => clock });
    memory.printed.set(page.image.path, real.pages[i].image);
    if (twin) memory.printed.set("invented-twin.png", twin);
    memory.photos.set(ref.photo, { parent: PARENT, state: "saved", createdAt: clock, expiresAt: clock + 100_000, bytes, storedBytes: bytes.length,
      frame: { book: { printedRevision: payload.workbook.printedRevision }, printedRevision: payload.workbook.printedRevision,
        page: { printContract: scanned, qrToken: page.qrToken, imagePath: page.image.path, others: twin ? ["invented-twin.png"] : [], questions } } });
    const result = await runScanCrops(memory.store, ref, "test-lease");
    return { result, calibration: memory.calibrations.get(ref.photo)?.result,
      straight: memory.objects.get(scanPartPath(ref.parent, ref.photo, "test-lease", "straight")),
      crop: (n: number) => memory.objects.get(scanPartPath(ref.parent, ref.photo, "test-lease", `crop-${n}`)) };
  };
  const checkCrops = async (...args: Parameters<typeof cropFrame>) => (await cropFrame(...args)).result;

  it.each(views)("preserves all twenty answer identities and their corner marks through a $name photo", async view => {
    const fixture = await markedFront(real, view);
    const { result, calibration, crop } = await cropFrame(0, fixture.bytes);
    if (result.status !== "ready" || !calibration) throw Error(JSON.stringify(result));
    await fixture.verify(calibration, crop);
  }, 30_000);

  it("passes the straightened Typst front through the marking store with its measured answer and time fields", async () => {
    const bytes = photoOf(0);
    const uploaded = await normalizeScanPhoto(bytes, undefined, contractFor);
    const { result, calibration, straight } = await cropFrame(0, uploaded.bytes);
    if (result.status !== "ready" || !calibration || !straight) throw new Error("The invented scan crop was not saved");
    const read = await markPublishedPage(payload, 1, straight, calibration);
    expect(read.status).toBe("finished");
    expect(read.rows.map(row => row.observation.result)).toEqual(Array(20).fill("right"));
    expect(read.timeLog).toEqual({ state: "read", start: "9:05", finish: "9:23", minutes: 18 });
    expect(read.events).toEqual([]);
    expect(read.requests).toHaveLength(1);
    const [request] = read.requests;
    expect(request.auth).toBe("Bearer synthetic-scan-key");
    expect(request.content[1]).toMatchObject({ type: "image_url" });
    const photo = request.content[1] as { image_url: { url: string } };
    const image = Buffer.from(photo.image_url.url.split(",")[1], "base64");
    expect(await sharp(image).metadata()).toMatchObject({ width: IMAGE.width, height: IMAGE.height, format: "jpeg" });
    expect(request.metadata.every(alias => Object.keys(alias).sort().join() === "box,item,kind,reach,region")).toBe(true);
    expect(read.calls).toEqual(["frame", "claim", "admit", "settle", "extract", "apply", "outbox", "finish", "effective", "effective"]);
    for (const value of [payload.workbook.id, payload.workbook.childId, PARENT, payload.itemAnswers[0].itemId, "acceptedForms", "workedSteps"])
      expect(JSON.stringify(request.metadata)).not.toContain(value);
    expect(request.metadata.filter(alias => alias.kind === "time")).toEqual(payload.pages[0].printContract.captures![0].fields.map(({ box, reach }, i) => ({
      box, reach, item: "c1", region: `c1-${i + 1}`, kind: "time",
    })));
  }, 30_000);

  it("stores the layout identity, answer rectangles and captures of the rendered page", () => {
    for (const [i, { model }] of real.pages.entries()) {
      const px = (n: number) => Math.round(n * 1000) / 1000;
      const box = ({ x, y, w, h }: Rect) => ({
        x: px(x * IMAGE.width / model.size.w), y: px(y * IMAGE.height / model.size.h),
        width: px(w * IMAGE.width / model.size.w), height: px(h * IMAGE.height / model.size.h),
      });
      expect(fromStorage(i)).toMatchObject({ layout: { version: SCAN_LAYOUT_VERSION, side: model.side }, captures: model.captures.map(({ id, kind, rect, fields }) => ({
        id, kind, box: box(rect), fields: fields.map(({ name, rect, reach }) => ({ name, box: box(rect), reach: box(reach) })),
      })) });
      const expected = model.regions.filter((r) => r.role === "answer");
      const stored = payload.questions.filter((q) => q.pageNumber === i + 1).flatMap((q) => q.regions);
      expect(stored).toHaveLength(expected.length);
      for (const [j, { rect, item, part }] of expected.entries()) {
        const reach = model.regions.find((r) => r.role === "reach" && r.item === item && r.part === part)!;
        expect(stored[j]).toMatchObject({ box: box(rect), reach: box(reach.rect) });
      }
    }
  });

  it("reads early v2 publications with layout 2, using the stored generator and page order", () => {
    // An early v2 contract has no layout: the scanner gives it layout 2 and its time log, whatever this engine prints now.
    // (The pages here print layout 3, so only the stored values are checked; scan-calibration tests scan layout 2 pages.)
    for (const i of [0, 1, 2]) {
      const { printContract, number, image } = payload.pages[i];
      const legacy = { ...printContract, layout: undefined, captures: undefined, coordinates: { ...printContract.coordinates, content: undefined } };
      const at = { workbookId: WORKBOOK, page: number, image };
      expect(storedScanPrintContract(legacy, at, "v1")).toBe(legacy);
      const read = storedScanPrintContract(legacy, at, "v2");
      if (!read || read === "unsupported") throw new Error("No scan layout for a stored v2 page");
      const side = number % 2 === 1 ? "front" : "back";
      const { content, timeLog } = SCAN_LAYOUTS[2][side];
      const px = (n: number) => Math.round(n * SCALE * 1000) / 1000;
      expect(read.layout).toEqual({ version: 2, side });
      expect(read.coordinates.content).toEqual({ x: px(content.x), y: px(content.y), width: px(content.w), height: px(content.h) });
      expect(read.captures).toHaveLength(timeLog && printContract.pageOfDay === 1 && printContract.label ? 1 : 0);
    }
  });

  it("keeps bounded room for numeric handwriting on pages with no saved reach", async () => {
    const question = payload.questions.find((q) => q.pageNumber === 1 && q.number === 1)!;
    const { box } = question.regions[0];
    if (!box) throw new Error("The invented question has no answer box");
    const preview = await checkCrops(0, real.pages[0].image, { noReach: true });
    if (preview.status !== "ready") throw new Error(JSON.stringify(preview));
    const crop = preview.crops.find((c) => c.number === question.number);
    expect(crop?.width).toBeGreaterThan(Math.ceil(box.width + 2 * cropMargin(box)) + 4);
  }, 30_000);

  it.each(["facts-", "stories-"])("crops each %s answer with its whole reach and no ink of another question (ruling 1)", async (kind) => {
    // Disproved if a crop leaves out the far left or far right of its reach (7.5 pt left of the box; 18 pt right of it, or
    // on a word problem 8 pt, which stops before the unit printed right of the box), or takes in any printed or written
    // part of another question.
    const i = real.pages.findIndex((p) => p.model.template.startsWith(kind));
    expect(i).toBeGreaterThanOrEqual(0);
    const { model } = real.pages[i];
    const px = ({ x, y, w, h }: Rect) => ({ x: x * SCALE, y: y * SCALE, width: w * SCALE, height: h * SCALE });
    const questions = payload.questions.filter((q) => q.pageNumber === i + 1 && q.regions.length === 1 && q.regions[0].box && q.regions[0].reach);
    expect(questions.length).toBeGreaterThan(2);
    const written = await greyRaster(real.pages[i].image);
    // Pencil on paper: it darkens the paper and leaves the print as it is (the check for covered print is not tested here).
    const pencil = (x: number, y: number, w: number, h: number) => {
      for (let py = Math.round(y); py < Math.round(y + h); py++) for (let px = Math.round(x); px < Math.round(x + w); px++) {
        if (written.data[py * written.width + px] > 200) written.data[py * written.width + px] = 40;
      }
    };
    for (const q of questions) {
      const { box, reach } = q.regions[0] as { box: { x: number; y: number; width: number; height: number }; reach: { x: number; y: number; width: number; height: number } };
      // Writing out to the edges of the reach on both sides of the box, clear of its outline: a short tick at each outer edge
      // and a stroke out to the right one. (A stroke across the gap between the printed "=" and the box, or a long tick
      // there, makes the check for covered print hold some answers for review, which is that check's work and not the
      // reach's: the left tick stands in the cells of print that the check compares. With a tick half the height of the box,
      // question 20 of facts-2x10 kept 5 of its 6 cells at engine s29, the least that it needs, two of them at a match of
      // 0.617 and 0.627 against the limit of 0.6; the round corners of s30 move the fit of the page by a fraction of a pixel,
      // and those two fall to 0.581 and 0.558. Every other question keeps the same cells and matches.)
      const middle = box.y + box.height / 2;
      pencil(box.x + box.width + 3, middle, reach.x + reach.width - 2 - (box.x + box.width + 3), 3);
      for (const x of [reach.x + 2, reach.x + reach.width - 5]) pencil(x, middle - 4, 3, 12);
    }
    const { result, calibration, crop } = await cropFrame(i, await pagePng(written));
    if (result.status !== "ready" || !calibration?.crops) throw new Error(JSON.stringify(result));
    for (const q of questions) {
      const { box, reach } = q.regions[0] as { box: { x: number; y: number; width: number; height: number }; reach: { x: number; y: number; width: number; height: number } };
      const made = calibration.crops.find((c) => c.number === q.number);
      if (!made?.displayBox) throw new Error(`question ${q.number} has no crop: ${model.template} ${JSON.stringify(calibration.crops.map((c) => [c.number, c.displayBox]))} ${JSON.stringify({ ...calibration, crops: undefined, calibration: undefined, snaps: undefined })}`);
      const cut = made.displayBox;
      expect(cut.x, `${q.number} left`).toBeLessThanOrEqual(reach.x + 1);
      expect(cut.x + cut.width, `${q.number} right`).toBeGreaterThanOrEqual(reach.x + reach.width - 1);
      expect(reach.x, `${q.number} left reach`).toBeCloseTo(box.x - 7.5 * SCALE, 0);
      const right = kind === "stories-" ? PRINT_RULES.story.answer.reach : PRINT_RULES.reach.right;
      expect(reach.x + reach.width, `${q.number} right reach`).toBeCloseTo(box.x + box.width + right * SCALE, 0);
      const image = await greyRaster(crop(q.number)!);
      // The darkest pixel near a page point, in the crop (the stroke is 3 px wide and the crop is a JPEG).
      const at = (x: number, y: number) => {
        const cx = Math.round((x - cut.x) * image.width / cut.width), cy = Math.round((y - cut.y) * image.height / cut.height);
        let least = 255;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const px = Math.min(image.width - 1, Math.max(0, cx + dx)), py = Math.min(image.height - 1, Math.max(0, cy + dy));
          least = Math.min(least, image.data[py * image.width + px]);
        }
        return least;
      };
      for (const x of [reach.x + 3.5, reach.x + reach.width - 3.5]) expect(at(x, box.y + box.height / 2 + 1.5), `${q.number} stroke at ${x}`).toBeLessThan(110);
      // No part of another question, printed or written, reaches into the crop.
      const item = model.regions.find((r) => r.role === "answer" && Math.abs(r.rect.x * SCALE - box.x) < 0.01 && Math.abs(r.rect.y * SCALE - box.y) < 0.01)?.item;
      expect(item, `${q.number} item`).toBeTruthy();
      const others = model.regions.filter((r) => r.item && r.item !== item && ["label", "question", "answer", "reach", "work"].includes(r.role));
      for (const r of others) {
        const o = px(r.rect);
        const crosses = cut.x < o.x + o.width - 0.5 && o.x < cut.x + cut.width - 0.5 && cut.y < o.y + o.height - 0.5 && o.y < cut.y + cut.height - 0.5;
        expect(crosses, `${q.number} (${item}, cut ${JSON.stringify(cut)}) crosses ${r.role} of ${r.item} at ${JSON.stringify(o)}`).toBe(false);
      }
    }
  }, 60_000);

  it("places a front and a back page with no marks by the QR code and the printed ink", async () => {
    for (const i of [0, 1]) {
      expect(real.pages[i].model.regions.some((r) => r.role === "scan-mark")).toBe(false);
      const photo = await normalizeScanPhoto(photoOf(i), undefined, contractFor);
      expect(photo).toMatchObject({ token: tokens[i], spread: null });
      const result = await calibrate(i, photo.bytes);
      expect(result.status).toBe("calibrated");
      if (result.status !== "calibrated") return;
      expect(result.calibration).toMatchObject({ placedBy: "qr", missingMarks: [] });
      expect(result.calibration.hiddenMarks ?? []).toEqual([]);
      const { rect } = real.pages[i].model.regions.find((r) => r.role === "answer")!;
      const expected = { x: rect.x * SCALE, y: rect.y * SCALE };
      const found = photoPoint(result.calibration, IMAGE, expected);
      expect(Math.hypot(found.x - expected.x, found.y - expected.y)).toBeLessThan(4);
    }
  }, 30_000);

  it("decodes the QR token of every page in the printed book", async () => {
    const decoded: string[] = [];
    for (let i = 0; i < real.pages.length; i += 6) {
      const group = await Promise.all(real.pages.slice(i, i + 6).map(page => normalizeScanPhoto(page.image, undefined, contractFor)));
      for (const scan of group) {
        if (!scan.token || scan.spread) throw Error("An individual page lost its token");
        decoded.push(scan.token);
      }
    }
    expect(decoded).toEqual(tokens);
  }, 90_000);

  it("keeps both identified pages in a spread with outer QR codes about 1.8 page widths apart", async () => {
    const gap = 64;
    const qrCenter = (i: number) => {
      const { rect } = real.pages[i].model.regions.find((r) => r.role === "qr")!;
      return (rect.x + rect.w / 2) * SCALE;
    };
    expect((IMAGE.width + gap + qrCenter(2) - qrCenter(1)) / IMAGE.width).toBeCloseTo(1.795, 2);
    const spread = await sharp({ create: { width: IMAGE.width * 2 + gap, height: IMAGE.height, channels: 3, background: "#eeeeee" } })
      .composite([{ input: Buffer.from(real.pages[1].image), left: 0, top: 0 }, { input: Buffer.from(real.pages[2].image), left: IMAGE.width + gap, top: 0 }]).png().toBuffer();
    const normalized = await normalizeScanPhoto(spread, undefined, contractFor);
    expect(normalized.spread?.map(({ token }) => token)).toEqual([tokens[1], tokens[2]]);
    for (const [j, page] of (normalized.spread ?? []).entries()) {
      expect(await normalizeScanPhoto(page.bytes, undefined, contractFor)).toMatchObject({ token: tokens[j + 1], spread: null });
      expect((await calibrate(j + 1, page.bytes)).status).toBe("calibrated");
    }
  }, 30_000);

  it("rejects unsupported explicit layout metadata during storage reads, upload and calibration", async () => {
    const page = payload.pages[0];
    const unsupported = { ...page.printContract, layout: { version: 99, side: "front" } };
    const at = { workbookId: WORKBOOK, page: 1, image: page.image };
    const stored = storedPrintContract(unsupported, at);
    expect(stored).toBeNull();
    await expect(normalizeScanPhoto(real.pages[0].image, undefined, async () => storedScanPrintContract(unsupported, at, "v2"))).rejects.toThrow("page");
    expect(await calibrate(0, real.pages[0].image, stored)).toEqual({ status: "unavailable", reason: "no-contract" });
  });

  it("refuses another page, and a photo with the top of the page cut off is taken again, with a readable QR", async () => {
    // Layout 3 has no marks: a photo without the top of the page has no unit code or heading to confirm where the page
    // is, so it is never marked from (founder ruling, 2026-12-07) and the child takes it again, straight on.
    expect((await calibrate(0, photoOf(1))).status).toBe("refused");
    const bytes = await sharp(photoOf(0)).extract({ left: 0, top: 440, width: IMAGE.width, height: IMAGE.height - 440 }).png().toBuffer();
    expect((await normalizeScanPhoto(bytes, undefined, contractFor)).token).toBe(tokens[0]);
    expect(await calibrate(0, bytes)).toMatchObject({ status: "refused", reason: "retake" });
    const { result: preview, calibration, straight } = await cropFrame(0, bytes);
    expect(preview).toMatchObject({ status: "refused", reason: "retake" });
    expect([calibration?.calibration, straight]).toEqual([undefined, undefined]);
  }, 30_000);

  it("keeps visible answers with all marks hidden and checks a near twin with the same readable QR", async () => {
    const { model, image } = real.pages[0];
    const markerless = photoOf(0);
    const preview = await checkCrops(0, markerless);
    expect(preview).toMatchObject({ status: "ready", crops: expect.arrayContaining(payload.questions.filter((q) => q.pageNumber === 1)
      .map((q) => expect.objectContaining({ number: q.number }))) });

    const twin = structuredClone(model);
    const label = twin.regions.find((r) => r.role === "label")!.ink[0];
    if (label.kind !== "text") throw new Error("The invented question has no printed number");
    label.text = "8";
    const [other] = await renderer.images([twin]);
    const [printed, photo, otherPrint] = await Promise.all([greyRaster(image), greyRaster(other), greyRaster(other)]);
    const aligned = await calibrate(0, markerless);
    if (aligned.status !== "calibrated") throw new Error("The reference photo did not calibrate");
    const { calibration } = aligned;
    const sheet = { printed, transform: calibration.transform, sheet: calibration, layout: fromStorage(0).layout };
    expect(sheetChecker({ ...sheet, photo: await greyRaster(markerless) })([otherPrint]).verdict).toBe("this-page");
    const verdict = sheetChecker({ ...sheet, photo })([otherPrint]);
    expect(verdict.twins).toBe(1);
    expect(verdict.verdict).not.toBe("this-page");
    const wrong = await checkCrops(0, other, { twin: other });
    expect(wrong).toMatchObject({ status: "ready", crops: expect.any(Array) });
    if (wrong.status === "ready") expect(wrong.crops.some((c) => c.number === 1)).toBe(false);
  }, 30_000);
});
