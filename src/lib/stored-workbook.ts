import type { QuestionPackage } from "./question-package";
import type { PageInput, QuestionInput, RenderedPage, WorkbookInput } from "./workbook-content";
import type { BuiltQuestion, ItemPlan, QuestionCheck } from "./workbook-item-data";
import type { Intro, Omission, PageContent, SlotName } from "./workbook-page-content";
import type { PageGateMark } from "./workbook-page-gates";
import type { PageType, PartKind } from "./workbook-plan-data";
import type { StepDeclaration, StepReference } from "./workbook-print-contract";
import type { QuestionGateMark } from "./workbook-run-gates";

/** A fit problem on a page: the question, or null for the page. */
export interface FitProblem {
  /**
   * "fullness": the page has room left; "layout": a layout check of the template (spacing, alignment, clipped text),
   * which more or fewer questions do not mend: the loops below leave the page as it is and report it.
   */
  kind?: "fullness" | "layout";
  question: number | null;
  reason: string;
}

/** The pages of a book that are not day pages. */
export const BOOK_PAGE_TYPES = ["cover", "how-plan", "back-cover", "blank"] as const;

export type BookPageType = (typeof BOOK_PAGE_TYPES)[number];

export interface StoredQuestion {
  /** From 1; restarts on each page. */
  number: number;
  /** The plan's slot: "<part index>.<item index>", both from 1. */
  slot: string;
  /** The part of the day it fills. */
  part: PartKind;
  /** The template slot it sits in ("now-you", "word-problems"), when the book is laid out for the templates (#363). */
  place?: SlotName;
  check: QuestionCheck;
  /**
   * Its AI attempts: 1, then one more for each reason it was written again: a failed check, and a page that did not
   * fit. Never more than 3.
   */
  attempts: 1 | 2 | 3;
  /** Its package; null only when code could build none (the AI wrote nothing usable). */
  package: QuestionPackage | null;
  /** Saved with the question so an edit keeps its approved type and fixed math. */
  itemPlan?: ItemPlan;
  /** Code's tested-step selection, kept with the generated question for the permanent print contract. */
  itemStep?: StepReference | null;
  stepDeclaration?: StepDeclaration;
  itemStepReason?: string | null;
  /** This skill still uses the existing writer until its approved builder exists. */
  existing?: boolean;
  /** The text code wrote for a question with no plan (code's wording of its operation): a story prints it exactly (B1). */
  codeText?: string;
  /** A quality gate that flagged this question, or did not answer. Absent when the gate passed or was not asked. */
  gate?: QuestionGateMark;
}

/** A page's fit (#1248, src/lib/workbook-print-rules.ts): room left on a page with a question is a warning. */
export type PageFit = { status: "fits"; warnings?: FitProblem[] } | { status: "failed"; problems: FitProblem[] } | { status: "not-needed" };

export interface StoredPage {
  /** From 1 at the cover; runs through the whole book. */
  number: number;
  type: PageType | BookPageType;
  /** "Day 3" on a day page; else null. */
  dayLabel: string | null;
  /** 1 to 10 on a day page; else null. */
  day: number | null;
  /** The page of the day, from 1; else null. */
  pageOfDay: number | null;
  qrToken: string;
  fit: PageFit;
  /**
   * 1, or 2 when the page was written again after a failed fit check (some question had an attempt left); 0 for a page
   * with no AI content.
   */
  attempts: 0 | 1 | 2;
  questions: StoredQuestion[];
  /**
   * What the template lays out (#363): the header, the slots with their question numbers, the panels and pictures.
   * Set on every page when the book is laid out for the templates (GenerateInput.book); else absent.
   */
  content?: PageContent;
  /** Checked examples stay with the page through whole-book repairs and recovery. */
  panelExamples?: (QuestionPackage | null)[];
  /**
   * Planned items the page has no room for, with why: from the layout (pageSlots), and the questions the fit check left
   * out (`leftOut`); only on a day page that leaves some out.
   */
  omissions?: Omission[];
  /** Questions left out because the page had no room for them after its shorter rewrite, in the order they went. */
  leftOut?: LeftOut[];
  /**
   * The shared capacity budget, fixed before any writer call; with each slot's steps (#489, "<skill>#<step>"): the
   * page's step, or the steps its review part draws from. A question filled from a template belongs to one of them.
   */
  expected?: { slot: string; part: PartKind; place: SlotName | null; steps?: string[]; bounds?: { min: number; max: number } }[];
}

