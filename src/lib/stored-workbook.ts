import type { QuestionPackage } from "./question-package";
import type { PageInput, QuestionInput, RenderedPage, WorkbookInput } from "./workbook-content";
import type { BuiltQuestion, ItemPlan, QuestionCheck } from "./workbook-item-data";
import type { Intro, Omission, PageContent, SlotName } from "./workbook-page-content";
import type { PageGateMark } from "./workbook-page-gates";
import type { PageType, PartKind } from "./workbook-plan-data";
import type { StepDeclaration, StepReference } from "./workbook-print-contract";
import type { QuestionGateMark } from "./workbook-run-gates";

export interface FitProblem {
  kind?: "fullness" | "layout";
  question: number | null;
  reason: string;
}

export const BOOK_PAGE_TYPES = ["cover", "how-plan", "back-cover", "blank"] as const;

export type BookPageType = (typeof BOOK_PAGE_TYPES)[number];

export interface StoredQuestion {
  number: number;
  slot: string;
  part: PartKind;
  place?: SlotName;
  check: QuestionCheck;
  attempts: 1 | 2 | 3;
  package: QuestionPackage | null;
  itemPlan?: ItemPlan;
  itemStep?: StepReference | null;
  stepDeclaration?: StepDeclaration;
  itemStepReason?: string | null;
  existing?: boolean;
  codeText?: string;
  gate?: QuestionGateMark;
}

export type PageFit = { status: "fits"; warnings?: FitProblem[] } | { status: "failed"; problems: FitProblem[] } | { status: "not-needed" };

export interface StoredPage {
  number: number;
  type: PageType | BookPageType;
  dayLabel: string | null;
  day: number | null;
  pageOfDay: number | null;
  qrToken: string;
  fit: PageFit;
  attempts: 0 | 1 | 2;
  questions: StoredQuestion[];
  content?: PageContent;
  panelExamples?: (QuestionPackage | null)[];
  omissions?: Omission[];
  leftOut?: LeftOut[];
  expected?: { slot: string; part: PartKind; place: SlotName | null; steps?: string[]; bounds?: { min: number; max: number } }[];
}

export interface LeftOut {
  slot: string;
  part: PartKind;
  text: string | null;
  reason: string;
}

export interface StoredWorkbook {
  id: string;
  childId: string;
  number: number;
  levels: number[];
  profileBuild: string | null;
  model: string;
  pages: StoredPage[];
  quality?: BookQuality;
  counts: { pages: number; questions: number; checked: number; notChecked: number; failed: number; failedPages: number };
  gatesUnavailable?: boolean;
}

export const STORED_DRAFT_VERSION = 2;

export const READABLE_DRAFT_VERSIONS: readonly number[] = [1, 2];

export interface CallAsk {
  name: string;
  slots: string[];
  panels: string[];
}

export interface StoredCall {
  ask: CallAsk;
  built: BuiltQuestion[];
  examples: BuiltQuestion[];
  refused: string[];
  tries: Record<string, number>;
}

export interface BookIssue {
  page: number; kind: "repeat" | "progress" | "variety" | "time" | "coverage" | "challenge" | "step" | "range" | "intro"; reason: string;
  fix?: { block: number; intro: Intro[]; drop?: string[] };
}

export interface DayQuality { day: number; minutes: number; formats: number; largestNumber: number; requiredMinutes?: number; requiredTimeTarget?: number }

export interface BookQuality {
  steps?: { day: number; average: number }[];
  sources?: { template: number; handBuilt: number; existing: number; total: number };
  extraRepeats?: number;
  failedRate: number;
  dropped: number;
  days: DayQuality[];
  issues: BookIssue[];
  ready: boolean;
}

export interface DraftRendering {
  pdfPath: string | null;
  pdfSha256?: string | null;
  pages: (RenderedPage & { proof?: boolean; contractProblem?: string | null; layoutGate?: PageGateMark })[];
}

export type DraftQuestion = Omit<QuestionInput, "box">;

export interface DraftPage extends Omit<PageInput, "image" | "questions"> {
  questions: DraftQuestion[];
  content?: PageContent;
}

export interface WorkbookDraft extends Omit<WorkbookInput, "pdfPath" | "pages"> {
  pages: DraftPage[];
}

export interface RenderProblem {
  page: number;
  question: number | null;
  slot?: string;
  reason: string;
  kind?: "layout";
}

export const draftPage = (p: StoredPage): DraftPage => ({
  number: p.number,
  dayLabel: p.dayLabel,
  type: p.type,
  qrToken: p.qrToken,
  questions: p.questions.flatMap((q) => (q.package ? [{ number: q.number, package: q.package }] : [])),
  content: p.content,
});
