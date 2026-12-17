import type { WorkbookContentRules } from "../workbook-v2/checks/content-rules";
import type { ApprovedQuestion, CompiledComposition } from "./approved-composition";
import type { EarlierSheetRepeat } from "../workbook-v2/checks/earlier-sheet-repeats";
import type { Side } from "../workbook-v2/contract";
import type { DayPlan, Volume } from "../workbook-v2/assemble/physical-schedule";
// The seams of the v2 book job (UNI-141, docs/workbook-v2-engine.md "Publishing"): the store of allocations and books, and
// the file store. Each has a memory adapter (memory-store.ts) and a Supabase adapter (supabase-store.ts), and both pass the
// tests of publish-store.test.ts. The engine (src/lib/workbook-v2) knows none of this.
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

/** What a book is asked for: a key the caller keeps for retries, the child, the snapshot and the sheets in order. */
export interface PublishRequest {
  requestKey: string;
  childId: string;
  snapshot: unknown;
  sheets: PlannedBookSheet[];
  volume?: Volume;
  /**
   * Trusted server input in whole sheets per day, in book order. A caller that exposes this choice must record the
   * approver and bind approval to the child and request key before submitting the plan.
   */
  dayPlan?: DayPlan;
  /** Required rounded daily average for an explicit plan. Fixed-pace requests may infer it from the first day. */
  pagesPerDay?: number;
  /** Set by the publisher when a book takes a queue that has only repeats left, so it ends the level on its last day. */
  wholeQueue?: true;
  /** The region pack and the interest of the word problems; the snapshot's defaults when absent. */
  region?: string;
  scenario?: string;
}

export interface ReadPracticeDay { minutes: number; pages: number }

export interface PaceHistory {
  /** Stored paces of issued books, newest first. */
  priorPaces: (number | null)[];
  readDays: ReadPracticeDay[];
}

/** Server-side plan request. The caller supplies the sample minimum, estimator and child's position. */
export interface PacedPublishRequest extends Omit<PublishRequest, "sheets" | "pagesPerDay" | "volume" | "dayPlan"> {
  position: ChildPosition;
  levelConfig: LevelConfig;
  /** The saved parent choice, when the caller has one for this schedule. */
  paceChoice?: PacePreference;
  /** Allows the job to publish a second physical book under a distinct retry key. */
  secondRequestKey?: string;
  minimumReadDays: number;
  /** If no permitted pace fits this estimate, the job returns invalid before it reserves a book. */
  estimateMinutesPerPage: (days: readonly ReadPracticeDay[]) => number;
}

