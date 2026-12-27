import type { CurriculumId } from "@/lib/signup";
import type { StoredWork } from "@/lib/strokes";
import type { Certainty } from "./certainty";
import type { Pace } from "./rushing";
import type { FactsResult } from "./facts";
import type { Flag } from "./flags";
import type { MisconceptionId } from "./misconceptions";
import type { Rng } from "./rng";

export type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

export type Grade = Level;

export type Province = CurriculumId;
export type TaggedProvince = Exclude<Province, "other">;

export type Strand = "N" | "O" | "F" | "A" | "MG" | "DP";
export type ReportedStrand = "number" | "fractions" | "algebra" | "shapes";

export type Wording = "word-problem" | "bare-number";

export type AnswerFormat = "choice" | "number";

export type ProvinceGrades = { BC: Level } & Partial<Record<Exclude<TaggedProvince, "BC">, Level>>;

export interface CodedWrong {
  value: string;
  misconception: MisconceptionId;
}

export interface Filled {
  values: Record<string, number>;
  prompt: string;
  readAloud: string;
  answer: string;
  wrong: CodedWrong[];
  say?: Record<string, string>;
  figure?: Figure;
}

export interface BarFigure {
  kind: "bars";
  bars: { label: string; value: number }[];
}

export type Figure = BarFigure;

export interface Template {
  id: string;
  strand: Strand;
  grades: ProvinceGrades;
  format: AnswerFormat;
  whiteboard: boolean;
  standard: string;
  fill(rng: Rng): Filled;
}

export interface Question {
  id: string;
  templateId: string;
  level: Level;
  strand: Strand;
  format: AnswerFormat;
  whiteboard: boolean;
  showWork?: boolean;
  prompt: string;
  readAloud: string;
  choices?: string[];
  say?: Record<string, string>;
  figure?: Figure;
  values: Record<string, number>;
  answer: string;
  wrong: CodedWrong[];
}

export type PublicQuestion = Pick<Question, "id" | "level" | "strand" | "format" | "whiteboard" | "prompt" | "readAloud" | "choices" | "say" | "figure"> & {
  showWork: boolean;
};

export type TestStep =
  | {
      status: "question";
      question: PublicQuestion;
      number: number;
      total: number;
      breakAfter: number;
      secondBreakAfter?: number;
      takeYourTime: boolean;
      stage3After?: number;
      block?: { number: number; first: number; end: number };
      answered?: AnsweredQuestion[];
    }
  | {
      status: "check";
      section: "stage1" | "stage2" | "stage3" | `block-${number}`;
      numbers: number[];
      total: number;
      breakAfter: number;
      answered?: AnsweredQuestion[];
    }
  | { status: "complete"; total: number; sufficientEvidence?: boolean };

export interface AnsweredQuestion {
  number: number;
  question: PublicQuestion;
  response: string;
  work?: StoredWork;
}

export interface ChildProfile {
  grade: Grade;
  province: Province;
}

export type Route = "up" | "stay" | "down";

export type Difficulty = "easy" | "medium" | "hard";

export type Stage3Direction = "up" | "down";

export type Stage3Route = Stage3Direction | "none";

export interface Answer {
  questionId: string;
  response: string;
  timeMs: number;
  correct: boolean;
  misconception: MisconceptionId | null;
}

export type AssignedBlocks = Pick<AdaptiveTest, "version" | "blocks" | "locked" | "complete" | "sufficientEvidence">;

export interface Session<A extends AssignedBlocks = AdaptiveTest> {
  profile: ChildProfile;
  seed: number;
  stage1: Question[];
  stage2: Record<Route, Question[]>;
  stage3?: Record<Stage3Direction, Question[]>;
  route: Route | null;
  stage3Route?: Stage3Route | null;
  answers: Answer[];
  adaptive?: A;
}

export type StoredTest<A extends AssignedBlocks = AdaptiveTest> = Pick<Session<A>, "profile" | "seed" | "stage1" | "stage2" | "stage3" | "adaptive">;
export type QuestionSession = Session<AssignedBlocks>;

export type StrandStatus = "secure" | "developing" | "needs-attention";

export interface StrandResult {
  strand: ReportedStrand;
  status: StrandStatus;
  correct: number;
  total: number;
  certainty?: Certainty;
}

export interface LevelResult {
  level: Level;
  correct: number;
  total: number;
}

export interface Placement {
  grade: Grade;
  province: Province;
  scoredAgainst: TaggedProvince;
  workingLevel: Level | null;
  adaptiveVersion?: 2;
  workbookStart?: import("@/lib/workbook-v2-from-v1-assessment").V2WorkbookStart;
  mastered?: boolean;
  confidence: "normal" | "low";
  levelCertainty?: Certainty;
  atCeiling: boolean;
  route: Route;
  stage3Route?: Stage3Route;
  stage1: { correct: number; total: number };
  levels: LevelResult[];
  strands: StrandResult[];
  facts: FactsResult | null;
  flags: Flag[];
  pace?: Pace;
}

export interface AdaptiveBlock {
  level: Level;
  purpose: "search" | "confirm" | "coverage" | "workbook-placement";
  questions: Question[];
}
export interface AdaptiveTest {
  version: 1 | 2;
  placementRules?: "above-grade-confirmation";
  workbookPlacement?: true;
  workbookStart?: import("@/lib/workbook-v2-from-v1-assessment").V2WorkbookStart;
  pool: Question[];
  blocks: AdaptiveBlock[];
  locked: number;
  complete: boolean;
  sufficientEvidence: boolean;
}
