import type { ApprovedQuestion, CompiledComposition } from "./approved-composition";
import type { EarlierSheetRepeat } from "../workbook-v2/checks/earlier-sheet-repeats";
import type { Side } from "../workbook-v2/contract";
import type { DayPlan, Volume } from "../workbook-v2/assemble/physical-schedule";
import type { Json } from "@/lib/database.types";
import type { PagePrintContract, PrintedRegion, ScanManifest } from "@/lib/workbook-print-contract";
import type { QuestionBox } from "@/lib/workbook-content";
import type { QuestionPackage } from "@/lib/question-package";
import type { LevelConfig } from "@/lib/workbook-v2/assemble/level-config";
import type { PacePreference } from "@/lib/workbook-v2/assemble/pace-choice";
import type { ChildPosition, QueueReason } from "@/lib/workbook-v2/assemble/position";
import type { HistoryScope, IssuedHistory } from "./printed-history";
import type { BookHistory } from "@/lib/workbook-v2/build/book-history";
import type { AnswerKind, AnswerPart, Step } from "@/lib/workbook-v2/contract";
import type { PlannedBookSheet } from "./full-book";

export interface PublishRequest {
  requestKey: string;
  childId: string;
  snapshot: unknown;
  sheets: PlannedBookSheet[];
  volume?: Volume;
  dayPlan?: DayPlan;
  pagesPerDay?: number;
  region?: string;
  scenario?: string;
}

export interface ReadPracticeDay { minutes: number; pages: number }

export interface PaceHistory {
  priorPaces: (number | null)[];
  readDays: ReadPracticeDay[];
}

export interface PacedPublishRequest extends Omit<PublishRequest, "sheets" | "pagesPerDay" | "volume" | "dayPlan"> {
  position: ChildPosition;
  levelConfig: LevelConfig;
  paceChoice?: PacePreference;
  secondRequestKey?: string;
  minimumReadDays: number;
  estimateMinutesPerPage: (days: readonly ReadPracticeDay[]) => number;
}

export interface BookInputJson {
  pageLayout?: import("../workbook-v2/build/book-input").BookPageLayout;
  bookId: string;
  childId: string;
  sheets: { sheetId: string; attempt: number; startsDay: boolean; qr: { front: string; back: string }; pins?: Record<Side, ApprovedQuestion[]>; practice?: true }[];
  compositionHash?: string;
  dayPlan?: DayPlan;
  region?: string;
  scenario?: string;
  history?: BookHistory;
}

export interface FrozenReleasePin {
  id: string;
  name: string;
  version: number;
  contentHash: string;
  manifestHash: string;
}

export interface ApprovalBinding {
  id: string;
  approvedBy: string;
  release: FrozenReleasePin;
  digest: string;
  issue: { id: string; authorizedBy: string };
  composition?: CompiledComposition;
  repeatApproval?: { digest: string; occurrences: readonly EarlierSheetRepeat[] };
}

export type ReferencedApprovalBinding = Omit<ApprovalBinding, "composition"> & {
  composition: Omit<CompiledComposition, "pairs"> & { pairsSha256: string };
};
export type AllocationApprovalBinding = ApprovalBinding | ReferencedApprovalBinding;

export interface AllocationRecord {
  format: 1;
  historyVersion?: string;
  historyFormat?: 2;
  inputDigest?: string;
  approval?: AllocationApprovalBinding;
  snapshotId: string;
  snapshotHash: string;
  levels: number[];
  levelName?: string;
  volume?: Volume;
  pagesPerDay: number;
  book: BookInputJson;
  regionFromFamily?: true;
  maxItems?: number;
  itemCount?: number;
  days: number[];
  reasons?: QueueReason[];
  paceRequestHash?: string;
  qrTokens: string[];
}

export interface AllocationCandidate {
  childId: string;
  workbookId: string;
  requestKey: string;
  inputHash: string;
  inputPath: string;
  allocatedAt: string;
  allocation: AllocationRecord;
}

export interface Allocation extends AllocationCandidate { parentId: string; workbookNumber: number }

export type AllocateResult = ({ status: "allocated" | "existing" } & Allocation) | { status: "refused"; reason: string };

export type AllocatePairResult =
  | { status: "allocated"; first: Allocation; second: Allocation }
  | { status: "existing"; first: Allocation }
  | { status: "refused"; reason: string };

export type FamilyCheck = { status: "test"; parentId: string; region?: "CA" | "US" } | { status: "not-test" } | { status: "unknown-child" };

