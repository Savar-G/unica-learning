import { practiceKind } from "@/lib/workbook-v2/layout/practice-ink";
import { overlaps } from "@/lib/workbook-v2/checks/rects";
import type { Json } from "@/lib/database.types";
import { QUESTION_PACKAGE_VERSION } from "@/lib/question-package";
import { workbookProblem, type WorkbookInput } from "@/lib/workbook-content";
import {
  PRINT_CONTRACT_VERSION,
  SCAN_MANIFEST_VERSION,
  SCAN_MARKS,
  pageContentFingerprint,
  printedRevision,
  type PagePrintContract,
  type PrintedRegion,
  type ScanManifest,
} from "@/lib/workbook-print-contract";
import { printedCapture, printedPixels } from "@/lib/workbook-print-layout";
import { snapshotDayOf } from "@/lib/workbook-snapshot-day";
import { ladderPosition, levelNumber } from "@/lib/workbook-v2-bank/level-names";
import { allocationLevelName, itemsPerBookFor } from "./input";
import type { BuiltBook } from "@/lib/workbook-v2/build/build-book";
import { IMAGE_PIXELS_PER_INCH, PAPER, SCAN_LAYOUT_VERSION, SCAN_LAYOUTS, type BookItem, type PageModel, type Rect } from "@/lib/workbook-v2/contract";
import { acceptedAnswerForms, ANSWER_RULES, storedAnswerValue } from "@/lib/workbook-v2/answer-kinds";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { answerKindOf, copiedPackage, promptOf } from "./package-copy";
import type { Allocation, PayloadItemAnswer, PayloadPage, PayloadQuestion, PublishPayload, V2File } from "./types";
import { DRAWING_REGION, LINE_GRAPH_TEMPLATE, gridRect, lineGraphOf } from "@/lib/workbook-v2/line-graph";

export const SCALE = IMAGE_PIXELS_PER_INCH / 72;
export const IMAGE = { width: Math.round(PAPER.w * SCALE), height: Math.round(PAPER.h * SCALE) } as const;

const milli = (n: number) => Math.round(n * 1000) / 1000;

export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 24 || !signature.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export function boxOf(r: Rect) {
  const x = Math.max(0, Math.floor(r.x * SCALE));
  const y = Math.max(0, Math.floor(r.y * SCALE));
  const right = Math.min(IMAGE.width, Math.ceil((r.x + r.w) * SCALE));
  const bottom = Math.min(IMAGE.height, Math.ceil((r.y + r.h) * SCALE));
  return { x, y, width: right - x, height: bottom - y };
}

function scanMarks(model: PageModel): PagePrintContract["marks"]["points"] {
  const point = (x: number, y: number) => ({ x: milli(x * SCALE), y: milli(y * SCALE) });
  const { content: c } = SCAN_LAYOUTS[SCAN_LAYOUT_VERSION][model.side];
  if (model.regions.some((r) => r.role === "scan-mark")) throw new Error(`page ${model.id} prints scan marks, and layout ${SCAN_LAYOUT_VERSION} has none`);
  return { tl: point(c.x, c.y), tr: point(c.x + c.w, c.y), br: point(c.x + c.w, c.y + c.h), bl: point(c.x, c.y + c.h) };
}

export function printedRegions(model: PageModel, item: BookItem, image: { width: number; height: number }): PrintedRegion[] {
  const boxes: PrintedRegion[] = item.answer.parts.map((part) => {
    const regions = model.regions.filter((r) => r.item === item.id && r.part === part.name);
    const area = regions.find((r) => r.role === "answer"), reach = regions.find((r) => r.role === "reach");
    if (!area || !reach) throw new Error(`question ${item.id} has no answer area or reach for ${part.name}`);
    return { id: part.name, kind: ANSWER_RULES[part.kind].region, box: printedPixels(area.rect, model.size, image), reach: printedPixels(reach.rect, model.size, image) };
  });
  if (practiceKind(model.template)) {
    const drawings = model.regions.filter(r => r.role === "graph" && r.item === item.id);
    const toRect = (region: PageModel["regions"][number]) => {
      const { x, y, width, height } = printedPixels(region.rect, model.size, image);
      return { x, y, w: width, h: height };
    };
    const responses = model.regions.filter(r => r.role === "answer" || r.role === "reach").map(toRect);
    if (drawings.some(drawing => {
      const area = toRect(drawing);
      return responses.some(response => overlaps(area, response));
    })) {
      throw new Error("a practice drawing overlaps an answer box or its reach");
    }
  }
  if (model.template === LINE_GRAPH_TEMPLATE) {
    const areas = model.regions.filter(r => r.role === "graph" && r.item === item.id);
    const graph = lineGraphOf(item.shape, item.question);
    if (areas.length !== 1 || !graph) throw new Error(`question ${item.id} has no coordinate grid`);
    boxes.push({ id: DRAWING_REGION, kind: DRAWING_REGION, box: printedPixels(gridRect(areas[0].rect), model.size, image), graph });
  }
  return boxes;
}

