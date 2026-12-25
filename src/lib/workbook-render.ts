import QRCode from "qrcode";
import type {
  PageInput,
  QuestionBox,
  QuestionInput,
  Workbook,
  WorkbookFile,
  WorkbookFiles,
  WorkbookInput,
  WorkbookRendering,
  WorkbookStore,
  WorkbookWrite,
} from "@/lib/workbook-content";
import type { DraftPage, DraftQuestion, RenderProblem, WorkbookDraft } from "@/lib/stored-workbook";
export type { DraftPage, DraftQuestion, RenderProblem, WorkbookDraft } from "@/lib/stored-workbook";
import { packageItem, type AnswerRegion } from "@/lib/question-package";
import {
  buildPrintContract,
  imageBox,
  isScanMarkName,
  scanMarkName,
  sha256Hex,
  type PrintedRegion,
  type ScanMark,
} from "@/lib/workbook-print-contract";

export const mark = {
  pageNumber: `data-measure="page-number"`,
  question: (n: number) => `data-measure="question-${n}"`,
  questionContent: (n: number) => `data-measure="question-${n}-content"`,
  answerSpace: (n: number) => `data-measure="question-${n}-answer"`,
  slot: (name: string) => `data-measure="slot-${name}"`,
  scanMark: (m: ScanMark) => `data-measure="${scanMarkName(m)}"`,
} as const;

export function regionNames(q: DraftQuestion): { region: AnswerRegion; name: string }[] {
  const regions = packageItem(q.package).regions;
  const first = Math.max(0, regions.findIndex((r) => r.kind === "box" || r.kind === "choice"));
  return regions.map((region, i) => ({ region, name: i === first ? `question-${q.number}-answer` : `region-${q.number}-${region.id}` }));
}

export interface PageParts {
  qr: string;
  qrUrl: string;
}

export interface FitProblem {
  question: number | null;
  slot: string | null;
  reason: string;
  kind?: "layout";
}

export interface WorkbookTemplate {
  css: string;
  page(page: DraftPage, parts: PageParts, book: WorkbookDraft): string | null;
  fit?(page: DraftPage, measured: ReadonlyMap<string, MeasuredElement>, book: WorkbookDraft): FitProblem[];
  answerMin?: number;
}

export const PRINT_PAGE = { width: 816, height: 1056 } as const;
export const IMAGE_SCALE = 150 / 96;

export interface PrintJob {
  html: string;
  sheets: number;
  page: { width: number; height: number };
  scale: number;
  signal?: AbortSignal;
}

export interface MeasuredElement {
  sheet: number;
  name: string;
  text: string;
  visible: boolean;
  textPrinted: boolean;
  firstLine?: { x: number; y: number; width: number; height: number; baseline: number };
  font?: string;
  clip?: { top: number; bottom: number; left: number; right: number };
  x: number;
  y: number;
  width: number;
  height: number;
  clientWidth: number;
  clientHeight: number;
  scrollWidth: number;
  scrollHeight: number;
}

export interface PrintOutput {
  pdf: Uint8Array;
  pdfPages: number;
  images: { png: Uint8Array; width: number; height: number; qrText: string | null }[];
  measured: MeasuredElement[];
}

export interface PrintEngine {
  print(job: PrintJob): Promise<PrintOutput>;
  trials?(): TrialPrintEngine;
}

export interface TrialPrintEngine {
  print(job: PrintJob): Promise<PrintOutput>;
  printInked(job: PrintJob): Promise<PrintOutput>;
  close(): Promise<void>;
}

export type RenderResult =
  | {
    status: "rendered";
    workbook: WorkbookInput;
    files: WorkbookFile[];
    pages: { number: number; qrUrl: string; contractProblem: string | null }[];
  }
  | { status: "failed"; problems: RenderProblem[] };

export const pageUrl = (token: string) => `https://unicalearning.com/tutor/p/${token}`;

const pdfName = (key?: string) => (key ? `workbook-${key}.pdf` : "workbook.pdf");
const pageImageName = (n: number, key?: string) => (key ? `page-${n}-${key}.png` : `page-${n}.png`);