export interface PublishedRef { workbookId: string; printedRevision: string | null }

export type PublishResult = ({ status: "published" | "existing" } & PublishedRef) | { status: "refused"; reason: string };

export interface ApprovedCompletion {
  workbook: Pick<PublishPayload["workbook"], "id" | "childId" | "number" | "inputHash" | "inputPath" | "bankSnapshotId" | "bankSnapshotHash">;
  confirmApproved: { parentId: string; requestKey: string; inputDigest: string };
}

export interface PayloadPage {
  number: number;
  dayLabel: string;
  type: "practice";
  image: { path: string; width: number; height: number };
  qrToken: string;
  printContract: PagePrintContract;
}

export interface PayloadQuestion { pageNumber: number; number: number; package: QuestionPackage; box: QuestionBox; regions: PrintedRegion[] }

export interface PayloadItemAnswer {
  pageNumber: number;
  itemId: string;
  questionNumber: number;
  snapshotId: string;
  sheetId: string;
  rowId: string;
  attempt: number;
  questionId: string | null;
  phrasingId: string | null;
  scenarioId: string | null;
  engineVersion: string;
  shape: string;
  shapeVersion: number;
  params: Json;
  prompt: string;
  answerKind: AnswerKind;
  answerValue: string;
  acceptedForms: string[];
  unit: string | null;
  parts: AnswerPart[];
  workedSteps: Step[];
  difficulty: number;
  itemHash: string;
}

export interface PayloadSheet { sheetId: string; attempt: number; day: number; frontPageNumber: number; backPageNumber: number; snapshotId: string; startsDay: boolean; reason?: QueueReason | null }
export interface PayloadTimeLog { day: number; firstSheetId: string; pageNumber: number }

export interface PublishPayload {
  schemaVersion: number;
  workbook: {
    id: string;
    childId: string;
    number: number;
    levels: number[];
    levelName: string;
    pdfPath: string;
    pdfSha256: string;
    printManifest: ScanManifest;
    printedRevision: string;
    bankSnapshotId: string;
    bankSnapshotHash: string;
    engineVersion: string;
    rendererVersion: string;
    fontHashes: Record<string, string>;
    inputHash: string;
    inputPath: string;
    pagesPerDay: number;
  };
  pages: PayloadPage[];
  questions: PayloadQuestion[];
  itemAnswers: PayloadItemAnswer[];
  sheets: PayloadSheet[];
  timeLogs: PayloadTimeLog[];
}

export interface StoredV2Book {
  workbookId: string;
  inputHash: string;
  inputPath: string;
  engineVersion: string;
  rendererVersion: string;
  fontHashes: Record<string, string>;
  pdfSha256: string | null;
  pages: { number: number; imageSha256: string | null; imagePath?: string | null }[];
  issued?: {
    parentId: string; childId: string; number: number; snapshotId: string; snapshotHash: string;
    pdfPath: string | null; printedRevision: string | null; printManifest: ScanManifest | null;
  };
}

export interface V2PublishStore {
  family(childId: string): Promise<FamilyCheck>;
  paceHistory(childId: string, parentId: string): Promise<PaceHistory>;
  history(childId: string, parentId: string, scope?: HistoryScope): Promise<IssuedHistory>;
  historyVersion(childId: string, parentId: string): Promise<string>;
  allocate(candidate: AllocationCandidate): Promise<AllocateResult>;
  allocatePair(first: AllocationCandidate, second: AllocationCandidate): Promise<AllocatePairResult>;
  findAllocation(requestKey: string, childId: string, parentId: string): Promise<Allocation | null>;
  findByInputHash(inputHash: string): Promise<PublishedRef | null>;
  publish(payload: PublishPayload): Promise<PublishResult>;
  confirmApproved(payload: ApprovedCompletion): Promise<PublishResult>;
  storedBook(workbookId: string): Promise<StoredV2Book | null>;
}

export type V2FileType = "application/pdf" | "image/png" | "application/json";
export interface V2File { path: string; contentType: V2FileType; bytes: Uint8Array }

export interface V2Storage {
  put(file: V2File): Promise<"stored" | "existing">;
  get(path: string): Promise<Uint8Array | null>;
}

export const WORKBOOK_GENERATORS = ["v1", "v2"] as const;
export type WorkbookGenerator = (typeof WORKBOOK_GENERATORS)[number];
export const TIME_LOG_READING_STATES = ["pending", "read", "blank", "unclear"] as const;
export type TimeLogReadingState = (typeof TIME_LOG_READING_STATES)[number];
