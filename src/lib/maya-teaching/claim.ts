import {
  checkQuestionPackage, equivalent, operationProblem, operationResult, operationText, sameValue, workedSteps,
  type AnswerValue, type Operation, type OperationPackage, type QuestionPackage, type WorkedStep,
} from "@/lib/question-package";
import { templateAnswer, templateNumbers, type TemplateSource } from "@/lib/question-package-template";
import { compileExpression, decimalValue, EvaluationBudget, formatValue, type ExpressionValue } from "@/lib/workbook-curriculum/expression";

export type ClaimChoices = readonly ["true", "false"] | readonly ["yes", "no"];

export interface Claim {
  choices: ClaimChoices;
  relation: "equal" | "greater" | "less";
  operation: Operation;
  value: number;
  shown: number;
  holds: boolean;
  word: string;
  other: string;
}

const NUMBER = "\\d+(?:\\.\\d+)?";
const n = (name: string) => `(?<${name}>${NUMBER})`;
const SIGN = "(?<sign>[+×−])";

const FORMS: readonly { pattern: RegExp; choices: ClaimChoices; relation: Claim["relation"]; divide?: true }[] = [
  { pattern: new RegExp(`^True or false: ${n("a")} ${SIGN} ${n("b")} = ${n("c")}\\.$`), choices: ["true", "false"], relation: "equal" },
  { pattern: new RegExp(`^Is ${n("a")} ${SIGN} ${n("b")} greater than ${n("c")}\\? Circle yes or no\\.$`), choices: ["yes", "no"], relation: "greater" },
  { pattern: new RegExp(`^Is ${n("a")} ${SIGN} ${n("b")} = ${n("c")} right\\? Circle yes or no\\.$`), choices: ["yes", "no"], relation: "equal" },
  {
    pattern: new RegExp(`^(?<who>[A-Z][a-z]{1,15}) says ${n("a")} × ${n("b")} = ${n("c")}\\. Check with \\k<c> ÷ \\k<b>\\. Is \\k<who> right\\? Circle yes or no\\.$`),
    choices: ["yes", "no"], relation: "equal", divide: true,
  },
];

function signOperation(sign: string, a: number, b: number): Operation {
  const whole = Number.isSafeInteger(a) && Number.isSafeInteger(b);
  const kind = sign === "+" ? (whole ? "add" : "decimal-add") : sign === "−" ? (whole ? "subtract" : "decimal-subtract") : whole ? "multiply" : "decimal-multiply";
  const shorterFirst = kind === "multiply" && String(a).length < String(b).length;
  return { kind, operands: shorterFirst ? [b, a] : [a, b] };
}

const EXPRESSION_SIGN: Record<string, string> = { "+": "+", "−": "-", "×": "*" };

const asValue = (x: number, budget: EvaluationBudget): ExpressionValue => (Number.isSafeInteger(x) ? BigInt(x) : decimalValue(String(x), budget));

function namesOf(values: Record<string, number>, printed: number): string[] {
  return Object.keys(values).filter((k) => /^[A-Za-z][A-Za-z0-9_]*$/.test(k) && equivalent({ type: "number", value: values[k] }, { type: "number", value: printed }));
}

function templateAgrees(source: TemplateSource, printed: { a: number; b: number; c: number }, expression: (x: string, y: string, z: string) => string, value: number): boolean {
  const values = templateNumbers(source);
  if (!values) return false;
  const [as, bs, cs] = [namesOf(values, printed.a), namesOf(values, printed.b), namesOf(values, printed.c)];
  if (as.length === 0 || bs.length === 0 || cs.length === 0) return false;
  try {
    const budget = new EvaluationBudget();
    const bindings: Record<string, ExpressionValue> = Object.create(null);
    for (const [k, v] of Object.entries(values)) bindings[k] = asValue(v, budget);
    const got = formatValue(compileExpression(expression(as[0], bs[0], cs[0]), budget).evaluate(bindings, budget), budget);
    return equivalent({ type: "number", value: Number(got) }, { type: "number", value }) && /^-?\d+(?:\.\d+)?$/.test(got);
  } catch {
    return false;
  }
}

const printedText = (text: string) => text.replace(/[–-]/g, "−").replace(/\s+/g, " ").trim();

