import { answerProblem, mixedAnswerProfile } from "../workbook-v2/checks/answer-form";
import { isDiscriminantAnswer, SOLUTION_KINDS } from "../workbook-v2/discriminant";
import {
  checkQuestionPackage,
  operationProblem,
  operationResult,
  operationText,
  sameValue,
  workedSteps,
  type AnswerRegion,
  type AnswerValue,
  type Item,
  type Operation,
  type QuestionPackage,
  type WorkbookQuestionRef,
} from "@/lib/question-package";
import { BRACKET_SIGN, faceTokenText, tokenText, writtenFraction, type AnswerPartKind, type AnswerProfile, type BookItem, type Face, type FaceToken } from "@/lib/workbook-v2/contract";
import type { Expr } from "@/lib/workbook-v2/themes/solver";
import { FRACTION_STANDARD, upgradedFractionPackage } from "./fraction-copy";

const BLANK = "□";

const tokenLine = (tokens: readonly FaceToken[]): string => tokens.map((t) => ("blank" in t ? BLANK : faceTokenText(t))).join(" ");

export function promptOf(face: Face): string {
  switch (face.kind) {
    case "column": return `${face.top} ${face.sign} ${face.bottom}`;
    case "equation": case "sequence": return tokenLine(face.tokens);
    case "bracket": return [tokenLine(face.above), `${face.outside}${BRACKET_SIGN}${face.inside}`].filter((s) => s !== "").join(" ");
    case "fields": return `${face.prompt}: ${face.rows.map((r) => `${r.label} ${BLANK}`).join(", ")}`;
    case "figure": return `${face.figure.parts.join(" | ")} (${face.figure.totalLabel}) ${face.prompt} ${BLANK}`;
    case "story": return `${face.tokens.map(tokenText).join(" ")} ${BLANK}${face.unit === undefined ? "" : ` ${face.unit}`}`;
  }
}

function standardOf(shape: string): string {
  if (shape === "fact.add" || shape === "fact.sub") return "3.4";
  if (shape.startsWith("frac.")) return FRACTION_STANDARD;
  if (shape === "add.column" || shape === "sub.column") return "3.3";
  return "3.5";
}

export function answerKindOf(item: BookItem): AnswerProfile {
  const profile = mixedAnswerProfile(item.shape);
  if (profile) {
    const problem = answerProblem(item.answer, profile);
    if (problem) throw new Error(`question ${item.id}: the answer ${problem}`);
    return profile;
  }
  if (isDiscriminantAnswer(item.answer.parts)) return "solution-kind";
  if (item.shape === "frac.add-guided" || item.shape === "frac.add-both-guided") return "fraction";
  const kinds = [...new Set(item.answer.parts.map((p) => p.kind))];
  if (kinds.length !== 1) throw new Error(`question ${item.id}: its answer parts have ${kinds.length} kinds`);
  return kinds[0];
}

function valueOf(value: string, kind: AnswerPartKind): AnswerValue {
  if (kind === "place-name") return { type: "text", value };
  const written = value.includes("/") ? writtenFraction(value) : null;
  if (!written?.fraction) {
    const number = Number(value);
    return Number.isFinite(number) ? { type: "number", value: number } : { type: "text", value };
  }
  const { top, bottom } = written.fraction;
  return written.whole === null ? { type: "fraction", numerator: top, denominator: bottom } : { type: "mixed", whole: written.whole, numerator: top, denominator: bottom };
}

const regionId = (name: string): string => name.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+/, "").slice(0, 40) || "answer";

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

function exprLeaf(expr: Expr, values: Readonly<Record<string, number>>): number | null {
  if ("number" in expr) return isWhole(expr.number) ? expr.number : null;
  if ("slot" in expr) return Object.hasOwn(values, expr.slot) && isWhole(values[expr.slot]) ? values[expr.slot] : null;
  return null;
}