const storyIds = (question: unknown) => {
  const q = (question ?? {}) as { question?: unknown; phrasing?: unknown; scenario?: unknown };
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  return { questionId: text(q.question), phrasingId: text(q.phrasing), scenarioId: text(q.scenario) };
};

export const answerValueOf = storedAnswerValue;

export function itemAnswer(item: BookItem, page: number, attempt: number, snapshotId: string, engine: string): PayloadItemAnswer {
  const parts = item.answer.parts;
  const unit = parts.find((p) => p.kind === "quantity")?.unit ?? null;
  return {
    pageNumber: page, itemId: item.id, questionNumber: item.number, snapshotId, sheetId: item.sheetId, rowId: item.rowId, attempt,
    ...storyIds(item.question), engineVersion: engine, shape: item.shape, shapeVersion: item.shapeVersion, params: item.question as Json,
    prompt: promptOf(item.face), answerKind: answerKindOf(item),
    answerValue: answerValueOf(parts),
    acceptedForms: acceptedAnswerForms(parts), unit, parts, workedSteps: item.steps, difficulty: item.difficulty,
    itemHash: sha256(canonicalJson({ id: item.id, sheetId: item.sheetId, side: item.side, rowId: item.rowId, number: item.number, shape: item.shape, shapeVersion: item.shapeVersion, question: item.question, face: item.face, answer: item.answer, steps: item.steps, difficulty: item.difficulty })),
  };
}

function answerMembership({ pageNumber, itemId, questionNumber, snapshotId, sheetId, rowId, attempt, questionId, phrasingId, scenarioId, engineVersion, shape, shapeVersion, params }: Pick<PayloadItemAnswer, "pageNumber" | "itemId" | "questionNumber" | "snapshotId" | "sheetId" | "rowId" | "attempt" | "questionId" | "phrasingId" | "scenarioId" | "engineVersion" | "shape" | "shapeVersion" | "params">) {
  return { pageNumber, itemId, questionNumber, snapshotId, sheetId, rowId, attempt, questionId, phrasingId, scenarioId, engineVersion, shape, shapeVersion, params };
}

export type AnswerMembership = ReturnType<typeof answerMembership>;

export const answerFingerprint = (items: readonly AnswerMembership[]): string => sha256(canonicalJson(items.map((item) => answerMembership(item))));

export interface WrittenBook { payload: PublishPayload; files: V2File[] }

export const rendererVersion = (identity: Pick<BuiltBook["record"], "typst">) => `typst@${identity.typst}`;
export const fontHashes = (identity: Pick<BuiltBook["record"], "fonts" | "template">): Record<string, string> => ({ ...identity.fonts, "page.typ": identity.template });