export function qrSvg(url: string): string {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
  const size = modules.size + 8;
  let path = "";
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) if (modules.get(row, col)) path += `M${col + 4} ${row + 4}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

const qrElement = (url: string) => `<div data-measure="qr" data-qr-link="${url}">${qrSvg(url)}</div>`;

function documentHtml(css: string, sheets: string[]): string {
  const frame = `@page{size:8.5in 11in;margin:0}html,body{margin:0;padding:0;background:#fff}`
    + `[data-sheet]{position:relative;box-sizing:border-box;background:#fff;width:${PRINT_PAGE.width}px;height:${PRINT_PAGE.height}px;overflow:hidden;break-after:page}`;
  const body = sheets.map((s, i) => `<section data-sheet="${i}" data-measure="sheet">${s}</section>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${frame}</style><style>${css}</style></head><body>${body}</body></html>`;
}

const QR_MIN = 0.6 * 96;

const overflows = (m: MeasuredElement | undefined) => !!m && (m.scrollHeight > m.clientHeight + 1 || m.scrollWidth > m.clientWidth + 1);

const ANSWER_MIN = 0.5 * 96;

const within = (m: MeasuredElement, box: MeasuredElement) =>
  m.x >= box.x - 0.5 && m.y >= box.y - 0.5 && m.x + m.width <= box.x + box.width + 0.5 && m.y + m.height <= box.y + box.height + 0.5;

const insidePage = (m: Pick<MeasuredElement, "x" | "y" | "width" | "height">) =>
  m.width > 0 && m.height > 0 && m.x >= -0.5 && m.y >= -0.5 && m.x + m.width <= PRINT_PAGE.width + 0.5 && m.y + m.height <= PRINT_PAGE.height + 0.5;

function pixelBox(m: MeasuredElement, image: { width: number; height: number }): QuestionBox {
  const sx = image.width / PRINT_PAGE.width;
  const sy = image.height / PRINT_PAGE.height;
  const x = Math.max(0, Math.floor(m.x * sx));
  const y = Math.max(0, Math.floor(m.y * sy));
  return { x, y, width: Math.min(Math.ceil((m.x + m.width) * sx), image.width) - x, height: Math.min(Math.ceil((m.y + m.height) * sy), image.height) - y };
}

function printedRegions(q: DraftQuestion, measured: ReadonlyMap<string, MeasuredElement>, image: { width: number; height: number }): PrintedRegion[] {
  if (!q.package.item && !q.package.answer) return [];
  const scale = { x: image.width / PRINT_PAGE.width, y: image.height / PRINT_PAGE.height };
  return regionNames(q).map(({ region, name }) => {
    const m = measured.get(name);
    return { id: region.id, kind: region.kind, box: m?.visible && insidePage(m) ? imageBox(m, scale) : null };
  });
}

export function renderedPages(result: Extract<RenderResult, { status: "rendered" }>) {
  const problems = new Map(result.pages.map((p) => [p.number, p.contractProblem]));
  return result.workbook.pages.map((p) => ({
    number: p.number, image: p.image!,
    questions: p.questions.map((q) => ({ number: q.number, box: q.box, regions: q.regions ?? null })),
    printContract: p.printContract ?? null, contractProblem: problems.get(p.number) ?? null,
  }));
}

export async function renderWorkbook(o: {
  draft: WorkbookDraft; parentId: string; template: WorkbookTemplate; engine: PrintEngine; fileKey?: string;
  book?: WorkbookDraft;
}): Promise<RenderResult> {
  const { draft, template } = o;
  const book = o.book ?? draft;
  const answerMin = template.answerMin ?? ANSWER_MIN;
  const problems: RenderProblem[] = [];
  const sheets: string[] = [];
  for (const page of draft.pages) {
    const qrUrl = pageUrl(page.qrToken);
    const html = template.page(page, { qr: qrElement(qrUrl), qrUrl }, book);
    if (html === null) problems.push({ page: page.number, question: null, reason: `the template has no layout for a ${page.type} page` });
    sheets.push(html ?? "");
  }
  if (problems.length) return { status: "failed", problems };

  const out = await o.engine.print({ html: documentHtml(template.css, sheets), sheets: sheets.length, page: PRINT_PAGE, scale: IMAGE_SCALE });
  if (out.images.length !== draft.pages.length) throw new Error(`print engine: ${out.images.length} images for ${draft.pages.length} pages`);
  if (out.pdfPages !== draft.pages.length) throw new Error(`print engine: the PDF has ${out.pdfPages} pages for ${draft.pages.length}`);

  const folder = `${o.parentId}/${draft.id}`;
  const pdfPath = `${folder}/${pdfName(o.fileKey)}`;
  const files: WorkbookFile[] = [{ path: pdfPath, contentType: "application/pdf", bytes: out.pdf }];
  const pages: PageInput[] = [];
  draft.pages.forEach((page, i) => {
    const image = out.images[i];
    const path = `${folder}/${pageImageName(page.number, o.fileKey)}`;
    files.push({ path, contentType: "image/png", bytes: image.png });
    const fail = (question: number | null, reason: string, slot?: string, kind?: "layout") => problems.push({ page: page.number, question, ...(slot ? { slot } : {}), reason, ...(kind ? { kind } : {}) });
    const measured = new Map<string, MeasuredElement>();
    for (const m of out.measured.filter((m) => m.sheet === i && !isScanMarkName(m.name))) {
      if (measured.has(m.name)) fail(null, `the template marks ${m.name} more than once`);
      measured.set(m.name, m);
    }
    if (overflows(measured.get("sheet"))) fail(null, "the content does not fit the page");
    for (const m of measured.values()) {
      if (m.name.startsWith("slot-") && overflows(m)) fail(null, `the ${m.name.slice(5)} does not fit its space`, m.name.slice(5));
      else if (/^slot-cover-topic-\d+$/.test(m.name) && (!m.visible || !m.textPrinted)) fail(null, `the ${m.name.slice(5)} is not printed`, m.name.slice(5));
    }
    const number = measured.get("page-number");
    if (number?.text !== String(page.number) || !number.visible || !number.textPrinted || !insidePage(number)) fail(null, "the page number is not printed");
    const qr = measured.get("qr");
    if (!qr?.visible) fail(null, "the QR code is not printed");
    else if (qr.width < QR_MIN || qr.height < QR_MIN || !insidePage(qr)) fail(null, "the QR code is smaller than 0.6 inches or not inside the page");
    else if (image.qrText !== pageUrl(page.qrToken)) fail(null, "the QR code does not read as the page's link");
    const questions: QuestionInput[] = [];
    for (const q of page.questions) {
      const m = measured.get(`question-${q.number}`);
      const content = measured.get(`question-${q.number}-content`);
      const answer = measured.get(`question-${q.number}-answer`);
      if (!m) fail(q.number, `question ${q.number} is not on the page`);
      else if (!insidePage(m)) fail(q.number, `question ${q.number} is not inside the page`);
      else if (!m.visible) fail(q.number, `question ${q.number} is hidden`);
      else if (overflows(m)) fail(q.number, `question ${q.number} does not fit its space`);
      else if (!content?.visible || !content.textPrinted || !within(content, m)) fail(q.number, `question ${q.number}'s content is not printed`);
      else if (!answer?.visible || !within(answer, m) || answer.width < answerMin || answer.height < answerMin) {
        fail(q.number, `question ${q.number} has no answer space`);
      } else questions.push({ ...q, box: pixelBox(m, image), regions: printedRegions(q, measured, image) });
    }
    for (const p of template.fit?.(page, measured, book) ?? []) fail(p.question, p.reason, p.slot ?? undefined, p.kind);
    pages.push({ number: page.number, dayLabel: page.dayLabel, type: page.type, qrToken: page.qrToken, image: { path, width: image.width, height: image.height }, questions });
  });
  if (problems.length) return { status: "failed", problems };

  const { id, childId, number, levels, profileBuild } = draft;
  const [pdfSha256, ...imageHashes] = await Promise.all([sha256Hex(out.pdf), ...out.images.map((x) => sha256Hex(x.png))]);
  const contractProblems = new Map<number, string>();
  draft.pages.forEach((page, i) => {
    const content = out.measured.find(m => m.sheet === i && m.name === "slot-content" && m.visible && insidePage(m));
    const { contract, problem } = buildPrintContract({
      content,
      workbookId: id, page, css: PRINT_PAGE, marks: out.measured.filter((m) => m.sheet === i && isScanMarkName(m.name)),
      image: { width: out.images[i].width, height: out.images[i].height, sha256: imageHashes[i] },
    });
    pages[i].printContract = contract;
    if (problem) contractProblems.set(page.number, problem);
  });
  return {
    status: "rendered",
    workbook: { id, childId, number, levels, profileBuild, pdfPath, pdfSha256, pages },
    files,
    pages: draft.pages.map((p) => ({ number: p.number, qrUrl: pageUrl(p.qrToken), contractProblem: contractProblems.get(p.number) ?? null })),
  };
}

function proofSheet(template: WorkbookTemplate, draft: WorkbookDraft, page: DraftPage, sheet: number, mine: RenderProblem[]): string {
  const qrUrl = pageUrl(page.qrToken);
  const html = template.page(page, { qr: qrElement(qrUrl), qrUrl }, draft) ?? "";
  if (mine.length === 0) return html;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const outlined = [...new Set(mine.flatMap((x) => (x.question ? [`[data-measure="question-${x.question}"]`] : [])))];
  const style = outlined.length ? `<style>[data-sheet="${sheet}"] :is(${outlined.join(",")}){outline:3px solid #E5484D!important;outline-offset:2px}</style>` : "";
  const banner = `<div style="position:absolute;left:0;right:0;top:0;z-index:99;background:#B42318;color:#fff;font:600 13px/1.4 Helvetica,Arial,sans-serif;padding:8px 14px">`
    + `RENDER FAILED · page ${page.number}<br>${mine.map((x) => `${x.slot ? `[${esc(x.slot)}] ` : ""}${esc(x.reason)}`).join("<br>")}</div>`;
  return html + style + banner;
}

const PROOF_CSS = `[data-measure="slot-content"]{overflow:visible!important;position:relative}`
  + `[data-measure="slot-content"]::after{content:"";position:absolute;left:-12px;right:-12px;top:100%;border-top:3px dashed #E5484D}`;

export async function proofPages(o: {
  draft: WorkbookDraft; template: WorkbookTemplate; engine: PrintEngine; problems: RenderProblem[];
}): Promise<{ page: number; png: Uint8Array }[]> {
  const failing = o.draft.pages.filter((p) => o.problems.some((x) => x.page === p.number));
  if (failing.length === 0) return [];
  const sheets = failing.map((page, i) => proofSheet(o.template, o.draft, page, i, o.problems.filter((x) => x.page === page.number)));
  const out = await o.engine.print({ html: documentHtml(o.template.css + PROOF_CSS, sheets), sheets: sheets.length, page: PRINT_PAGE, scale: IMAGE_SCALE });
  return failing.map((page, i) => ({ page: page.number, png: out.images[i].png }));
}

export async function reviewPrint(o: {
  draft: WorkbookDraft; template: WorkbookTemplate; engine: PrintEngine; problems: RenderProblem[];
}): Promise<{ pdf: Uint8Array; images: Uint8Array[] }> {
  const sheets = o.draft.pages.map((page, i) => proofSheet(o.template, o.draft, page, i, o.problems.filter((x) => x.page === page.number)));
  const failing = o.draft.pages.flatMap((p, i) => (o.problems.some((x) => x.page === p.number) ? [i] : []));
  const css = o.template.css + failing.map((i) => PROOF_CSS.replace(/\[data-measure="slot-content"\]/g, `[data-sheet="${i}"] [data-measure="slot-content"]`)).join("");
  const out = await o.engine.print({ html: documentHtml(css, sheets), sheets: sheets.length, page: PRINT_PAGE, scale: IMAGE_SCALE });
  return { pdf: out.pdf, images: out.images.map((x) => x.png) };
}

async function putAll(files: WorkbookFile[], store: WorkbookFiles): Promise<void> {
  const tried: string[] = [];
  try {
    for (const file of files) {
      tried.push(file.path);
      await store.put(file);
    }
  } catch (e) {
    await store.remove(tried);
    throw e;
  }
}

export async function saveRenderedWorkbook(
  rendered: Extract<RenderResult, { status: "rendered" }>, o: { files: WorkbookFiles; store: WorkbookStore },
): Promise<WorkbookWrite> {
  await putAll(rendered.files, o.files);
  const result = await o.store.write(rendered.workbook);
  if (result.status === "refused") await o.files.remove(rendered.files.map((f) => f.path));
  return result;
}

const filesOf = (w: Pick<Workbook, "pdfPath" | "pages">) =>
  [w.pdfPath, ...w.pages.map((p) => p.image?.path ?? null)].filter((p): p is string => p !== null);

export async function replaceRendering(
  rendered: Extract<RenderResult, { status: "rendered" }>, o: { files: WorkbookFiles; store: WorkbookStore; previous: Workbook },
): Promise<WorkbookWrite> {
  const w = rendered.workbook;
  const fresh = rendered.files.map((f) => f.path);
  const old = filesOf(o.previous).filter((p) => !fresh.includes(p));
  const rendering: WorkbookRendering = {
    workbookId: w.id,
    pdfPath: w.pdfPath!,
    pdfSha256: w.pdfSha256 ?? null,
    pages: w.pages.map((p) => ({
      number: p.number, image: p.image!, printContract: p.printContract ?? null,
      questions: p.questions.map((q) => ({ number: q.number, box: q.box, regions: q.regions ?? null })),
    })),
  };
  await putAll(rendered.files, o.files);
  let result: WorkbookWrite;
  try {
    result = await o.store.saveRendering(rendering);
  } catch (e) {
    if ((await o.store.workbook(w.id).catch(() => null))?.pdfPath !== rendering.pdfPath) throw e;
    await o.files.remove(old);
    return { status: "written", workbookId: w.id };
  }
  await o.files.remove(result.status === "written" ? old : fresh);
  return result;
}
