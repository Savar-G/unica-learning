import {
  equivalent,
  operationResult,
  type AnswerValue,
  type EasierExample,
  type FractionOperand,
  type FractionParts,
  type Operation,
  type OperationPackage,
  type WorkedStep,
} from "@/lib/question-package";

type Pair = Extract<Operation, { kind: "fraction-add" | "fraction-subtract" }>;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;
const parts = (numerator: number, denominator: number): FractionParts => ({ numerator, denominator });

function split(v: FractionOperand): { whole: number; part: FractionParts | null } {
  if (v.type === "number") return { whole: v.value, part: null };
  if (v.type === "fraction") return { whole: 0, part: parts(v.numerator, v.denominator) };
  return { whole: v.whole, part: parts(v.numerator, v.denominator) };
}

const isPair = (op: Operation): op is Pair => op.kind === "fraction-add" || op.kind === "fraction-subtract";

export const isMixedOperation = (op: Operation): op is Pair => isPair(op) && op.operands.some((o) => o.type !== "fraction");

export function partPairs(op: Pair): AnswerValue[][] {
  const [x, y] = op.operands.map(split);
  const number = (value: number): AnswerValue => ({ type: "number", value });
  return [
    ...(x.whole > 0 && y.whole > 0 ? [[number(x.whole), number(y.whole)]] : []),
    ...(x.part && y.part ? [[{ type: "fraction" as const, ...x.part }, { type: "fraction" as const, ...y.part }]] : []),
    ...(x.part && y.part && x.part.denominator === y.part.denominator ? [[number(x.part.numerator), number(y.part.numerator)]] : []),
  ];
}

type Halves = { whole: number; part: FractionParts | null };

function joined(a: Halves, b: Halves, sign: 1 | -1): AnswerValue & { type: "fraction" } {
  const x = a.part ?? parts(0, 1), y = b.part ?? parts(0, 1);
  const denominator = lcm(x.denominator, y.denominator);
  return { type: "fraction", numerator: (a.whole + sign * b.whole) * denominator + x.numerator * (denominator / x.denominator) + sign * y.numerator * (denominator / y.denominator), denominator };
}

export function partialResults(op: Pair): AnswerValue[] {
  const [x, y] = op.operands.map(split);
  const sign = op.kind === "fraction-add" ? 1 : -1;
  const half = (a: Halves, b: Halves) => (b.whole > 0 && b.part ? [joined(a, { ...b, part: null }, sign), joined(a, { ...b, whole: 0 }, sign)] : []);
  return [...half(x, y), ...(sign === 1 ? half(y, x) : [])].filter((v) => v.numerator > 0);
}

export function reversedPart(op: Pair): AnswerValue | null {
  const [x, y] = op.operands.map(split);
  if (op.kind !== "fraction-subtract" || !x.part || !y.part) return null;
  const back = joined({ whole: 0, part: y.part }, { whole: 0, part: x.part }, -1);
  return back.numerator > 0 ? back : null;
}

function common(a: FractionParts, b: FractionParts, out: WorkedStep[]): [FractionParts, FractionParts] {
  if (a.denominator === b.denominator) return [a, b];
  const d = lcm(a.denominator, b.denominator);
  const factors = [d / a.denominator, d / b.denominator];
  const to: [FractionParts, FractionParts] = [parts(a.numerator * factors[0], d), parts(b.numerator * factors[1], d)];
  out.push({ id: "common", kind: "common-denominator", from: [a, b], denominator: d, factors, to });
  return to;
}

