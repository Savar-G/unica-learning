import {
  checkQuestionPackage,
  operationProblem,
  operationResult,
  operationText,
  sameValue,
  workedSteps,
  type AnswerValue,
  type FractionOperand,
  type Item,
  type Operation,
  type QuestionPackage,
  type WorkbookQuestionRef,
} from "@/lib/question-package";
import { mixedSteps } from "@/lib/maya/mixed";

type Fraction = Extract<AnswerValue, { type: "fraction" }>;
type FractionOperation = { kind: "fraction-add" | "fraction-subtract"; operands: [FractionOperand, FractionOperand] } & Operation;
type Form = "whole" | "fraction" | "mixed";

export const FRACTION_STANDARD = "8.5";

const fraction = (numerator: number, denominator: number): Fraction => ({ type: "fraction", numerator, denominator });
const mixed = (whole: number, numerator: number, denominator: number): FractionOperand => ({ type: "mixed", whole, numerator, denominator });
const whole = (value: number): FractionOperand => ({ type: "number", value });
const isProper = (f: { numerator: number; denominator: number }) => Number.isSafeInteger(f.numerator) && Number.isSafeInteger(f.denominator) && f.numerator > 0 && f.numerator < f.denominator;
const formOf = (v: FractionOperand): Form => (v.type === "number" ? "whole" : v.type);
const fits = (v: FractionOperand) => v.type === "number" ? Number.isSafeInteger(v.value) && v.value >= 1 && v.value <= 99
  : isProper(v) && (v.type === "fraction" || (Number.isSafeInteger(v.whole) && v.whole >= 1 && v.whole <= 99));

export function fractionOperation(kind: FractionOperation["kind"], a: FractionOperand, b: FractionOperand): FractionOperation | null {
  if (!fits(a) || !fits(b) || (a.type === "number" && b.type === "number")) return null;
  const operation: FractionOperation = { kind, operands: [a, b] };
  if (a.type === "fraction" && b.type === "fraction") return operation;
  return mixedSteps(operation) ? operation : null;
}

function shapeOf(op: Operation): string | null {
  const steps = mixedSteps(op);
  const last = steps?.at(-1);
  return steps && last?.kind === "result" ? `${steps.map((s) => s.kind).join(",")}:${last.value.type}` : null;
}

const core = (shape: string) => shape.split(":")[0].split(",").filter((k) => k === "regroup-fraction" || k === "borrow-whole").join(",");
const looser = (shape: string) => shape.split(":")[0].split(",").filter((k) => k !== "simplify" && k !== "common-denominator").join(",");

function* operandsOf(form: Form, denominator: number): Generator<FractionOperand> {
  if (form === "whole") {
    if (denominator === 2) for (let w = 1; w <= 3; w++) yield whole(w);
    return;
  }
  for (let n = 1; n < denominator; n++) {
    if (form === "fraction") yield fraction(n, denominator);
    else for (let w = 1; w <= 2; w++) yield mixed(w, n, denominator);
  }
}

const FORMS: [Form, Form][] = [["mixed", "fraction"], ["fraction", "mixed"], ["mixed", "mixed"], ["whole", "fraction"], ["whole", "mixed"], ["mixed", "whole"], ["fraction", "whole"]];

const digits = (op: Operation) => (operationText(op).match(/\d/g) ?? []).length;

const EXAMPLES = new Map<string, FractionOperation[]>();

