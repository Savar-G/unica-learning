import {
  checkQuestionPackage,
  type PackageCheck,
  type QuestionLookup,
  type QuestionPackage,
  type WorkbookQuestionRef,
} from "@/lib/question-package";
import { isUuid } from "@/lib/uuid";
import { upgradedFractionPackage } from "@/lib/workbook-v2-publish/fraction-copy";
import {
  isPrintedRevision,
  isSha256,
  manifestProblem,
  printContractProblem,
  printedRevision,
  regionsProblem,
  storedRegions,
  storedTeaching,
  teachingProblem,
  type PagePrintContract,
  type PrintedRegion,
  type ScanManifest,
  type TeachingContext,
} from "@/lib/workbook-print-contract";

export { isUuid };
export const WORKBOOK_FILES_BUCKET = "workbook-pages";

export interface WorkbookFile {
  path: string;
  contentType: "application/pdf" | "image/png";
  bytes: Uint8Array;
}

export interface WorkbookFiles {
  put(file: WorkbookFile): Promise<void>;
  remove(paths: string[]): Promise<void>;
}

export type WorkbookStatus = "draft" | "approved" | "printed" | "shipped" | "voided";

export type OpenWorkbookStatus = Exclude<WorkbookStatus, "voided">;

export interface PageImage {
  path: string;
  width: number;
  height: number;
}

export interface QuestionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface QuestionInput {
  number: number;
  box: QuestionBox;
  package: QuestionPackage;
  regions?: PrintedRegion[] | null;
  teaching?: TeachingContext | null;
}

export interface PageInput {
  number: number;
  dayLabel: string | null;
  type: string;
  image: PageImage | null;
  qrToken: string;
  questions: QuestionInput[];
  printContract?: PagePrintContract | null;
}

export interface WorkbookInput {
  id: string;
  childId: string;
  number: number;
  levels: number[];
  pdfPath: string | null;
  profileBuild: string | null;
  pages: PageInput[];
  pdfSha256?: string | null;
  printManifest?: ScanManifest | null;
  printedRevision?: string | null;
}

export interface RenderedPage {
  number: number;
  image: PageImage;
  questions: { number: number; box: QuestionBox; regions?: PrintedRegion[] | null }[];
  printContract?: PagePrintContract | null;
}

export interface WorkbookRendering {
  workbookId: string;
  pdfPath: string;
  pdfSha256?: string | null;
  pages: RenderedPage[];
}

export type WorkbookWrite = { status: "written"; workbookId: string } | { status: "refused"; reason: string };

export interface WorkbookQuestion {
  number: number;
  box: QuestionBox;
  content: Exclude<QuestionLookup, { status: "not-found" }>;
  regions: PrintedRegion[] | null;
  teaching: TeachingContext | null;
}

export interface WorkbookPage {
  number: number;
  dayLabel: string | null;
  type: string;
  image: PageImage | null;
  qrToken: string;
  questions: WorkbookQuestion[];
  printContract: PagePrintContract | null;
}

export interface WorkbookSummary {
  id: string;
  parentId: string;
  childId: string;
  number: number;
  levels: number[];
  levelName?: string;
  generator?: "v2";
  status: WorkbookStatus;
  pdfPath: string | null;
  profileBuild: string | null;
  createdAt: string;
  approvedAt: string | null;
  printedAt: string | null;
  shippedAt: string | null;
  voidedAt?: string | null;
}

export const workbookLevelsText = (w: Pick<WorkbookSummary, "levels" | "levelName">): string =>
  w.levels.length ? w.levels.map((l) => `U${l}`).join(", ") : w.levelName ?? "";

export interface Workbook extends WorkbookSummary {
  pages: WorkbookPage[];
  pdfSha256: string | null;
  printManifest: ScanManifest | null;
  printedRevision: string | null;
}

export type WorkbookShipment = Pick<WorkbookSummary, "parentId" | "childId" | "status"> & { workbookId: string };

export interface WorkbookStore {
  write(workbook: WorkbookInput): Promise<WorkbookWrite>;
  saveRendering(rendering: WorkbookRendering): Promise<WorkbookWrite>;
  workbook(id: string): Promise<Workbook | null>;
  shipment(key: Omit<WorkbookShipment, "status">): Promise<WorkbookShipment | null>;
  childWorkbooks(childId: string): Promise<WorkbookSummary[]>;
  page(workbookId: string, pageNumber: number): Promise<WorkbookPage | null>;
  pageIndex(workbookId: string): Promise<{ number: number; questions: number }[]>;
  question(ref: WorkbookQuestionRef): Promise<QuestionLookup>;
  pageByToken(token: string): Promise<{ workbook: WorkbookSummary; page: number } | null>;
}

