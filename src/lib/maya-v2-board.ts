import type { Operation } from "@/lib/question-package";
import type { AnswerPart, Step, StepMark } from "@/lib/workbook-v2/contract";

export type V2BoardLayout =
  | { kind: "column"; op: "+" | "-" | "×"; top: string; bottom: string }
  | { kind: "bracket"; divisor: string; dividend: string };

export interface V2BoardCell { mark: StepMark["mark"]; row: "carry" | "top" | "answer" | number; place: number; digit: string }

export interface V2BoardPlan {
  version: 1;
  layout: V2BoardLayout;
  steps: V2BoardCell[][];
  answer: V2BoardCell[][];
}

const COLUMN_OPS = { add: "+", subtract: "-", multiply: "×" } as const;
const COLUMN_MARKS: ReadonlySet<StepMark["mark"]> = new Set(["write", "carry", "cross-out", "borrow"]);
const DIGITS = /^(?:[0-9]|1[0-8])$/;
const MAX_PLACE = 8, MAX_ROW = 24;

const cellOf = (m: StepMark): V2BoardCell =>
  "row" in m ? { mark: m.mark, row: m.mark === "cross-out" || m.mark === "borrow" ? "top" : m.row, place: m.place, digit: m.digit }
    : { mark: m.mark, row: m.mark === "carry" ? "carry" : "answer", place: m.place, digit: m.digit };

function spelled(cells: readonly V2BoardCell[]): number | null {
  const byPlace = new Map<number, string>();
  for (const c of cells) {
    if (byPlace.has(c.place) || c.digit.length !== 1) return null;
    byPlace.set(c.place, c.digit);
  }
  const top = Math.max(-1, ...byPlace.keys());
  let text = "";
  for (let p = top; p >= 0; p--) {
    const d = byPlace.get(p);
    if (d === undefined) return null;
    text += d;
  }
  return text ? Number(text) : null;
}

const BRACKET_MARKS: ReadonlySet<StepMark["mark"]> = new Set(["quotient", "product", "rest", "bring-down"]);
function isMark(m: unknown): m is StepMark {
  if (!m || typeof m !== "object") return false;
  const { mark, place, digit, row } = m as Record<string, unknown>;
  if (typeof mark !== "string" || typeof digit !== "string" || !DIGITS.test(digit) || !Number.isInteger(place) || (place as number) < 0 || (place as number) > MAX_PLACE) return false;
  if (mark === "write" || mark === "carry") return row === undefined;
  if (mark === "cross-out" || mark === "borrow") return row === "top";
  return BRACKET_MARKS.has(mark as StepMark["mark"]) && Number.isInteger(row) && (row as number) >= 0 && (row as number) <= MAX_ROW;
}

const sameCell = (a: V2BoardCell, b: V2BoardCell) => a.mark === b.mark && a.row === b.row && a.place === b.place && a.digit === b.digit;

export function v2BoardPlan(item: { workedSteps: readonly Step[]; parts: readonly Pick<AnswerPart, "name">[] }, operation: Operation | null): V2BoardPlan | null {
  if (!operation || !(operation.kind in COLUMN_OPS || operation.kind === "divide")) return null;
  const [a, b] = operation.operands as [number, number];
  if (![a, b].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const marks = item.workedSteps.map(s => s.marks);
  if (!marks.every(Array.isArray) || !marks.flat().every(isMark)) return null;
  const steps = marks.map(ms => ms.map(cellOf));
  const all = steps.flat();

  if (operation.kind === "divide") {
    if (b < 1 || all.some(c => COLUMN_MARKS.has(c.mark))) return null;
    const quotient = all.filter(c => c.mark === "quotient");
    if (spelled(quotient) !== Math.floor(a / b)) return null;
    const left = all.filter(c => c.mark === "rest" || c.mark === "bring-down");
    const lastRow = Math.max(-1, ...left.map(c => c.row as number));
    const rest = item.parts.some(p => p.name === "remainder") ? left.filter(c => c.row === lastRow) : [];
    if (rest.length && spelled(rest) !== a % b) return null;
    return { version: 1, layout: { kind: "bracket", divisor: String(b), dividend: String(a) }, steps, answer: rest.length ? [quotient, rest] : [quotient] };
  }

  if (all.some(c => !COLUMN_MARKS.has(c.mark))) return null;
  const op = COLUMN_OPS[operation.kind as keyof typeof COLUMN_OPS];
  const value = op === "+" ? a + b : op === "-" ? a - b : a * b;
  if (value < 0) return null;
  const answer = all.filter(c => c.mark === "write");
  if (spelled(answer) !== value) return null;
  return { version: 1, layout: { kind: "column", op, top: String(a), bottom: String(b) }, steps, answer: [answer] };
}

export function v2BoardFrame(plan: V2BoardPlan, shown: number, solved = false): V2BoardCell[] | null {
  const cells = plan.steps.slice(0, Math.max(0, shown)).flat();
  if (!solved && plan.answer.some(part => part.length > 0 && part.every(a => cells.some(c => sameCell(a, c))))) return null;
  return cells;
}

export function v2BoardSafeSteps(plan: V2BoardPlan): number {
  let shown = 0;
  while (shown < plan.steps.length && v2BoardFrame(plan, shown + 1) !== null) shown++;
  return shown;
}
