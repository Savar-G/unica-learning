import { patternOf } from "./pattern";
import { trialStep } from "./trial-factor";
import { patternSteps } from "./pattern-lines";
import {
  checkQuestionPackage,
  operationProblem,
  stepText,
  workedSteps,
  type EasierExample,
  type OperationLimits,
  type Operation,
  type OperationPackage,
  type WorkedStep,
} from "@/lib/question-package";
import { plainNumber } from "./numbers";
import { MAYA_TEACHING_LIMITS, teachingLimits } from "@/lib/maya-teaching/limits";

type OperateStep = Extract<WorkedStep, { kind: "operate" }>;
type Sign = OperateStep["op"];

export interface EvaluatePart {
  id: string;
  step: OperateStep;
  expr: string;
  operation: Operation;
  inner: WorkedStep[];
  columns: WorkedStep[];
  last: boolean;
  before: string;
  reason: string | null;
}

export interface Frame {
  verb: "divide" | "subtract";
  equation: string;
  printed: string;
}

export interface EvaluateTeaching {
  parts: EvaluatePart[];
  steps: WorkedStep[];
  frame: Frame | null;
  example: EasierExample;
}

const PART_LIMITS: OperationLimits = Object.freeze({ wholeResult: MAYA_TEACHING_LIMITS.wholeResult });

const PART_STEP_KINDS: readonly WorkedStep["kind"][] = ["add-column", "subtract-column", "multiply-digit", "partial-product", "divide-digit", "result"];

const KIND: Record<Sign, "add" | "subtract" | "multiply" | "divide"> = { "+": "add", "−": "subtract", "×": "multiply", "÷": "divide" };
const LAYOUT: Partial<Record<Operation["kind"], string>> = { add: "add", subtract: "subtract", multiply: "multiply" };

const isWhole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const nonZero = (n: number) => [...String(n)].filter((d) => d !== "0").length;

export function partMethod(operation: Operation, limits: OperationLimits = PART_LIMITS): { steps: WorkedStep[] } | { held: string } {
  if (operation.kind === "divide" && operation.operands[1] >= 100) {
    const [total, factor] = operation.operands;
    const trial = factor <= 999 && total <= (limits.wholeResult ?? 9999) ? trialStep(factor, total) : null;
    if (trial && trial.tries.every(t => Number.isSafeInteger(t.product) && t.product <= (limits.wholeResult ?? 9999))) {
      return { steps: [trial, { id: "result", kind: "result", value: { type: "number", value: trial.value } }] };
    }
    return { held: "a divide part with a 3-digit divisor" };
  }
  const problem = operationProblem(operation, limits);
  if (problem !== null) {
    if (operation.kind === "divide" && operation.operands[1] >= 100) return { held: "a divide part with a 3-digit divisor" };
    return { held: `a part with numbers code does not check yet (${problem})` };
  }
  const steps = workedSteps(operation);
  const untaught = steps.find((s) => !PART_STEP_KINDS.includes(s.kind));
  return untaught ? { held: `the ${untaught.kind} step of a part` } : { steps };
}

function partOperation(step: OperateStep): Operation {
  const kind = KIND[step.op];
  const { left: a, right: b } = step;
  if (kind !== "multiply") return { kind, operands: [a, b] };
  const top = nonZero(b) > nonZero(a) || (nonZero(b) === nonZero(a) && b > a);
  return { kind, operands: top ? [b, a] : [a, b] };
}

const signsIn = (expr: string): Sign[] => (expr.match(/[+−×÷]/g) ?? []) as Sign[];

function reasonOf(step: OperateStep, after: string, framed: boolean, first: boolean): string | null {
  const rest = signsIn(after);
  if (rest.length === 0) return null;
  if (framed && first) return "Work out the side with only numbers first.";
  if (step.rule === "brackets") return "Work inside the brackets first.";
  const later = rest.filter((s) => s === "+" || s === "−");
  if (step.rule === "multiply-divide") {
    if (later.length === 0) return "Work from left to right.";
    const verb = step.op === "×" ? "Multiply" : "Divide";
    const words = [...new Set(later.map((s) => (s === "+" ? "add" : "subtract")))].sort();
    return `${verb} before you ${words.join(" and ")}.`;
  }
  return "Add and subtract from left to right.";
}

const partText = (step: OperateStep) => `${step.left} ${step.op} ${step.right}`;