const QR_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const FILE_NAME = /^[A-Za-z0-9._-]{1,100}$/;

const MAX_QUESTIONS = 1000;

export const isQrToken = (v: unknown): v is string => typeof v === "string" && QR_TOKEN.test(v);
const isWhole = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;

function pathProblem(path: unknown, workbookId: string): string | null {
  if (typeof path !== "string" || path.length > 200) return "a file path is not text of up to 200 characters";
  const [parent, workbook, name, ...rest] = path.split("/");
  if (!isUuid(parent) || workbook !== workbookId || !FILE_NAME.test(name ?? "") || rest.length > 0 || name === "." || name === "..") {
    return "a file is not in the workbook's folder";
  }
  return null;
}

const boxInside = (b: QuestionBox, image: PageImage) =>
  [b.x, b.y].every((n) => isWhole(n, 0)) && [b.width, b.height].every((n) => isWhole(n, 1)) && b.x + b.width <= image.width && b.y + b.height <= image.height;

const stores = (check: PackageCheck): check is Extract<PackageCheck, { status: "checked" | "not-checked" }> =>
  check.status === "checked" || check.status === "not-checked";

export function workbookProblem(w: WorkbookInput, { maxQuestions = MAX_QUESTIONS }: { maxQuestions?: number } = {}): string | null {
  if (!isUuid(w.id)) return "the workbook id is not a UUID";
  if (!isUuid(w.childId)) return "the child id is not a UUID";
  if (!isWhole(w.number, 1, 1000)) return "the workbook number is not from 1 to 1000";
  if (!Array.isArray(w.levels) || w.levels.length === 0 || !w.levels.every((l) => isWhole(l, 1, 30)) || new Set(w.levels).size !== w.levels.length) {
    return "the levels are not a list of different levels from U1 to U30";
  }
  if (w.pdfPath !== null) {
    const problem = pathProblem(w.pdfPath, w.id);
    if (problem) return problem;
  }
  if (w.profileBuild !== null && !isText(w.profileBuild, 100)) return "the profile build is not text of up to 100 characters";
  if (!Array.isArray(w.pages) || w.pages.length === 0) return "the workbook has no pages";
  if (w.pages.length > 500) return "the workbook has more than 500 pages";
  if (w.pages.reduce((n, p) => n + (Array.isArray(p.questions) ? p.questions.length : 0), 0) > maxQuestions) {
    return `the workbook has more than ${maxQuestions} questions`;
  }

  const pageNumbers = new Set<number>();
  const tokens = new Set<string>();
  const keys = new Set<string>();
  for (const p of w.pages) {
    if (!isWhole(p.number, 1, 1000)) return "a page number is not from 1 to 1000";
    if (pageNumbers.has(p.number)) return `page number ${p.number} is used twice`;
    pageNumbers.add(p.number);
    const at = `page ${p.number}`;
    if (!isText(p.type, 40)) return `${at}: the page type is not text of up to 40 characters`;
    if (p.dayLabel !== null && !isText(p.dayLabel, 40)) return `${at}: the day label is not text of up to 40 characters`;
    if (typeof p.qrToken !== "string" || !QR_TOKEN.test(p.qrToken)) return `${at}: the QR token is not 16 to 64 letters, digits, - or _`;
    if (tokens.has(p.qrToken)) return "a QR token is used twice";
    tokens.add(p.qrToken);
    if (p.image !== null) {
      const problem = pathProblem(p.image.path, w.id);
      if (problem) return problem;
      if (!isWhole(p.image.width, 1, 10000) || !isWhole(p.image.height, 1, 10000)) return `${at}: the image size is not 1 to 10000 pixels`;
    }
    if (!Array.isArray(p.questions)) return `${at}: the questions are not a list`;
    if (p.questions.length > 0 && p.image === null) return `${at} has questions but no image`;
    if (p.printContract) {
      const problem = printContractProblem(p.printContract, { workbookId: w.id, page: p.number, image: p.image });
      if (problem) return `${at}: ${problem}`;
    }

    const questionNumbers = new Set<number>();
    for (const q of p.questions) {
      if (!isWhole(q.number, 1, 1000)) return `${at}: a question number is not from 1 to 1000`;
      if (questionNumbers.has(q.number)) return `question number ${q.number} is used twice on ${at}`;
      questionNumbers.add(q.number);
      const where = `${at}, question ${q.number}`;
      if (!q.box || !boxInside(q.box, p.image!)) return `${where}: the box is not inside the page image`;
      if (q.regions) {
        const problem = regionsProblem(q.regions, p.image);
        if (problem) return `${where}: ${problem}`;
      }
      if (q.teaching) {
        const problem = teachingProblem(q.teaching);
        if (problem) return `${where}: ${problem}`;
      }
      const check = checkQuestionPackage(q.package);
      if (!stores(check)) return `${where}: ${check.reason}`;
      const ref = check.package.ref;
      if (ref.source !== "workbook" || ref.workbookId !== w.id || ref.page !== p.number || ref.question !== q.number) {
        return `${where}: the package ${refText(ref, w.id)}`;
      }
      if (check.package.id.length > 200) return `${where}: the package id is longer than 200 characters`;
      if (keys.has(check.package.id)) return `a question id is used twice (${check.package.id})`;
      keys.add(check.package.id);
    }
  }
  if (w.pdfSha256 != null && (!isSha256(w.pdfSha256) || w.pdfPath === null)) return "the PDF's fingerprint is not a SHA-256 of a stored PDF";
  if (w.printManifest) {
    const problem = manifestProblem(w.printManifest, w.pages);
    if (problem) return problem;
  }
  if (w.printedRevision != null && (!isPrintedRevision(w.printedRevision) || w.printedRevision !== printedRevision(w))) {
    return "the printed revision is not this workbook's";
  }
  return null;
}