function mixedExamples(target: FractionOperation): FractionOperation[] {
  const shape = shapeOf(target);
  if (shape === null) return [];
  const forms = target.operands.map(formOf).join(",");
  const most = digits(target);
  const key = `${target.kind}|${shape}|${forms}|${most}`;
  const known = EXAMPLES.get(key);
  if (known) return known;
  const tiers: FractionOperation[][] = [[], [], [], [], []];
  for (const pair of FORMS) {
    const same = pair.join(",") === forms;
    for (let d1 = 2; d1 <= 9; d1++) for (let d2 = 2; d2 <= 9; d2++) {
      for (const x of operandsOf(pair[0], d1)) for (const y of operandsOf(pair[1], d2)) {
        const example: FractionOperation = { kind: target.kind, operands: [x, y] };
        if (digits(example) > most || operationProblem(example) !== null) continue;
        const found = shapeOf(example);
        if (found === null || core(found) !== core(shape)) continue;
        tiers[found === shape ? (same ? 0 : 1) : looser(found) === looser(shape) ? (same ? 2 : 3) : 4].push(example);
      }
    }
  }
  const found = tiers.flatMap((tier) => tier.sort((a, b) => digits(a) - digits(b)).slice(0, 40));
  EXAMPLES.set(key, found);
  return found;
}

function examples(operation: FractionOperation): Iterable<FractionOperation> {
  if (operation.operands.some((o) => o.type !== "fraction")) return mixedExamples(operation);
  const kind = operation.kind;
  const triples = kind === "fraction-add" ? [[1, 1, 3], [1, 1, 4], [1, 2, 5], [1, 1, 5], [2, 1, 5]] : [[2, 1, 3], [3, 1, 4], [3, 1, 5], [2, 1, 5], [4, 1, 5]];
  return triples.map(([x, y, d]): FractionOperation => ({ kind, operands: [fraction(x, d), fraction(y, d)] }));
}

const partOf = (v: FractionOperand) => ({ whole: v.type === "number" ? v.value : v.type === "mixed" ? v.whole : 0, part: v.type === "number" ? null : { numerator: v.numerator, denominator: v.denominator } });

function valueOf(w: number, numerator: number, denominator: number): AnswerValue | null {
  if (w < 0 || numerator < 0 || denominator < 1 || numerator >= denominator) return null;
  if (numerator === 0) return { type: "number", value: w };
  return w === 0 ? fraction(numerator, denominator) : { type: "mixed", whole: w, numerator, denominator };
}

function mixedSlips(operation: FractionOperation, right: AnswerValue): QuestionPackage["wrongAnswers"] {
  const add = operation.kind === "fraction-add";
  const [x, y] = operation.operands.map(partOf);
  const out: QuestionPackage["wrongAnswers"] = [];
  const push = (value: AnswerValue | null, cause: string, description: string) => { if (value) out.push({ value, cause, description, step: null }); };
  const wholes = add ? x.whole + y.whole : x.whole - y.whole;
  if (x.part && y.part) {
    const top = add ? x.part.numerator + y.part.numerator : x.part.numerator - y.part.numerator;
    const bottom = add ? x.part.denominator + y.part.denominator : x.part.denominator - y.part.denominator;
    if (top > 0 && bottom > 0) push(valueOf(wholes, top, bottom), "F2", add ? "Adds the numerators and the denominators" : "Subtracts the numerators and the denominators");
  }
  const steps = mixedSteps(operation) ?? [];
  const regroup = steps.find((s) => s.kind === "regroup-fraction");
  if (regroup?.kind === "regroup-fraction" && regroup.rest.numerator > 0) push(valueOf(regroup.whole, regroup.rest.numerator, regroup.rest.denominator), "regroup", "Forgets the whole made from the fraction part");
  const borrow = steps.find((s) => s.kind === "borrow-whole");
  const combine = steps.find((s) => s.kind === "combine-numerators");
  if (borrow?.kind === "borrow-whole" && combine?.kind === "combine-numerators") {
    const [, taken] = combine.numerators;
    push(valueOf(wholes, taken - borrow.from.numerator, combine.denominator), "borrow", "Takes the smaller numerator from the larger instead of borrowing a whole");
  }
  push(right.type === "number" ? { type: "number", value: right.value + 1 } : right.type === "mixed" ? { ...right, whole: right.whole + 1 } : right.type === "fraction" ? { type: "mixed", whole: 1, numerator: right.numerator, denominator: right.denominator } : null,
    "calculation", "Gives a different result.");
  return out;
}

