import { computeExprAnswer, type Expr, type ItemForm } from "@/lib/reference-record";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { STORY_SHAPE_ID } from "@/lib/workbook-v2/shapes/story";
import { readExpr, solve } from "@/lib/workbook-v2/themes/solver";
import type { ShapeTry } from "./types";

// What each B2 shape prints, in the words of its own code (src/lib/workbook-v2/shapes). A reason names these bounds.
export const SHAPE_PRINTS: Readonly<Record<string, string>> = {
  "add.column": "two numbers of 1 to 4 digits in columns, the top one not shorter than the other",
  "sub.column": "two numbers of 1 to 4 digits in columns, with a difference of 0 or more",
  "mul.column": "a first number of 2 to 4 digits times 2 to 9, in columns",
  "fact.add": "a + b = □ on one line, each number and the sum up to 20",
  "fact.sub": "a - b = □ on one line, numbers up to 20",
  "fact.mul": "a × b = □ on one line, each number up to 10",
  "add.repeated": "2 to 9 equal numbers from 1 to 10 added on one line",
  "count.skip": "5 to 10 terms that go up or down by a step of 2 to 10, a start up to 100, 1 to 5 blanks and two printed neighbours",
  "missing.factor": "□ × b = c or a × □ = c, the known factor 1 to 10, the missing one 0 to 10 and the product up to 100",
  "missing.addend": "□ + b = c or a + □ = c, numbers up to 20",
  "div.fact": "a ÷ b = □ with nothing left, a divisor of 2 to 10 and a quotient up to 10, in a line or a bracket",
  "div.remainder": "a dividend up to 89 divided by 2 to 9 with a quotient of one digit, in a line or a bracket",
  "div.long": "a dividend of 10 to 999 divided by 2 to 9, in a line or a bracket",
  "place.value": "the digit of each place of a number of 2 to 4 digits",
  "figure.bar": "a bar model of 2 to 6 equal groups with a total to find",
  [STORY_SHAPE_ID]: "a word problem whose formula has whole numbers up to 1,000 and at most 4 operations; the bank must hold a defined question of the same topic for it",
};

const SIGN = { add: "+", sub: "-", mul: "×", div: "÷" } as const;
type Op = keyof typeof SIGN;

// One way to print a question for a shape, and whether the layout is the one that the reference prints.
interface Print { shape: string; rows: string[]; sameLayout: boolean }

const isWhole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isOp = (v: unknown): v is Op => typeof v === "string" && Object.hasOwn(SIGN, v);

function arithPrints(op: Op, nums: number[], form: ItemForm, parts: 1 | 2): Print[] {
  const [a, b] = nums;
  const sign = SIGN[op];
  const line = (shape: string, sameLayout: boolean): Print => ({ shape, rows: [`${nums.join(sign)}=□`], sameLayout });
  const column = (shape: string, sameLayout: boolean): Print => ({ shape, rows: [String(a), `${sign}${b}`], sameLayout });
  if (op === "div") {
    if (nums.length !== 2) return [];
    const blanks = parts === 2 ? "□R□" : "□";
    const rows = form === "bracket" ? [blanks, `${b})${a}`] : [`${a}÷${b}=${blanks}`];
    // A bracket is worked on the page, so the long method comes first. A line is worked in the head.
    const order = form === "bracket" ? ["div.long", "div.remainder", "div.fact"] : ["div.fact", "div.remainder", "div.long"];
    return order.map((shape) => ({ shape, rows, sameLayout: true }));
  }
  const columnShape = { add: "add.column", sub: "sub.column", mul: "mul.column" }[op];
  const factShape = { add: "fact.add", sub: "fact.sub", mul: "fact.mul" }[op];
  if (nums.length > 2) return op === "add" && form === "horizontal" ? [line("add.repeated", true)] : [];
  if (form === "vertical") return [column(columnShape, true), line(factShape, false)];
  if (form === "horizontal") return [line(factShape, true), ...(op === "add" ? [line("add.repeated", true)] : []), column(columnShape, false)];
  return [];
}