function wholeSteps(steps: readonly WorkedStep[]): steps is (OperateStep | Extract<WorkedStep, { kind: "result" }>)[] {
  return steps.every((s) => (s.kind === "operate" && isWhole(s.left) && isWhole(s.right) && isWhole(s.value))
    || (s.kind === "result" && s.value.type === "number" && isWhole(s.value.value)));
}

function frameOf(text: string, expr: string, parts: readonly OperateStep[]): Frame | null | undefined {
  const t = text.trim().replace(/\s+/g, " ");
  if (!/(?:^|\s)\?(?:\s|$)/.test(t)) return null;
  if (t === `${expr} = ?`) return null;
  if (parts.length !== 2) return undefined;
  const [first] = parts;
  const side = partText(first);
  const times = /^(\d+) × \? = (.+)$/.exec(t) ?? /^\? × (\d+) = (.+)$/.exec(t);
  if (times && times[2] === side && expr === `(${side}) ÷ ${times[1]}`) {
    const equation = t.startsWith("?") ? `? × ${times[1]} = ${first.value}` : `${times[1]} × ? = ${first.value}`;
    return { verb: "divide", equation, printed: t };
  }
  const minus = /^(\d+) − \? = (.+)$/.exec(t);
  if (minus && minus[2] === side && expr === `${minus[1]} − (${side})`) return { verb: "subtract", equation: `${minus[1]} − ? = ${first.value}`, printed: t };
  return undefined;
}

const shapeOf = (expr: string) => expr.replace(/\d+/g, "n");

function workedWhole(expr: string): { steps: WorkedStep[]; value: number } | null {
  const op: Operation = { kind: "evaluate", operands: [expr] };
  if (operationProblem(op) !== null) return null;
  const steps = workedSteps(op);
  if (!wholeSteps(steps) || steps.some((s) => s.kind === "operate" && s.value < 1)) return null;
  const result = steps.at(-1);
  return result?.kind === "result" && result.value.type === "number" ? { steps, value: result.value.value } : null;
}

function candidates(n: number): number[] {
  const lead = Number(String(n)[0]);
  const top = Math.min(Math.max(n, 2), 20);
  const start = Math.max(2, n < 10 ? n : lead);
  const out: number[] = [];
  for (let v = start; v <= top; v++) out.push(v);
  for (let v = start - 1; v >= 2; v--) out.push(v);
  if (n < 10) for (let v = n + 1; v <= 9; v++) out.push(v);
  if (n < 10) out.push(1);
  return out;
}

const MAX_TRIES = 6000;

const TRIVIAL = [/[×÷]\s*1(?!\d)/, /(?<![\d.])1\s*×/, /[+−]\s*0(?!\d)/, /(?<![\d.])0\s*\+/];

export function givesAway(exampleExpr: string, exampleValue: number, expr: string, answer: number, steps: readonly WorkedStep[] = []): boolean {
  const own = new Set(expr.match(/\d+/g) ?? []);
  const numbers = exampleExpr.match(/\d+/g) ?? [];
  if (numbers.some((t) => own.has(t))) return true;
  if (!Number.isSafeInteger(answer) || !Number.isSafeInteger(exampleValue)) return true;
  if (numbers.some((t) => Number(t) === answer)) return true;
  if (TRIVIAL.some((re) => re.test(exampleExpr))) return true;
  if (exampleValue === answer) return true;
  if (steps.some((s) => s.kind === "operate" && s.value === answer)) return true;
  for (let k = 10; exampleValue * k <= answer; k *= 10) if (exampleValue * k === answer) return true;
  return String(answer).startsWith(String(exampleValue));
}

export const dividesBySelf = (steps: readonly WorkedStep[]): boolean => steps.some((s) => s.kind === "operate" && s.op === "÷" && s.left === s.right);

export function leftToRight(expr: string): number {
  const tokens = expr.replace(/[()]/g, " ").match(/\d+|[+−×÷]/g) ?? [];
  let value = Number(tokens[0]);
  for (let i = 1; i + 1 < tokens.length; i += 2) {
    const n = Number(tokens[i + 1]);
    const sign = tokens[i];
    value = sign === "+" ? value + n : sign === "−" ? value - n : sign === "×" ? value * n : n === 0 ? NaN : value / n;
  }
  return value;
}

export function keepsOrder(exampleExpr: string, exampleValue: number, expr: string, answer: number): boolean {
  if (leftToRight(expr) === answer) return true;
  return leftToRight(exampleExpr) !== exampleValue;
}