/** The book request of the engine, with the ids and QR texts that the allocation made. Plain JSON. */
export interface BookInputJson {
  contentRules?: WorkbookContentRules;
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

/** Authorization of one preplanned request, separate from its engine input hash. */
export interface ApprovalBinding {
  id: string;
  approvedBy: string;
  release: FrozenReleasePin;
  digest: string;
  issue: { id: string; authorizedBy: string };
  composition?: CompiledComposition;
  repeatApproval?: { digest: string; occurrences: readonly EarlierSheetRepeat[] };
}

/** New composed reservations keep only the ordered pairs' hash. The saved input keeps the full binding. */
export type ReferencedApprovalBinding = Omit<ApprovalBinding, "composition"> & {
  composition: Omit<CompiledComposition, "pairs"> & { pairsSha256: string };
};
export type AllocationApprovalBinding = ApprovalBinding | ReferencedApprovalBinding;

/** What an allocation saves before the build, so that a retry builds the same book. */
export interface AllocationRecord {
  format: 1;
  /** Version of the issued books used by this plan and SHA-256 of the saved input bytes. */
  historyVersion?: string;
  /** Absent on the first compact input format. */
  historyFormat?: 2;
  inputDigest?: string;
  approval?: AllocationApprovalBinding;
  snapshotId: string;
  snapshotHash: string;
  /** The number of a numbered level; empty for Calc 1 and Calc 2, which have no number. */
  levels: number[];
  /** The name of a level that has no number (Calc 1, Calc 2). Absent for a numbered level, whose name is its number. */
  levelName?: string;
  volume?: Volume;
  pagesPerDay: number;
  book: BookInputJson;
  /** The book uses its family's region, pinned at allocation. */
  regionFromFamily?: true;
  /** Absent on allocations saved before the level limit. */
  maxItems?: number;
  itemCount?: number;
  /** The day of each sheet, in book order. */
  days: number[];
  /** One queue reason per sheet, in book order. Absent on allocations saved before queue reasons. */
  reasons?: QueueReason[];
  /** The inputs of the planning request, before the job reads time logs. Absent on preplanned requests. */
  paceRequestHash?: string;
  /** The QR token of each page, in page order (the front, then the back of each sheet). */
  qrTokens: string[];
}

export interface AllocationCandidate {
  childId: string;
  workbookId: string;
  requestKey: string;
  inputHash: string;
  inputPath: string;
  /** ISO time. */
  allocatedAt: string;
  allocation: AllocationRecord;
}

export interface Allocation extends AllocationCandidate { parentId: string; workbookNumber: number }

export type AllocateResult = ({ status: "allocated" | "existing" } & Allocation) | { status: "refused"; reason: string };

/** Both volumes of a split book are reserved together, or neither is. A first key that is reserved already comes back alone. */
export type AllocatePairResult =
  | { status: "allocated"; first: Allocation; second: Allocation }
  | { status: "existing"; first: Allocation }
  | { status: "refused"; reason: string };

/**
 * A child's family for the job: "test" is a family in the v2 group (public.is_v2_family: a test family, or one on the v2
 * list, UNI-408), which may get v2 books; "not-test" is any other family, which gets none. The names predate the list.
 */
export type FamilyCheck = { status: "test"; parentId: string; region?: "CA" | "US" } | { status: "not-test" } | { status: "unknown-child" };

export interface PublishedRef { workbookId: string; printedRevision: string | null }

export type PublishResult = ({ status: "published" | "existing" } & PublishedRef) | { status: "refused"; reason: string };

/** Exact reservation and saved bytes for a completed-only publisher RPC call. */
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
  /** The numbers of the question, as the engine made them (BookItem.question). */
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

/** One whole book for publish_v2_workbook: every row, written in one transaction. */
export interface PublishPayload {
  schemaVersion: number;
  workbook: {
    id: string;
    childId: string;
    number: number;
    /** The number of a numbered level; empty for Calc 1 and Calc 2 (workbooks.levels). */
    levels: number[];
    /** The snapshot's level name, such as "7" or "Calc 1" (workbooks.level_name). */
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

/** A stored v2 book's identity, for replay. */
export interface StoredV2Book {
  workbookId: string;
  inputHash: string;
  inputPath: string;
  engineVersion: string;
  rendererVersion: string;
  fontHashes: Record<string, string>;
  pdfSha256: string | null;
  pages: { number: number; imageSha256: string | null }[];
}

export interface V2PublishStore {
  family(childId: string): Promise<FamilyCheck>;
  /** Time and printed practice pages of the child's previously issued books. A read failure throws. */
  paceHistory(childId: string, parentId: string): Promise<PaceHistory>;
  /** The child's published v2 answer rows, in book and page order. */
  history(childId: string, parentId: string, scope?: HistoryScope): Promise<IssuedHistory>;
  historyVersion(childId: string, parentId: string): Promise<string>;
  /** Saves the candidate, or gives back the allocation that its request key or input hash already has. */
  allocate(candidate: AllocationCandidate): Promise<AllocateResult>;
  /** Reserves two new volumes of one book in one transaction. A refusal of either volume saves neither. */
  allocatePair(first: AllocationCandidate, second: AllocationCandidate): Promise<AllocatePairResult>;
  /** Reads a previous request for this family without reserving a new book. */
  findAllocation(requestKey: string, childId: string, parentId: string): Promise<Allocation | null>;
  /** The published book with this input hash, or null. */
  findByInputHash(inputHash: string): Promise<PublishedRef | null>;
  /** Writes every row of the book, or nothing; the same input hash again writes nothing and gives back the book. */
  publish(payload: PublishPayload): Promise<PublishResult>;
  /** Rechecks completion and current authority under the publish locks without writing workbook rows. */
  confirmApproved(payload: ApprovedCompletion): Promise<PublishResult>;
  /** A v2 book's identity and fingerprints, or null. */
  storedBook(workbookId: string): Promise<StoredV2Book | null>;
}

export type V2FileType = "application/pdf" | "image/png" | "application/json";
export interface V2File { path: string; contentType: V2FileType; bytes: Uint8Array }

/** The workbook bucket. A path is named by the hash of its content, so a path that exists already holds the same bytes. */
export interface V2Storage {
  /** "existing" when the path is taken: that counts as stored. */
  put(file: V2File): Promise<"stored" | "existing">;
  get(path: string): Promise<Uint8Array | null>;
}

/** Which generator made a workbook (workbooks.generator). */
export const WORKBOOK_GENERATORS = ["v1", "v2"] as const;
export type WorkbookGenerator = (typeof WORKBOOK_GENERATORS)[number];
/** How far the time log of a day is read (workbook_time_logs.reading_state): not yet, read, left blank, or not readable. */
export const TIME_LOG_READING_STATES = ["pending", "read", "blank", "unclear"] as const;
export type TimeLogReadingState = (typeof TIME_LOG_READING_STATES)[number];