// The prints of one question that some shape could read. None: no shape prints questions of this kind.
export function printsOf(expr: Expr, form: ItemForm, parts: 1 | 2): Print[] {
  switch (expr.kind) {
    case "arith":
      return isOp(expr.op) && expr.operands.every(isWhole) ? arithPrints(expr.op, expr.operands as number[], form, parts) : [];
    case "missing": {
      if (!isOp(expr.op) || (expr.op !== "mul" && expr.op !== "add") || form !== "horizontal") return [];
      const cells = expr.operands.map((v) => (v === null ? "□" : isWhole(v) ? String(v) : "?"));
      const shape = expr.op === "mul" ? "missing.factor" : "missing.addend";
      return cells.length === 2 && isWhole(expr.result) ? [{ shape, rows: [`${cells.join(SIGN[expr.op])}=${expr.result}`], sameLayout: true }] : [];
    }
    case "chain":
      return expr.terms.every((t) => t === null || isWhole(t)) ? [{ shape: "count.skip", rows: expr.terms.map((t) => (t === null ? "□" : String(t))), sameLayout: true }] : [];
    default:
      return [];
  }
}

// The answer parts that a shape must give back for the reference question to be the same question.
export function expectedParts(expr: Expr, parts: 1 | 2): string[] | null {
  const answer = computeExprAnswer(expr);
  if (!answer) return null;
  if (answer.kind === "multi") return answer.values.every((v) => v !== null) ? (answer.values as string[]) : null;
  if (answer.quotient !== undefined) return parts === 2 ? [String(answer.quotient), String(answer.remainder ?? 0)] : answer.remainder ? null : [String(answer.quotient)];
  return [answer.value];
}

export interface Tried { shape: string | null; sameLayout: boolean; tries: ShapeTry[] }

// Asks each shape to read the print, as its own second computation does. A shape prints the question only when it reads
// it back with the same answer.
export function tryShapes(expr: Expr, form: ItemForm, parts: 1 | 2): Tried {
  const want = expectedParts(expr, parts);
  const tries: ShapeTry[] = [];
  let found: { shape: string; sameLayout: boolean } | null = null;
  for (const print of printsOf(expr, form, parts)) {
    const shape = SHAPES.get(print.shape);
    if (!shape) throw new Error(`there is no B2 shape "${print.shape}"`);
    const read = shape.solveAgain(print.rows);
    const got = read?.answer.parts.map((p) => p.value) ?? null;
    const result = got === null ? "refuses" : want !== null && got.join() === want.join() ? "prints" : "wrong_answer";
    tries.push({ shape: print.shape, result });
    if (result === "prints" && (!found || (!found.sameLayout && print.sameLayout))) found = { shape: print.shape, sameLayout: print.sameLayout };
  }
  return { shape: found?.shape ?? null, sameLayout: found?.sameLayout ?? false, tries };
}

// A word problem prints through the story row when its formula is one that the story solver works out to the same answer.
export function tryStory(expr: Expr): ShapeTry {
  if (expr.kind !== "word" || typeof expr.expr !== "object" || expr.expr === null || expr.expr.kind !== "arith") return { shape: STORY_SHAPE_ID, result: "refuses" };
  const inner = expr.expr;
  if (!isOp(inner.op) || inner.operands.length < 2 || !inner.operands.every(isWhole)) return { shape: STORY_SHAPE_ID, result: "refuses" };
  const sign = SIGN[inner.op];
  const [first, ...rest] = inner.operands as number[];
  // The formula as a bank row holds it, read by the story code itself.
  const raw = rest.reduce<unknown>((left, n) => ({ op: sign, left, right: { number: n } }), { number: first });
  const formula = readExpr(raw, []);
  if (!formula.ok) return { shape: STORY_SHAPE_ID, result: "refuses" };
  const solved = solve(formula.expr, {});
  const want = computeExprAnswer(inner);
  if (!solved.ok) return { shape: STORY_SHAPE_ID, result: "refuses" };
  return { shape: STORY_SHAPE_ID, result: want?.kind === "single" && want.value === String(solved.value) ? "prints" : "wrong_answer" };
}