function sameShapeExample(expr: string, answer: number, valid: (example: EasierExample) => boolean): EasierExample | null {
  const numbers = (expr.match(/\d+/g) ?? []).map(Number);
  const lists = numbers.map((n) => candidates(n).filter((v) => !numbers.includes(v)));
  if (lists.some((l) => l.length === 0)) return null;
  const pick = new Array<number>(numbers.length).fill(0);
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    let i = 0;
    const e = expr.replace(/\d+/g, () => String(lists[i][pick[i++]]));
    const worked = e !== expr ? workedWhole(e) : null;
    if (worked && !givesAway(e, worked.value, expr, answer, worked.steps) && !dividesBySelf(worked.steps) && keepsOrder(e, worked.value, expr, answer)) {
      const operation: Operation = { kind: "evaluate", operands: [e] };
      const example: EasierExample = { text: `${e} = ?`, operation, answer: { type: "number", value: worked.value }, steps: worked.steps };
      if (valid(example)) return example;
    }
    let k = numbers.length - 1;
    while (k >= 0 && pick[k] === lists[k].length - 1) pick[k--] = 0;
    if (k < 0) return null;
    pick[k]++;
  }
  return null;
}

const NOT_SMALLER = "the easier example is not smaller than the question";

export function easierForMaya(exampleExpr: string, expr: string): boolean {
  const own = (expr.match(/\d+/g) ?? []).map(Number);
  const made = (exampleExpr.match(/\d+/g) ?? []).map(Number);
  if (shapeOf(exampleExpr) !== shapeOf(expr) || made.length !== own.length || own.length === 0) return false;
  const largest = Math.max(...own);
  const digits = (ns: number[]) => ns.join("").length;
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  return made.every((n, i) => n <= largest && (own[i] >= 10 || n < 10)) && digits(made) <= digits(own) && sum(made) < sum(own);
}

function exampleFor(pkg: OperationPackage, expr: string): EasierExample | null {
  const stored = pkg.easierExample;
  const storedExpr = stored.operation.kind === "evaluate" ? stored.operation.operands[0] : null;
  const storedValue = storedExpr !== null ? workedWhole(storedExpr) : null;
  const answer = pkg.answer.value.type === "number" ? pkg.answer.value.value : NaN;
  if (storedExpr !== null && storedValue && shapeOf(storedExpr) === shapeOf(expr) && !givesAway(storedExpr, storedValue.value, expr, answer, storedValue.steps) &&
    !dividesBySelf(storedValue.steps) &&
    keepsOrder(storedExpr, storedValue.value, expr, answer) && !("values" in stored.operation && stored.operation.values)) return stored;
  const limits = teachingLimits(pkg);
  const check = (made: EasierExample) => checkQuestionPackage({ ...pkg, easierExample: made }, undefined, limits);
  const smaller = sameShapeExample(expr, answer, (made) => check(made).ok);
  if (smaller || !checkQuestionPackage(pkg, undefined, limits).ok) return smaller;
  return sameShapeExample(expr, answer, (made) => {
    const c = check(made);
    return c.ok || (c.status === "failed" && c.reason === NOT_SMALLER && easierForMaya((made.operation as { operands: string[] }).operands[0], expr));
  });
}

type Worked = { teaching: EvaluateTeaching } | { held: string };

const CACHE = new Map<string, Worked>();
const CACHE_SIZE = 64;

export function evaluateTeaching(pkg: OperationPackage): Worked | null {
  if (pkg.operation.kind !== "evaluate") return null;
  const key = JSON.stringify([pkg.text, pkg.operation, pkg.easierExample.operation]);
  const hit = CACHE.get(key);
  if (hit) return hit;
  const worked = teach(pkg);
  if (CACHE.size >= CACHE_SIZE) CACHE.delete(CACHE.keys().next().value!);
  CACHE.set(key, worked);
  return worked;
}

