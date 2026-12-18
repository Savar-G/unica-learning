import { MISCONCEPTIONS, type MisconceptionId } from "@/lib/assessment";
import {
  operationResult,
  operationText,
  workedSteps,
  type Operation,
  type OperationPackage,
  type WrongAnswer,
} from "@/lib/question-package";
import type { QuestionBox, WorkbookInput } from "@/lib/workbook-content";
import type { WorkbookDraft } from "@/lib/workbook-render";

const SAMPLE_PAGE_SIZE = { width: 850, height: 1100 } as const;

const LEVEL = 10;
const STANDARD = "3.3";
type SampleOperation = Extract<Operation, { kind: "add" | "subtract" }>;

const SKILL: Record<SampleOperation["kind"], string> = { add: "3.3-add-within-1000", subtract: "3.3-subtract-within-1000" };

interface SampleQuestion {
  operation: SampleOperation;
  easier: SampleOperation;
}

const add = (a: number, b: number): SampleOperation => ({ kind: "add", operands: [a, b] });
const subtract = (a: number, b: number): SampleOperation => ({ kind: "subtract", operands: [a, b] });

const PAGES: readonly { type: string; dayLabel: string | null; questions: SampleQuestion[] }[] = [
  { type: "cover", dayLabel: null, questions: [] },
  {
    type: "practice", dayLabel: "Day 1", questions: [
      { operation: add(268, 157), easier: add(48, 37) },
      { operation: add(345, 286), easier: add(26, 7) },
      { operation: add(419, 193), easier: add(57, 26) },
      { operation: add(176, 248), easier: add(38, 5) },
    ],
  },
  {
    type: "practice", dayLabel: "Day 2", questions: [
      { operation: subtract(532, 178), easier: subtract(83, 46) },
      { operation: subtract(704, 256), easier: subtract(42, 7) },
      { operation: subtract(615, 349), easier: subtract(71, 28) },
      { operation: subtract(823, 467), easier: subtract(53, 8) },
    ],
  },
];

function sampleBox(n: number): QuestionBox {
  const i = n - 1;
  return { x: 60 + (i % 2) * 380, y: 230 + Math.floor(i / 2) * 400, width: 350, height: 360 };
}

function withoutCarry(a: number, b: number): number {
  let result = 0;
  for (let p = 1; p <= Math.max(a, b); p *= 10) result += ((Math.floor(a / p) % 10 + Math.floor(b / p) % 10) % 10) * p;
  return result;
}

function smallerFromLarger(a: number, b: number): number {
  let result = 0;
  for (let p = 1; p <= Math.max(a, b); p *= 10) result += Math.abs(Math.floor(a / p) % 10 - Math.floor(b / p) % 10) * p;
  return result;
}

function wrong(value: number, cause: MisconceptionId, step: string | null): WrongAnswer {
  return { value: { type: "number", value }, cause, description: MISCONCEPTIONS[cause].description, step };
}

function wrongAnswers({ kind, operands: [a, b] }: SampleOperation): WrongAnswer[] {
  return kind === "add"
    ? [wrong(withoutCarry(a, b), "O3", "tens"), wrong(a - b, "operation", null)]
    : [wrong(smallerFromLarger(a, b), "O1", "ones"), wrong(a + b, "operation", null)];
}

function samplePackage(workbookId: string, page: number, question: number, key: number, q: SampleQuestion): OperationPackage {
  return {
    id: `${workbookId}:q${key}`,
    ref: { source: "workbook", workbookId, page, question },
    templateId: null,
    text: `${operationText(q.operation)} = ?`,
    answer: { value: operationResult(q.operation), accepted: [], unit: null },
    operation: q.operation,
    steps: workedSteps(q.operation),
    skill: { standard: STANDARD, skills: [SKILL[q.operation.kind]] },
    level: LEVEL,
    difficulty: 2,
    wrongAnswers: wrongAnswers(q.operation),
    easierExample: {
      text: `${operationText(q.easier)} = ?`,
      operation: q.easier,
      answer: operationResult(q.easier),
      steps: workedSteps(q.easier),
    },
  };
}

export function sampleDraft(o: { workbookId: string; childId: string; number?: number; qrTokens: readonly string[] }): WorkbookDraft {
  if (o.qrTokens.length !== PAGES.length) throw new Error(`the sample needs ${PAGES.length} QR tokens`);
  let key = 0;
  return {
    id: o.workbookId, childId: o.childId, number: o.number ?? 1, levels: [LEVEL], profileBuild: null,
    pages: PAGES.map((p, i) => ({
      number: i + 1,
      dayLabel: p.dayLabel,
      type: p.type,
      qrToken: o.qrTokens[i],
      questions: p.questions.map((q, j) => ({ number: j + 1, package: samplePackage(o.workbookId, i + 1, j + 1, ++key, q) })),
    })),
  };
}

const samplePagePath = (parentId: string, workbookId: string, page: number) => `${parentId}/${workbookId}/page-${page}.png`;

export function sampleWorkbook(o: { workbookId: string; childId: string; parentId: string; number?: number; qrTokens: readonly string[] }): WorkbookInput {
  const { pages, ...book } = sampleDraft(o);
  return {
    ...book,
    pdfPath: null,
    pages: pages.map((p) => ({
      ...p,
      image: { path: samplePagePath(o.parentId, o.workbookId, p.number), ...SAMPLE_PAGE_SIZE },
      questions: p.questions.map((q) => ({ ...q, box: sampleBox(q.number) })),
    })),
  };
}