export function writeBook(built: BuiltBook, a: Allocation): WrittenBook {
  const { allocation, parentId, workbookId } = a;
  const folder = `${parentId}/${workbookId}`;
  if (built.pages.length !== allocation.qrTokens.length) throw new Error("the book does not have a page for each allocated QR token");
  const pdfSha256 = sha256(built.pdf);
  const pdfPath = `${folder}/${pdfSha256}.pdf`;
  const files: V2File[] = [{ path: pdfPath, contentType: "application/pdf", bytes: built.pdf }];
  const levelName = allocationLevelName(allocation);
  const level = levelName === null ? null : ladderPosition(levelName);
  if (levelName === null || level === null) throw new Error("the allocation names no level");
  const pages: PayloadPage[] = [];
  const questions: PayloadQuestion[] = [];
  const itemAnswers: PayloadItemAnswer[] = [];
  const byPage = new Map<string, BookItem[]>();
  for (const item of built.items) {
    const page = item.id.slice(0, item.id.lastIndexOf("/"));
    byPage.set(page, [...(byPage.get(page) ?? []), item]);
  }
  built.pages.forEach(({ model, image }, i) => {
    const number = i + 1;
    const day = allocation.days[Math.floor(i / 2)];
    const size = pngSize(image);
    if (!size || size.width !== IMAGE.width || size.height !== IMAGE.height) throw new Error(`page ${number} is not a PNG of ${IMAGE.width} by ${IMAGE.height} pixels`);
    const imageSha = sha256(image);
    const path = `${folder}/${imageSha}.png`;
    files.push({ path, contentType: "image/png", bytes: image });
    const qrToken = allocation.qrTokens[i];
    const dayLabel = `Day ${day}`;
    const items = byPage.get(model.id) ?? [];
    const pageQuestions = items.map((item): PayloadQuestion => {
      const slot = model.regions.find((r) => r.role === "slot" && r.item === item.id);
      if (!slot) throw new Error(`question ${item.id} has no slot`);
      const ref = { source: "workbook" as const, workbookId, page: number, question: item.number };
      return { pageNumber: number, number: item.number, package: copiedPackage(item, ref, level), box: boxOf(slot.rect), regions: printedRegions(model, item, size) };
    });
    const answers = items.map((item) => itemAnswer(item, number, model.attempt, built.record.snapshot.id, built.record.engine));
    const dayStart = allocation.days.findIndex((d) => d === day) * 2;
    const printContract: PagePrintContract = {
      version: PRINT_CONTRACT_VERSION, workbookId, page: number, label: model.id, day, pageOfDay: i - dayStart + 1,
      layout: { version: SCAN_LAYOUT_VERSION, side: model.side },
      captures: model.captures.map((capture) => printedCapture(capture, model.size, size)),
      coordinates: {
        units: "image-px", origin: "top-left", x: "right", y: "down", orientation: "portrait", image: size,
        content: printedPixels(SCAN_LAYOUTS[SCAN_LAYOUT_VERSION][model.side].content, model.size, size),
        cssPage: { width: PAPER.w, height: PAPER.h }, scale: { x: SCALE, y: SCALE },
      },
      marks: { anchor: "outer-corner", order: [...SCAN_MARKS], points: scanMarks(model) },
      fingerprints: {
        content: pageContentFingerprint({ number, dayLabel, type: "practice", qrToken, questions: pageQuestions, content: { model: model.id, template: model.template } }),
        image: imageSha,
        ...(allocation.historyVersion === undefined ? {} : { items: answerFingerprint(answers) }),
      },
    };
    pages.push({ number, dayLabel, type: "practice", image: { path, ...IMAGE }, qrToken, printContract });
    questions.push(...pageQuestions);
    itemAnswers.push(...answers);
  });
  if (itemAnswers.length !== built.items.length) throw new Error("a question of the book is on no page");

  const days = [...new Set(allocation.days)];
  const manifest: ScanManifest = {
    version: SCAN_MANIFEST_VERSION, curriculum: { key: "workbook-v2", version: built.record.snapshot.id }, testWorkbook: false, snapshotDay: snapshotDayOf(days),
    days: days.map((day) => ({ day, pages: pages.filter((p) => p.printContract.day === day && questions.some((q) => q.pageNumber === p.number)).map((p) => p.number) })),
    levelTest: null,
  };
  const revisionSource = { id: workbookId, pdfPath, pdfSha256, printManifest: manifest, pages: pages.map((p) => ({ ...p, questions: questions.filter((q) => q.pageNumber === p.number) })) };
  const revision = printedRevision(revisionSource);
  if (!revision) throw new Error("the book has no printed revision");
  const sheets = allocation.book.sheets.map((s, i) => ({
    sheetId: s.sheetId, attempt: s.attempt, day: allocation.days[i], frontPageNumber: 2 * i + 1, backPageNumber: 2 * i + 2,
    snapshotId: built.record.snapshot.id, startsDay: s.startsDay,
    ...(allocation.reasons?.[i] !== undefined ? { reason: allocation.reasons[i] } : s.attempt === 1 ? { reason: "new" as const } : {}),
  }));
  const payload: PublishPayload = {
    schemaVersion: QUESTION_PACKAGE_VERSION,
    workbook: {
      id: workbookId, childId: a.childId, number: a.workbookNumber, levels: allocation.levels, levelName, pdfPath, pdfSha256, printManifest: manifest, printedRevision: revision,
      bankSnapshotId: built.record.snapshot.id, bankSnapshotHash: built.record.snapshot.hash, engineVersion: built.record.engine,
      rendererVersion: rendererVersion(built.record), fontHashes: fontHashes(built.record), inputHash: a.inputHash, inputPath: a.inputPath, pagesPerDay: allocation.pagesPerDay,
    },
    pages, questions, itemAnswers, sheets,
    timeLogs: sheets.filter((s) => s.startsDay).map((s) => ({ day: s.day, firstSheetId: s.sheetId, pageNumber: s.frontPageNumber })),
  };
  const problem = payloadProblem(payload, parentId, allocation);
  if (problem) throw new Error(`the book does not pass the store's check: ${problem}`);
  return { payload, files };
}