function teach(pkg: OperationPackage): Worked {
  const op = pkg.operation as Extract<Operation, { kind: "evaluate" }>;
  const expr = op.operands[0];
  if (op.values && Object.keys(op.values).length > 0) return { held: "Maya teaches evaluate questions only with no unknowns yet" };
  const steps = workedSteps(op);
  if (!wholeSteps(steps)) return { held: "Maya teaches evaluate questions only with whole numbers yet" };
  const operates = steps.filter((s): s is OperateStep => s.kind === "operate");
  if (operates.length === 0) return { held: "Maya teaches evaluate questions only with an operation to work" };
  const frame = patternOf(pkg) ? null : frameOf(pkg.text, expr, operates);
  if (frame === undefined) return { held: "Maya cannot read this missing-number question yet" };
  const parts: EvaluatePart[] = [];
  for (const [i, step] of operates.entries()) {
    const operation = partOperation(step);
    const method = partMethod(operation);
    if ("held" in method) return { held: `Maya cannot teach ${method.held} in evaluate questions yet` };
    const last = i === operates.length - 1;
    parts.push({
      id: step.id,
      step,
      expr: partText(step),
      operation,
      inner: method.steps,
      columns: method.steps.filter((s) => s.kind !== "result").map((s) => ({ ...s, id: `${step.id}.${s.id}` }) as WorkedStep),
      last,
      before: i === 0 ? expr : operates[i - 1].rest,
      reason: last ? null : reasonOf(step, step.rest, frame !== null, i === 0),
    });
  }
  const example = patternOf(pkg) ? pkg.easierExample : exampleFor(pkg, expr);
  if (!example) return { held: "Maya has no easier example of the same shape for this evaluate question yet" };
  return {
    teaching: {
      parts,
      steps: patternSteps(pkg) ?? parts.flatMap((p) => (p.last ? p.columns : [...p.columns, p.step])),
      frame,
      example,
    },
  };
}

const teachingOf = (pkg: OperationPackage): EvaluateTeaching | null => {
  const t = evaluateTeaching(pkg);
  return t && "teaching" in t ? t.teaching : null;
};

export function evaluateSteps(pkg: OperationPackage): WorkedStep[] | null {
  if (pkg.operation.kind !== "evaluate") return null;
  const claim = pkg.steps.filter((s) => s.kind === "claim-compare");
  return [...(teachingOf(pkg)?.steps ?? pkg.steps.filter((s) => s.kind !== "result" && s.kind !== "claim-compare")), ...claim];
}

export function partAt(pkg: OperationPackage, stepId: string): { part: EvaluatePart; inner: WorkedStep | null; first: boolean } | null {
  const t = teachingOf(pkg);
  if (!t) return null;
  for (const part of t.parts) {
    if (stepId === part.id && !part.last) return { part, inner: null, first: part.columns.length === 0 };
    const at = part.columns.findIndex((c) => c.id === stepId);
    if (at >= 0) return { part, inner: part.inner[at], first: at === 0 };
  }
  return null;
}

export function partPackage(pkg: OperationPackage, part: EvaluatePart): OperationPackage {
  return { ...pkg, operation: part.operation, steps: part.inner, answer: { value: { type: "number", value: part.step.value }, accepted: [], unit: null } };
}

export const evaluateFrame = (pkg: OperationPackage): Frame | null => teachingOf(pkg)?.frame ?? null;

export function closeParts(pkg: OperationPackage, done: string[]): string[] {
  const t = teachingOf(pkg);
  if (!t) return done;
  for (const part of t.parts) {
    if (part.last) continue;
    const ids = part.columns.map((c) => c.id);
    if (done.includes(part.id)) {
      for (const id of ids) if (!done.includes(id)) done.push(id);
    } else if (ids.length > 0 && ids.every((id) => done.includes(id))) done.push(part.id);
  }
  return done;
}

const SIGN_WORDS: Record<Sign, string> = {
  "+": "plus|and|\\+",
  "−": "minus|take away|−|-",
  "×": "times|multiplied by|×|x|\\*",
  "÷": "divided by|÷|/",
};

export function currentPart(pkg: OperationPackage, stepId: string): OperateStep | null {
  const at = partAt(pkg, stepId);
  return at?.inner && !at.part.last ? at.part.step : null;
}

export function partEquationSaid(body: string, step: OperateStep): boolean {
  const m = new RegExp(`^(.+?)\\s*(?:\\s(?:${SIGN_WORDS[step.op]})\\s|(?:${SIGN_WORDS[step.op]}))\\s*(.+?)\\s*(?:\\s(?:is|equals|makes|make)\\s|=)\\s*(.+)$`).exec(body);
  if (!m) return false;
  const [a, b, v] = [m[1], m[2], m[3]].map(plainNumber);
  if (a === null || b === null || v !== step.value) return false;
  const either = step.op === "+" || step.op === "×";
  return (a === step.left && b === step.right) || (either && a === step.right && b === step.left);
}