function slips(operation: FractionOperation): QuestionPackage["wrongAnswers"] {
  const right = operationResult(operation);
  if (operation.operands.some((o) => o.type !== "fraction")) return mixedSlips(operation, right);
  const [a, b] = operation.operands as [Fraction, Fraction];
  const add = operation.kind === "fraction-add";
  const top = add ? a.numerator + b.numerator : a.numerator - b.numerator;
  const bottom = add ? a.denominator + b.denominator : a.denominator - b.denominator;
  const out: QuestionPackage["wrongAnswers"] = [];
  if (top > 0 && bottom > 0) {
    out.push({ value: fraction(top, bottom), cause: "F2", description: add ? "Adds the numerators and the denominators" : "Subtracts the numerators and the denominators", step: null });
  }
  if (right.type === "fraction") out.push({ value: fraction(right.numerator + 1, right.denominator), cause: "calculation", description: "Gives a different result.", step: null });
  return out;
}

export function fractionPackage(
  operation: FractionOperation,
  answer: AnswerValue,
  base: { id: string; ref: WorkbookQuestionRef; text: string; level: number; regionId: string },
): QuestionPackage | null {
  if (operationProblem(operation) !== null || !sameValue(operationResult(operation), answer)) return null;
  const item: Item = {
    format: "write-number", scorable: true, parentChecked: false,
    regions: [{ id: base.regionId, kind: "box", label: null, answer }],
    checks: [{ kind: "operation", region: base.regionId }],
    error: null,
  };
  const steps = workedSteps(operation);
  const all = slips(operation);
  const wrongChoices = [all, ...all.map((w) => [w])];
  for (const example of examples(operation)) {
    if (operationProblem(example) !== null) continue;
    for (const wrongAnswers of wrongChoices) {
      if (wrongAnswers.length === 0) continue;
      const candidate: QuestionPackage = {
        id: base.id, ref: base.ref, templateId: null, textSource: "code", text: base.text, item,
        answer: { value: answer, accepted: [], unit: null }, operation, steps, skill: { standard: FRACTION_STANDARD, skills: [] },
        level: base.level, difficulty: 2, wrongAnswers,
        easierExample: { text: `${operationText(example)} = ?`, operation: example, answer: operationResult(example), steps: workedSteps(example) },
      };
      if (checkQuestionPackage(candidate).ok) return candidate;
    }
  }
  return null;
}

const PROMPT = /^([^+−=-]+?)\s*([+−-])\s*([^+−=-]+?)\s*=\s*□$/;
const OPERAND = /^(?:(\d{1,2})\s+)?(\d{1,3})\s*[/⁄]\s*(\d{1,3})$|^(\d{1,2})$/;

function operandOf(text: string): FractionOperand | null {
  const m = OPERAND.exec(text.trim());
  if (!m) return null;
  if (m[4] !== undefined) return whole(Number(m[4]));
  const top = Number(m[2]), bottom = Number(m[3]);
  return m[1] === undefined ? fraction(top, bottom) : mixed(Number(m[1]), top, bottom);
}

export function upgradedFractionPackage(pkg: QuestionPackage): QuestionPackage | null {
  if (!pkg.id.startsWith("v2:") || pkg.operation !== null || pkg.answer !== null || pkg.ref.source !== "workbook") return null;
  const regions = pkg.item?.regions ?? [];
  if (regions.length !== 1 || regions[0].kind !== "box" || regions[0].label !== null) return null;
  const answer = regions[0].answer as AnswerValue;
  if (answer.type !== "fraction" && answer.type !== "mixed" && answer.type !== "number") return null;
  const m = PROMPT.exec(pkg.text.trim());
  if (!m) return null;
  const a = operandOf(m[1]), b = operandOf(m[3]);
  if (!a || !b) return null;
  const operation = fractionOperation(m[2] === "+" ? "fraction-add" : "fraction-subtract", a, b);
  if (!operation) return null;
  return fractionPackage(operation, answer, { id: pkg.id, ref: pkg.ref, text: pkg.text, level: pkg.level, regionId: regions[0].id });
}
