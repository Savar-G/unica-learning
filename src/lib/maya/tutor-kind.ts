import type { OperationPackage } from "@/lib/question-package";

export interface TutorStepFact {
  id: string;
  place?: string;
  work: string;
  result: number | string;
}

export type TutorCommand = Record<string, unknown>;

export interface TutorDrawing {
  id: string;
  does: string;
}

export interface TutorKind {
  readonly id: string;
  fits(pkg: OperationPackage): boolean;
  steps(pkg: OperationPackage): TutorStepFact[];
  numberMeaning(pkg: OperationPackage, n: number): string;
  workValues(pkg: OperationPackage): number[];
  streamScope(pkg: OperationPackage): { numbers: number[]; expressions: string[] };
  stepQuestion(pkg: OperationPackage, done: readonly string[]): string | null;
  drawings(pkg: OperationPackage): readonly TutorDrawing[];
  drawingExamples?(pkg: OperationPackage): readonly { offer: string; place: string }[];
  draw(pkg: OperationPackage, requests: readonly { offer: string; place?: string }[], drawn: readonly string[], noteId: (i: number) => string): { commands: TutorCommand[]; keys: string[] };
  boardNeeds(pkg: OperationPackage): Readonly<Record<string, readonly string[]>>;
  noteNeeds?(pkg: OperationPackage): readonly string[];
  claimProblems(pkg: OperationPackage, sentence: string): string[];
  listsAnswer?(pkg: OperationPackage, sentence: string): boolean;
  op?(pkg: OperationPackage): "add" | "subtract" | undefined;
  notes?(pkg: OperationPackage): string[];
}

export function expressionKey(operands: readonly number[], ops: readonly string[]): string {
  if (ops.length > 0 && ops.every((o) => o === "+")) return `+${[...operands].sort((x, y) => x - y).join(",")}`;
  if (ops.length > 0 && ops.every((o) => o === "*")) return `*${[...operands].sort((x, y) => x - y).join(",")}`;
  return operands.map((n, i) => (i === 0 ? String(n) : `${ops[i - 1]}${n}`)).join("");
}

export function noteFromEquation(place: string): string | null {
  const m = /^\s*(\d{1,5}(?:\s*[+\-−–×x*÷/]\s*\d{1,5}){1,3})\s*=\s*(\d{1,6})\s*$/i.exec(place);
  if (!m) return null;
  const nums = m[1].split(/[+\-−–×x*÷/]/i).map((x) => Number(x.trim()));
  const signs = [...m[1].matchAll(/[+\-−–×x*÷/]/gi)].map((x) => (x[0] === "+" ? "+" : /[×x*]/i.test(x[0]) ? "×" : /[÷/]/.test(x[0]) ? "÷" : "−"));
  let total = 0;
  let term = nums[0];
  let sign = 1;
  for (let k = 0; k < signs.length; k++) {
    if (signs[k] === "×") { term *= nums[k + 1]; continue; }
    if (signs[k] === "÷") { if (nums[k + 1] === 0 || term % nums[k + 1] !== 0) return null; term /= nums[k + 1]; continue; }
    total += sign * term;
    sign = signs[k] === "+" ? 1 : -1;
    term = nums[k + 1];
  }
  total += sign * term;
  if (total !== Number(m[2])) return null;
  return `${nums.map((n, k) => (k === 0 ? String(n) : `${signs[k - 1]} ${n}`)).join(" ")} = ${Number(m[2])}`;
}