export function readClaim(pkg: QuestionPackage, operation: Operation | null = null): Claim | null {
  const item = pkg.item;
  if (!item || item.format !== "circle" || !item.scorable || item.parentChecked || item.error !== null || (item.figure ?? null) !== null) return null;
  if (item.regions.length !== 1 || item.checks.length !== 1) return null;
  const [region] = item.regions;
  const [check] = item.checks;
  if (region.kind !== "choice" || region.mark !== "circle" || check.kind !== "template-choice" || check.region !== region.id || region.answer === null) return null;
  const key = templateAnswer(check.source);
  if (!("answer" in key) || key.answer !== region.answer) return null;
  const text = printedText(pkg.text);
  for (const form of FORMS) {
    const m = form.pattern.exec(text);
    if (!m?.groups) continue;
    if (region.choices.length !== 2 || region.choices[0] !== form.choices[0] || region.choices[1] !== form.choices[1]) return null;
    const [a, b, c] = [Number(m.groups.a), Number(m.groups.b), Number(m.groups.c)];
    if (form.divide && ![a, b, c].every(Number.isSafeInteger)) return null;
    const op: Operation = form.divide ? { kind: "divide", operands: [c, b] } : signOperation(m.groups.sign, a, b);
    if (operationProblem(op)) return null;
    if (operation !== null && !sameOperation(operation, op)) return null;
    const result = operationResult(op);
    if (result.type !== "number") return null;
    const value = result.value;
    const shown = form.divide ? a : c;
    const holds = form.relation === "equal" ? equivalent(result, { type: "number", value: shown }) : value > shown;
    const word = holds ? form.choices[0] : form.choices[1];
    const other = holds ? form.choices[1] : form.choices[0];
    if (word !== region.answer || word !== key.answer) return null;
    const expression = form.divide
      ? (_x: string, y: string, z: string) => `${z} // ${y} if ${z} % ${y} == 0 else -1`
      : (x: string, y: string) => `${x} ${EXPRESSION_SIGN[m.groups!.sign]} ${y}`;
    if (!templateAgrees(check.source, { a, b, c }, expression, value)) return null;
    return { choices: form.choices, relation: form.relation, operation: op, value, shown, holds, word, other };
  }
  return null;
}

const sameOperation = (x: Operation, y: Operation) => x.kind === y.kind && JSON.stringify(x.operands) === JSON.stringify(y.operands);

function examplesFor(op: Operation): Operation[] {
  const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  if (op.kind === "divide") {
    return digits.filter((q) => q > 1).flatMap((q) => digits.filter((b) => b > 1).map((b) => [q * b, b]))
      .sort((x, y) => x[0] / x[1] - y[0] / y[1] || x[0] - y[0]).map(([a, b]) => ({ kind: "divide", operands: [a, b] }) as Operation);
  }
  const decimal = op.kind.startsWith("decimal-");
  const values = decimal ? digits.flatMap((w) => [1, 2, 3, 4].map((t) => Number(`${w}.${t}`))).filter((v) => v < 5) : digits;
  const pairs = values.flatMap((a) => values.map((b) => [a, b]))
    .filter(([a, b]) => (op.kind.includes("subtract") ? a > b : true) && !(op.kind.includes("multiply") && (a === 1 || b === 1)));
  const result = ([a, b]: number[]) => (op.kind.includes("multiply") ? a * b : op.kind.includes("subtract") ? a - b : a + b);
  return pairs.sort((x, y) => result(x) - result(y) || x[0] - y[0]).map(([a, b]) => ({ kind: op.kind, operands: [a, b] }) as Operation);
}

const digitsOf = (n: number) => String(n).replace(".", "").replace(/^0+/, "");

export function exampleGivesAway(example: Operation, question: Operation): boolean {
  const ex = operationResult(example);
  const q = operationResult(question);
  if (ex.type !== "number" || q.type !== "number") return true;
  const numbers = (o: Operation) => (o.operands as unknown[]).filter((n): n is number => typeof n === "number");
  if (numbers(example).some((n) => numbers(question).some((m) => equivalent({ type: "number", value: n }, { type: "number", value: m })))) return true;
  if ([0, 1, 2, 3, 4, 5, 6].some((k) => Math.abs(ex.value * 10 ** k - q.value) < 1e-9)) return true;
  return digitsOf(q.value).startsWith(digitsOf(ex.value));
}