export function partBoards(pkg: OperationPackage): { partId: string; id: string; operation: string; operands: [number, number]; expr: string; after: string[] }[] {
  const t = teachingOf(pkg);
  if (!t) return [];
  return t.parts.flatMap((p, i) => {
    const layout = LAYOUT[p.operation.kind];
    const after = t.parts.slice(0, i).map((x) => x.id);
    return layout ? [{ partId: p.id, id: `part-${p.id}`, operation: layout, operands: p.operation.operands as [number, number], expr: p.expr, after }] : [];
  });
}

export const partIdOf = (pkg: OperationPackage, stepId: string): string | null => partAt(pkg, stepId)?.part.id ?? null;

export function evaluateModelSteps(pkg: OperationPackage): { id: string; text: string }[] | null {
  const t = teachingOf(pkg);
  if (!t) return null;
  const parts = t.steps.map((s) => {
    const at = partAt(pkg, s.id);
    if (at?.inner) return { id: s.id, text: `${at.part.expr}: ${stepText(at.inner, at.part.operation)}` };
    return { id: s.id, text: stepText(s, pkg.operation) };
  });
  return [...parts, ...pkg.steps.filter((s) => s.kind === "claim-compare").map((s) => ({ id: s.id, text: stepText(s, pkg.operation) }))];
}

export function lastPartStep(pkg: OperationPackage): OperateStep | null {
  const t = teachingOf(pkg);
  const last = t?.parts.at(-1);
  return last && last.last ? last.step : null;
}

export function stepsBeforeLastPart(pkg: OperationPackage): string[] {
  const t = teachingOf(pkg);
  if (!t) return [];
  return t.parts.filter((p) => !p.last).flatMap((p) => [...p.columns.map((c) => c.id), p.id]);
}

const ONE_STEP_SIGN: Partial<Record<Operation["kind"], Sign>> = { add: "+", "decimal-add": "+", subtract: "−", "decimal-subtract": "−", multiply: "×", divide: "÷" };

export function compareEquationSaid(pkg: OperationPackage, body: string, value: number): boolean {
  if (pkg.operation.kind === "evaluate") {
    const last = lastPartStep(pkg);
    return !!last && last.value === value && partEquationSaid(body, last);
  }
  const op = ONE_STEP_SIGN[pkg.operation.kind];
  const [left, right] = pkg.operation.operands;
  if (!op || pkg.operation.operands.length !== 2 || typeof left !== "number" || typeof right !== "number") return false;
  const rule = op === "+" || op === "−" ? "add-subtract" : "multiply-divide";
  return partEquationSaid(body, { id: "claim", kind: "operate", rule, op, left, right, value, rest: String(value) } as OperateStep);
}

export function withEvaluateExample<P extends OperationPackage>(pkg: P): P {
  if (pkg.steps.some((s) => s.kind === "claim-compare")) return pkg;
  const t = teachingOf(pkg);
  return t && t.example !== pkg.easierExample && JSON.stringify(t.example) !== JSON.stringify(pkg.easierExample) ? { ...pkg, easierExample: t.example } : pkg;
}

export function partProblems(operation: Operation): EasierExample[] {
  if (operation.kind !== "evaluate" || operationProblem(operation, MAYA_TEACHING_LIMITS) !== null) return [];
  return workedSteps(operation).flatMap((s) => {
    if (s.kind !== "operate") return [];
    const op = partOperation(s);
    const method = partMethod(op);
    return "steps" in method ? [{ text: partText(s), operation: op, answer: { type: "number" as const, value: s.value }, steps: method.steps }] : [];
  });
}

export function partCovered(pkg: OperationPackage, done: readonly string[], stepId: string): boolean {
  const at = partAt(pkg, stepId);
  if (!at?.inner || at.part.last) return false;
  const part = done.indexOf(at.part.id);
  return part >= 0 && done.indexOf(stepId) > part;
}

export function frameProblems(pkg: OperationPackage): EasierExample[] {
  const t = teachingOf(pkg);
  const last = t?.parts.at(-1);
  if (!t?.frame || !last) return [];
  const { left, right, value } = last.step;
  const operation: Operation = t.frame.verb === "divide" ? { kind: "multiply", operands: [right, value] } : { kind: "subtract", operands: [left, value] };
  if (operationProblem(operation, PART_LIMITS) !== null) return [];
  const steps = workedSteps(operation);
  const result = steps.at(-1);
  return result?.kind === "result" ? [{ text: t.frame.equation, operation, answer: result.value, steps }] : [];
}
