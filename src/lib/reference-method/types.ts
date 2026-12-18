import type {
  ArithOp,
  BorrowKind,
  CarryKind,
  ExampleMarkKind,
  ExamplePosition,
  ExampleRelation,
  ExampleStepKind,
  ExprKind,
  IntRange,
  ItemForm,
  NotStated,
  ScaffoldKind,
  TranscriptStatus,
} from "@/lib/reference-record";

export const TOPIC_METHOD_STATUSES = ["drafted", "approved"] as const;
export type TopicMethodStatus = (typeof TOPIC_METHOD_STATUSES)[number];

export const SENTENCE_KINDS = ["introduces", "procedure", "progression"] as const;
export type SentenceKind = (typeof SENTENCE_KINDS)[number];

export interface MethodKey {
  source: string;
  level: string;
  topic: number;
}

export interface MachineReadMark {
  machine_read?: string[];
}

export interface StepFeatures {
  expr_kind: ExprKind;
  form: ItemForm;
  operation?: ArithOp;
  operand_digits?: Array<number | null>;
  result_digits?: number | null;
  carries?: CarryKind[];
  borrows?: BorrowKind[];
  remainder?: boolean;
  chain_step?: number;
  parts?: [StepFeatures, StepFeatures];
}

export interface SheetFact extends MachineReadMark {
  page: string;
  questions: number | NotStated;
  steps: Array<{ id: string; questions: number }>;
}

export interface PartlyKnown {
  expr_kind: ExprKind | NotStated;
  operation: ArithOp | NotStated;
  form: ItemForm | NotStated;
}

export interface StepFact extends MachineReadMark {
  id: string;
  features: StepFeatures | NotStated;
  partly_known?: PartlyKnown[];
  pages: string[];
  methods: Array<{ page: string; example: number }>;
}

export interface ExampleFact extends MachineReadMark {
  page: string;
  position: ExamplePosition | NotStated;
  relation: ExampleRelation | NotStated;
  forms: Array<ItemForm | NotStated>;
  expr_kinds: Array<ExprKind | NotStated>;
  steps_shown: Array<ExampleStepKind | NotStated> | NotStated;
  marks: Array<ExampleMarkKind | NotStated> | NotStated;
}

export interface ScaffoldFact extends MachineReadMark {
  kind: ScaffoldKind;
  pages: string[];
  last_page: string;
  not_known_after: string[];
}

export interface FormatChangeFact extends MachineReadMark {
  from: string;
  to: string;
  before: string[];
  after: string[];
  not_known_between: string[];
}

export interface TopicGap extends MachineReadMark {
  step: string;
  kind: "no_method" | "step_not_known";
  pages: string[];
  hints: GapHint[];
}

export interface GapHint {
  page: string;
  at: string;
  kind: ScaffoldKind | "example" | NotStated;
}

export interface TopicPage extends MachineReadMark {
  ref: string;
  status: TranscriptStatus;
  sha256: string;
  facts: "used" | "withheld";
  printed_title_differs?: true;
}

export interface TopicEvidence {
  include_machine_read: boolean;
  contents: { ref: string; status: TranscriptStatus; sha256: string };
  topic: {
    title: string | NotStated;
    sheet_range: IntRange | NotStated;
    std_time_min: IntRange | NotStated;
  } & MachineReadMark;
  pages: TopicPage[];
  pages_without_photo: { pages: string[] | NotStated } & MachineReadMark;
  unplaced_pages: { pages: string[] } & MachineReadMark;
  sheets: SheetFact[];
  steps: StepFact[];
  examples: ExampleFact[];
  examples_not_known: string[];
  scaffolds: ScaffoldFact[];
  format_changes: FormatChangeFact[];
  gaps: TopicGap[];
}

export interface MethodSentence {
  kind: SentenceKind;
  text: string;
  cites: string[];
  guess?: true;
  steps?: string[];
}

export interface MethodApproval {
  by: string;
  at: string;
  content_sha256: string;
}

export interface TopicMethodRecord extends MethodKey {
  kind: "topic_method";
  evidence: TopicEvidence;
  summary: MethodSentence[];
  summary_draft: { model: string; sha256: string } | null;
  status: TopicMethodStatus;
  approvals: MethodApproval[];
}