function workedNumbers(op: Operation): number[] {
  return (workedSteps(op) as unknown as Record<string, unknown>[]).flatMap((st) => Object.entries(st).flatMap(([key, v]) =>
    key === "digits" ? [] : typeof v === "number" ? [v]
      : v && typeof v === "object" && (v as { type?: string }).type === "number" ? [(v as { value: number }).value] : []));
}

function questionWork(question: Operation): number[] {
  const result = operationResult(question);
  const answer = result.type === "number" ? [result.value] : [];
  return [...answer, ...workedNumbers(question).filter((v) => digitsOf(Math.abs(v)).length >= 2)];
}

export function exampleShowsWork(example: Operation, question: Operation, shown: number | null = null): boolean {
  const work = questionWork(question);
  const result = operationResult(example);
  const own = [...(example.operands as unknown[]).filter((n): n is number => typeof n === "number"), ...workedNumbers(example),
    ...(result.type === "number" ? [result.value] : []), ...(shown === null ? [] : [shown])];
  return own.some((n) => work.some((w) => equivalent({ type: "number", value: n }, { type: "number", value: w })));
}

export function claimTeaching(pkg: QuestionPackage): QuestionPackage | null {
  if (pkg.operation !== null || pkg.answer !== null || pkg.easierExample !== null || pkg.steps.length > 0 || pkg.wrongAnswers.length > 0) return null;
  if (!checkQuestionPackage(pkg).ok) return null;
  const claim = readClaim(pkg);
  if (!claim) return null;
  const answer: AnswerValue = { type: "number", value: claim.value };
  const wrong = [claim.value + 1, claim.value + 2].find((v) => !equivalent({ type: "number", value: v }, { type: "number", value: claim.shown }))!;
  for (const example of examplesFor(claim.operation)) {
    if (operationProblem(example) || sameValue(operationResult(example), answer) || exampleGivesAway(example, claim.operation) || exampleShowsWork(example, claim.operation)) continue;
    const candidate: QuestionPackage = {
      ...pkg,
      operationSource: "maya",
      operation: claim.operation,
      answer: { value: answer, accepted: [], unit: null },
      steps: workedSteps(claim.operation),
      wrongAnswers: [{ value: { type: "number", value: wrong }, cause: "calculation", description: "Works out a different result.", step: null }],
      easierExample: { text: `${operationText(example)} = ?`, operation: example, answer: operationResult(example), steps: workedSteps(example) },
    };
    if (checkQuestionPackage(candidate).ok) return candidate;
  }
  return null;
}

export function claimStep(claim: Pick<Claim, "relation" | "value" | "shown" | "holds">): Extract<WorkedStep, { kind: "claim-compare" }> {
  return { id: "claim", kind: "claim-compare", relation: claim.relation, value: claim.value, shown: claim.shown, holds: claim.holds };
}

function stepValues(pkg: OperationPackage): Set<number> {
  const out = new Set<number>();
  for (const st of pkg.steps as unknown as Record<string, unknown>[]) {
    for (const key of ["total", "write", "value", "quotient", "product"]) {
      const v = st[key];
      if (typeof v === "number") out.add(v);
      else if (v && typeof v === "object" && (v as { type?: string }).type === "number") out.add((v as { value: number }).value);
    }
  }
  return out;
}

export function claimExample(claim: Claim, pkg: OperationPackage): Claim | null {
  const result = operationResult(pkg.easierExample.operation);
  if (result.type !== "number") return null;
  const value = result.value;
  if (exampleShowsWork(pkg.easierExample.operation, pkg.operation)) return null;
  const own = stepValues(pkg);
  const shown = [1, 2, 3, 4].map((k) => Number((claim.relation === "greater" ? value - k : value + k).toFixed(3)))
    .find((n) => n >= 0 && !own.has(n) && !exampleShowsWork(pkg.easierExample.operation, pkg.operation, n));
  if (shown === undefined || !Number.isSafeInteger(Math.round(shown * 1000))) return null;
  const holds = claim.relation !== "equal";
  return { ...claim, operation: pkg.easierExample.operation, value, shown, holds, word: holds ? claim.choices[0] : claim.choices[1], other: holds ? claim.choices[1] : claim.choices[0] };
}