/** A question the page left out to fit: its slot, part, text and the fit problem that named it. */
export interface LeftOut {
  slot: string;
  part: PartKind;
  text: string | null;
  reason: string;
}

export interface StoredWorkbook {
  id: string;
  childId: string;
  /** The workbook's place in the child's sequence, from 1. */
  number: number;
  levels: number[];
  profileBuild: string | null;
  /** The AI model id. */
  model: string;
  pages: StoredPage[];
  quality?: BookQuality;
  counts: { pages: number; questions: number; checked: number; notChecked: number; failed: number; failedPages: number };
  /** The run stopped asking quality gates after too many errored requests. */
  gatesUnavailable?: boolean;
}

/**
 * The shape version of a stored StoredWorkbook. Raise it when the shape changes. Version 2 (#380): a question may
 * have 3 attempts, a page may have `leftOut`, and a package may hold the missing-addend kind (count-up steps), which
 * code before it cannot compute. A version 1 draft is a version 2 draft too, so both are read.
 */
export const STORED_DRAFT_VERSION = 2;

/** The stored shape versions this code reads. */
export const READABLE_DRAFT_VERSIONS: readonly number[] = [1, 2];

/** What one AI call of a page asked (R379-8-2): its name, and the slots and panels it covered, in order. */
export interface CallAsk {
  name: string;
  slots: string[];
  panels: string[];
}

/**
 * One AI call of a day page as it came back (#312, R379-7-1): what it asked (`ask`), its questions and worked examples
 * built and checked by code, before the solve check (R379-8-1: the solve checks are kept one by one, see CallStore),
 * the slots and panels it did not ask (refused), and the attempts each slot and panel it counted had used once counted.
 * Holds only what the AI wrote and code built from it: the AI is never told the child's name (pageRequest), so no call
 * holds it.
 */
export interface StoredCall {
  ask: CallAsk;
  built: BuiltQuestion[];
  examples: BuiltQuestion[];
  refused: string[];
  tries: Record<string, number>;
}

export interface BookIssue {
  page: number; kind: "repeat" | "progress" | "variety" | "time" | "coverage" | "challenge" | "step" | "range" | "intro"; reason: string;
  /** An intro issue: the strips to print above this block of the page (workbook-taught.ts). */
  fix?: { block: number; intro: Intro[]; drop?: string[] };
}

export interface DayQuality { day: number; minutes: number; formats: number; largestNumber: number; requiredMinutes?: number; requiredTimeTarget?: number }

export interface BookQuality {
  /**
   * #489: the average step rank of each day's step template questions (the progression check: the last day above the
   * first), and where the book's questions come from: step templates, #482's hand-built builders, the existing writer.
   */
  steps?: { day: number; average: number }[];
  sources?: { template: number; handBuilt: number; existing: number; total: number };
  /** Extra practice questions that ask a task of the book once more (the U4 to U9 rule, D-226). */
  extraRepeats?: number;
  failedRate: number;
  dropped: number;
  days: DayQuality[];
  issues: BookIssue[];
  ready: boolean;
}

/**
 * A draft revision's rendering: the PDF of the pages that rendered, and each page's image with its question boxes. A
 * page that did not render has a proof image (`proof`): its failure marked on it, no boxes, never printed. Each rendered
 * page keeps its print contract and each question its regions (#536); `contractProblem` says why a page has no contract.
 * A revision stored before #536 has none of these.
 */
export interface DraftRendering {
  pdfPath: string | null;
  pdfSha256?: string | null;
  pages: (RenderedPage & { proof?: boolean; contractProblem?: string | null; layoutGate?: PageGateMark })[];
}

/** A question to render: its number on the page and its package; the renderer measures its box. */
export type DraftQuestion = Omit<QuestionInput, "box">;

/**
 * A page to render: the renderer makes its image. `content` is what the page's named slots hold (titles, worked
 * examples, which questions sit in which slot; src/lib/workbook-page.ts): the template lays it out; it is not stored.
 */
export interface DraftPage extends Omit<PageInput, "image" | "questions"> {
  questions: DraftQuestion[];
  content?: PageContent;
}

/** A workbook to render: its content, with no files or boxes yet. */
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

/** A stored page as the renderer prints it (also the page layout gate set, #859). */
export const draftPage = (p: StoredPage): DraftPage => ({
  number: p.number,
  dayLabel: p.dayLabel,
  type: p.type,
  qrToken: p.qrToken,
  questions: p.questions.flatMap((q) => (q.package ? [{ number: q.number, package: q.package }] : [])),
  content: p.content,
});