function addSteps(op: Pair): { steps: WorkedStep[]; whole: number; rest: FractionParts } | null {
  const [x, y] = op.operands.map(split);
  const steps: WorkedStep[] = [];
  let rest: FractionParts;
  if (x.part && y.part) {
    const [a, b] = common(x.part, y.part, steps);
    rest = parts(a.numerator + b.numerator, a.denominator);
    steps.push({ id: "combine", kind: "combine-numerators", op: "add", numerators: [a.numerator, b.numerator], denominator: a.denominator, numerator: rest.numerator });
  } else {
    const only = x.part ?? y.part;
    if (!only) return null;
    rest = only;
  }
  let whole = x.whole + y.whole;
  if (x.whole > 0 && y.whole > 0) steps.push({ id: "wholes", kind: "combine-wholes", op: "add", wholes: [x.whole, y.whole], total: whole });
  if (rest.numerator >= rest.denominator) {
    const left = parts(rest.numerator - rest.denominator, rest.denominator);
    steps.push({ id: "regroup", kind: "regroup-fraction", from: rest, whole, rest: left, total: whole + 1 });
    whole += 1;
    rest = left;
  }
  return { steps, whole, rest };
}

function subtractSteps(op: Pair): { steps: WorkedStep[]; whole: number; rest: FractionParts } | null {
  const [x, y] = op.operands.map(split);
  if (!y.part) {
    if (!x.part || y.whole === 0) return null;
    const whole = x.whole - y.whole;
    return { steps: [{ id: "wholes", kind: "combine-wholes", op: "subtract", wholes: [x.whole, y.whole], total: whole }], whole, rest: x.part };
  }
  const steps: WorkedStep[] = [];
  const [first, b] = x.part ? common(x.part, y.part, steps) : [parts(0, y.part.denominator), y.part];
  let a = first;
  let whole = x.whole;
  if (a.numerator < b.numerator) {
    if (whole < 1) return null;
    const to = parts(a.numerator + a.denominator, a.denominator);
    steps.push({ id: "borrow", kind: "borrow-whole", whole, from: a, to, left: whole - 1 });
    whole -= 1;
    a = to;
  }
  const rest = parts(a.numerator - b.numerator, a.denominator);
  steps.push({ id: "combine", kind: "combine-numerators", op: "subtract", numerators: [a.numerator, b.numerator], denominator: a.denominator, numerator: rest.numerator });
  if (y.whole > 0) {
    steps.push({ id: "wholes", kind: "combine-wholes", op: "subtract", wholes: [whole, y.whole], total: whole - y.whole });
    whole -= y.whole;
  }
  return { steps, whole, rest };
}

export function mixedSteps(op: Operation): WorkedStep[] | null {
  if (!isMixedOperation(op)) return null;
  const work = op.kind === "fraction-add" ? addSteps(op) : subtractSteps(op);
  if (!work || work.whole < 0 || work.steps.length === 0) return null;
  const { steps, whole, rest } = work;
  if (rest.numerator === 0 && !steps.some((s) => s.kind === "regroup-fraction")) return null;
  const g = gcd(rest.numerator, rest.denominator);
  const last = g > 1 && rest.numerator > 0 ? parts(rest.numerator / g, rest.denominator / g) : rest;
  if (last !== rest) steps.push({ id: "simplify", kind: "simplify", from: rest, divisor: g, to: last });
  const value = rest.numerator === 0 ? { type: "number" as const, value: whole }
    : whole === 0 ? { type: "fraction" as const, ...last } : { type: "mixed" as const, whole, ...last };
  const result = operationResult(op);
  if (!equivalent(value, result)) return null;
  return [...steps, { id: "result", kind: "result", value: result }];
}

const viewed = (steps: WorkedStep[]) => steps.some((s) => s.kind === "combine-wholes" || s.kind === "regroup-fraction" || s.kind === "borrow-whole");

function exampleView(e: EasierExample): EasierExample | null {
  if (!isMixedOperation(e.operation)) return e;
  if (viewed(e.steps)) return e;
  const steps = mixedSteps(e.operation);
  return steps ? { ...e, steps } : null;
}

export function mixedView<P extends OperationPackage>(pkg: P): P {
  if (!pkg.id.startsWith("v2:") || !isMixedOperation(pkg.operation) || viewed(pkg.steps)) return pkg;
  const steps = mixedSteps(pkg.operation);
  const easierExample = exampleView(pkg.easierExample);
  return steps && easierExample ? { ...pkg, steps, easierExample } : pkg;
}