export function renderingProblem(r: WorkbookRendering): string | null {
  if (!isUuid(r.workbookId)) return "the workbook id is not a UUID";
  const pdf = pathProblem(r.pdfPath, r.workbookId);
  if (pdf) return pdf;
  if (!Array.isArray(r.pages) || r.pages.length === 0 || r.pages.length > 500) return "the rendering does not have 1 to 500 pages";
  if (r.pdfSha256 != null && !isSha256(r.pdfSha256)) return "the PDF's fingerprint is not a SHA-256";
  const pageNumbers = new Set<number>();
  for (const p of r.pages) {
    if (!isWhole(p.number, 1, 1000) || pageNumbers.has(p.number)) return "a page number is not from 1 to 1000 or is used twice";
    pageNumbers.add(p.number);
    const at = `page ${p.number}`;
    const image = pathProblem(p.image?.path, r.workbookId);
    if (image) return image;
    if (!isWhole(p.image.width, 1, 10000) || !isWhole(p.image.height, 1, 10000)) return `${at}: the image size is not 1 to 10000 pixels`;
    if (!Array.isArray(p.questions) || p.questions.length > MAX_QUESTIONS) return `${at}: the questions are not a list`;
    if (p.printContract) {
      const problem = printContractProblem(p.printContract, { workbookId: r.workbookId, page: p.number, image: p.image });
      if (problem) return `${at}: ${problem}`;
    }
    const questionNumbers = new Set<number>();
    for (const q of p.questions) {
      if (!isWhole(q.number, 1, 1000) || questionNumbers.has(q.number)) return `${at}: a question number is not from 1 to 1000 or is used twice`;
      questionNumbers.add(q.number);
      if (!q.box || !boxInside(q.box, p.image)) return `${at}, question ${q.number}: the box is not inside the page image`;
      if (q.regions) {
        const problem = regionsProblem(q.regions, p.image);
        if (problem) return `${at}, question ${q.number}: ${problem}`;
      }
    }
  }
  return null;
}

function refText(ref: QuestionPackage["ref"], workbookId: string): string {
  if (ref.source !== "workbook") return "names an assessment question";
  return ref.workbookId === workbookId ? `names page ${ref.page}, question ${ref.question}` : "names another workbook";
}

export interface StoredQuestion {
  number: number;
  box: QuestionBox;
  schemaVersion: number;
  package: unknown;
  regions?: unknown;
  teaching?: unknown;
}

export function storedContent(stored: StoredQuestion | Pick<StoredQuestion, "schemaVersion" | "package">, at: WorkbookQuestionRef): WorkbookQuestion["content"] {
  const unavailable = (detail: string) => ({ status: "unavailable" as const, reason: "invalid-package" as const, detail });
  const check = checkQuestionPackage(stored.package, stored.schemaVersion);
  if (!stores(check)) return unavailable(check.reason);
  const ref = check.package.ref;
  if (ref.source !== "workbook" || ref.workbookId !== at.workbookId || ref.page !== at.page || ref.question !== at.question) {
    return unavailable(`the stored package ${refText(ref, at.workbookId)}`);
  }
  const upgraded = check.status === "not-checked" ? upgradedFractionPackage(check.package) : null;
  return { status: "found", package: upgraded ?? check.package };
}

export function storedQuestion(stored: StoredQuestion, at: WorkbookQuestionRef, image: { width: number; height: number } | null = null): WorkbookQuestion {
  return {
    number: stored.number, box: stored.box, content: storedContent(stored, at),
    regions: stored.regions == null ? null : storedRegions(stored.regions, image),
    teaching: stored.teaching == null ? null : storedTeaching(stored.teaching),
  };
}