function exprText(expr: Expr, values: Readonly<Record<string, number>>, nested = false): string | null {
  const leaf = exprLeaf(expr, values);
  if (leaf !== null) return String(leaf);
  if (!("op" in expr)) return null;
  const left = exprText(expr.left, values, true);
  const right = exprText(expr.right, values, true);
  if (left === null || right === null) return null;
  const sign = expr.op === "-" ? "−" : expr.op;
  const text = `${left} ${sign} ${right}`;
  return nested ? `(${text})` : text;
}

function storyOperation(question: Record<string, unknown>): Operation | null {
  const solver = question.solver as Expr | undefined;
  const slots = question.slots as { name: string; value: number }[] | undefined;
  if (!solver || typeof solver !== "object" || !("op" in solver) || !Array.isArray(slots)) return null;
  const values = Object.fromEntries(slots.map(({ name, value }) => [name, value]));
  const left = exprLeaf(solver.left, values);
  const right = exprLeaf(solver.right, values);
  if (left !== null && right !== null) {
    if (solver.op === "+") return { kind: "add", operands: [left, right] };
    if (solver.op === "-") return { kind: "subtract", operands: [left, right] };
    if (solver.op === "×") return { kind: "multiply", operands: [left, right] };
    if (solver.op === "÷" && right > 0 && left % right === 0) return { kind: "divide", operands: [left, right] };
    return null;
  }
  if (solver.op === "×") {
    if ("fraction" in solver.left && right !== null) {
      return { kind: "fraction-multiply", operands: [{ type: "fraction", numerator: solver.left.fraction[0], denominator: solver.left.fraction[1] }, { type: "number", value: right }] };
    }
    if ("fraction" in solver.right && left !== null) {
      return { kind: "fraction-multiply", operands: [{ type: "number", value: left }, { type: "fraction", numerator: solver.right.fraction[0], denominator: solver.right.fraction[1] }] };
    }
  }
  const text = exprText(solver, values);
  return text ? { kind: "evaluate", operands: [text] } : null;
}

function operationOf(item: BookItem): Operation | null {
  if (item.answer.parts.length !== 1) return null;
  const q = (item.question ?? {}) as Record<string, unknown>;
  switch (item.shape) {
    case "fact.add": case "add.column":
      return isWhole(q.a) && isWhole(q.b) ? { kind: "add", operands: [q.a, q.b] } : null;
    case "fact.sub": case "sub.column":
      return isWhole(q.a) && isWhole(q.b) ? { kind: "subtract", operands: [q.a, q.b] } : null;
    case "fact.mul": case "mul.column":
      return isWhole(q.a) && isWhole(q.b) ? { kind: "multiply", operands: [q.a, q.b] } : null;
    case "div.fact": case "div.long": case "div.remainder":
      return isWhole(q.dividend) && isWhole(q.divisor) && q.divisor > 0 && q.dividend % q.divisor === 0
        ? { kind: "divide", operands: [q.dividend, q.divisor] } : null;
    case "figure.bar":
      return isWhole(q.groups) && isWhole(q.size) ? { kind: "multiply", operands: [q.groups, q.size] } : null;
    case "repeated.add":
      return isWhole(q.count) && isWhole(q.number) ? { kind: "multiply", operands: [q.count, q.number] } : null;
    case "missing.addend":
      return isWhole(q.result) && isWhole(q.known) ? { kind: "subtract", operands: [q.result, q.known] } : null;
    case "missing.factor":
      return isWhole(q.result) && isWhole(q.known) && q.known > 0 && q.result % q.known === 0
        ? { kind: "divide", operands: [q.result, q.known] } : null;
    case "story":
      return storyOperation(q);
    default:
      return null;
  }
}