export function payloadProblem(p: PublishPayload, parentId: string, allocation?: Pick<Allocation["allocation"], "maxItems" | "itemCount">): string | null {
  if (!p.workbook.inputPath.startsWith(`${parentId}/${p.workbook.id}/`)) return "the input file is not in the workbook's folder";
  if (!Array.isArray(p.pages) || !Array.isArray(p.questions) || !Array.isArray(p.itemAnswers) || !Array.isArray(p.sheets) || !Array.isArray(p.timeLogs)) {
    return "the book payload is incomplete";
  }
  if (p.pages.length < 2 || p.pages.length % 2 !== 0 || p.sheets.length !== p.pages.length / 2
    || p.questions.length < 1 || p.itemAnswers.length !== p.questions.length || p.timeLogs.length < 1) {
    return "the book payload is incomplete";
  }
  const pageNumbers = new Set(p.pages.map((page) => page.number));
  if (pageNumbers.size !== p.pages.length || p.pages.some((page) => !Number.isInteger(page.number) || page.number < 1 || page.number > p.pages.length)) {
    return "the page numbers do not run from 1 through the page count";
  }
  const questionKeys = new Set(p.questions.map((q) => `${q.pageNumber}:${q.number}`));
  if (questionKeys.size !== p.questions.length || p.questions.some((q) => !pageNumbers.has(q.pageNumber))) {
    return "a question names a missing or duplicate page position";
  }
  const answerKeys = new Set(p.itemAnswers.map((a) => `${a.pageNumber}:${a.questionNumber}`));
  if (answerKeys.size !== p.itemAnswers.length || [...answerKeys].some((k) => !questionKeys.has(k))) {
    return "an item answer does not match a question";
  }
  const frontPages = new Set(p.sheets.map((s) => s.frontPageNumber));
  if (frontPages.size !== p.sheets.length || p.sheets.some((s) => s.frontPageNumber < 1 || s.backPageNumber !== s.frontPageNumber + 1 || s.backPageNumber > p.pages.length || s.frontPageNumber % 2 !== 1)) {
    return "the sheets do not partition pages 1 through the page count";
  }
  const firstByDay = new Map<number, typeof p.sheets[number]>();
  for (const s of p.sheets) {
    const prev = firstByDay.get(s.day);
    if (!prev || s.frontPageNumber < prev.frontPageNumber) firstByDay.set(s.day, s);
  }
  const dayStarts = p.sheets.filter((s) => s.startsDay);
  if (dayStarts.length !== firstByDay.size || p.timeLogs.length !== firstByDay.size
    || [...firstByDay.values()].some((first) => !first.startsDay || !p.timeLogs.some((t) => t.day === first.day && t.firstSheetId === first.sheetId && t.pageNumber === first.frontPageNumber))) {
    return "the time logs do not match the first sheet of each day";
  }
  const levelName = allocationLevelName({ levels: p.workbook.levels, ...(typeof p.workbook.levelName === "string" && { levelName: p.workbook.levelName }) });
  const place = levelName === null ? null : ladderPosition(levelName);
  const number = levelName === null ? null : levelNumber(levelName);
  if (levelName === null || place === null || p.workbook.levels.length !== (number === null ? 0 : 1) || (number !== null && p.workbook.levels[0] !== number)) return "a v2 book needs one level";
  if (p.questions.some((q) => q.package.level !== place)) return "a question package is not of the book's level";
  const input: WorkbookInput = {
    id: p.workbook.id, childId: p.workbook.childId, number: p.workbook.number, levels: [place], pdfPath: p.workbook.pdfPath, profileBuild: null,
    pdfSha256: p.workbook.pdfSha256, printManifest: p.workbook.printManifest, printedRevision: p.workbook.printedRevision,
    pages: p.pages.map((page) => ({ ...page, questions: p.questions.filter((q) => q.pageNumber === page.number).map((q) => ({ number: q.number, box: q.box, package: q.package, regions: q.regions })) })),
  };
  if (allocation?.itemCount !== undefined && allocation.itemCount !== p.questions.length) return "the item count does not match the allocation";
  return workbookProblem(input, { maxQuestions: allocation?.maxItems ?? itemsPerBookFor(levelName) });
}