function candidateExamples(operation: Operation): Operation[] {
  if (operation.kind === "evaluate") return [{ kind: "evaluate", operands: ["1 + 1"] }, { kind: "evaluate", operands: ["1 + 2"] }];
  if (operation.kind === "fraction-multiply") {
    return [2, 3, 4].map((d) => ({ kind: "fraction-multiply", operands: [{ type: "fraction", numerator: 1, denominator: d }, { type: "number", value: d }] }));
  }
  if (operation.kind === "divide") {
    return [[2, 2], [4, 2], [6, 2], [3, 3], [6, 3], [2, 1], [3, 1], [1, 1]].map(([a, b]) => ({ kind: "divide", operands: [a, b] }));
  }
  if (operation.kind === "add" || operation.kind === "subtract" || operation.kind === "multiply") {
    const [a, b] = operation.operands;
    const pairs: [number, number][] = [
      ...(a > 1 ? [[a - 1, b] as [number, number]] : []),
      ...(b > 1 ? [[a, b - 1] as [number, number]] : []),
      [2, 1], [1, 1], [3, 1], [2, 2], [3, 2], [1, 0], [0, 1], [0, 0],
    ];
    return pairs.map(([x, y]) => ({ kind: operation.kind, operands: [x, y] }) as Operation);
  }
  return [];
}

function checkedCopy(item: BookItem, ref: WorkbookQuestionRef, level: number): QuestionPackage | null {
  const operation = operationOf(item);
  if (!operation || operationProblem(operation) !== null) return null;
  const part = item.answer.parts[0];
  const value: AnswerValue = { type: "number", value: Number(part.value) };
  if (!sameValue(operationResult(operation), value)) return null;
  const unit = part.kind === "quantity" ? part.unit ?? null : null;
  const id = regionId(part.name);
  const steps = workedSteps(operation);
  const wrongAnswers = [{ value: { type: "number" as const, value: value.value + 1 }, cause: "calculation", description: "Gives a different result.", step: null }];
  const packageItem: Item = {
    format: "write-number", scorable: true, parentChecked: false,
    regions: [{ id, kind: "box", label: unit, answer: value }],
    checks: [{ kind: "operation", region: id }],
    error: null,
  };
  for (const example of candidateExamples(operation)) {
    if (operationProblem(example) !== null) continue;
    const candidate: QuestionPackage = {
      id: `v2:${item.id}`, ref, templateId: null, textSource: "code", text: promptOf(item.face), item: packageItem,
      answer: { value, accepted: [], unit }, operation, steps, skill: { standard: standardOf(item.shape), skills: [] },
      level, difficulty: 2, wrongAnswers,
      easierExample: { text: `${operationText(example)} = ?`, operation: example, answer: operationResult(example), steps: workedSteps(example) },
    };
    if (checkQuestionPackage(candidate).ok) return candidate;
  }
  return null;
}

export function copiedPackage(item: BookItem, ref: WorkbookQuestionRef, level: number): QuestionPackage {
  const checked = checkedCopy(item, ref, level);
  if (checked) return checked;
  const regions: AnswerRegion[] = item.answer.parts.map((p) => {
    if (p.kind === "solution-kind") return { id: regionId(p.name), kind: "choice", mark: "tick", label: null, choices: [...SOLUTION_KINDS], answer: p.value };
    if (p.kind === "proof-reason") return { id: regionId(p.name), kind: "choice", mark: "tick", label: null,
      choices: p.options?.map(option => option.label) ?? [], answer: p.options?.find(option => option.id === p.value)?.label ?? null };
    const unit = p.kind === "quantity" ? p.unit ?? null : null;
    const answer: AnswerValue = unit ? { type: "text", value: `${p.value} ${unit}` } : valueOf(p.value, p.kind);
    return { id: regionId(p.name), kind: "box", label: unit, answer };
  });
  const format = isDiscriminantAnswer(item.answer.parts) ? "tick-and-number" : regions.length !== 1 ? "boxes" : item.answer.parts[0].kind === "place-name" ? "write-words" : "write-number";
  const packageItem: Item = { format, scorable: false, parentChecked: false, regions, checks: [], error: null };
  const stored: QuestionPackage = {
    id: `v2:${item.id}`, ref, templateId: null, textSource: "code", text: promptOf(item.face), item: packageItem,
    answer: null, operation: null, steps: [], skill: { standard: standardOf(item.shape), skills: [] },
    level, difficulty: 2, wrongAnswers: [], easierExample: null,
  };
  return upgradedFractionPackage(stored) ?? stored;
}
