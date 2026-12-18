import { add, divide, expressionFace, fractionAnswer, multiply, simplestText, subtract, type Fraction } from "./fraction";
import { expressionOf, improperOf, isSame, simplestOf, valueOf } from "./fraction-read";
import { evaluateExpression, expressionTokens } from "./rational-expression";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { equation: string }
interface Limits { equations: string[] }

const operation = { "+": add, "-": subtract, "×": multiply, "÷": divide };
type Operator = keyof typeof operation;
const isOperator = (token: string): token is Operator => Object.hasOwn(operation, token);
const precedence = (op: Operator) => op === "+" || op === "-" ? 1 : 2;
const show = (tokens: readonly string[]) => tokens.join(" ").replaceAll("( ", "(").replaceAll(" )", ")");
const signed = (f: Fraction) => f.top < 0 ? `-${simplestText({ top: -f.top, bottom: f.bottom })}` : simplestText(f);
const answerOf = (value: string) => fractionAnswer("fraction", value);

export function givenFractionExpression(equation: string): { given: string; left: string } | null {
  const read = /^x = ([0-9 /]+)\. Work out ([0-9x /+×÷()-]+)$/.exec(equation);
  if (!read || equation.length > 80 || equation.includes("  ")) return null;
  const [, given, left] = read;
  return given.trim() === given && left.trim() === left && equationTokens(left) && expressionTokens(given) ? { given, left } : null;
}

function sidesOf(equation: string) {
  const open = givenFractionExpression(equation);
  if (open) return { ...open, right: null };
  if (equation.length > 80 || equation.trim() !== equation || equation.includes("  ") || !/^[0-9x ,/+=×÷()-]+$/.test(equation)) return null;
  const [left, right, given, ...more] = equation.split(" = ");
  if (!left || !right || more.length || [...left].filter(c => c === "x").length !== 1) return null;
  if (given === undefined) return right.includes("x") ? null : { left, right, given: null };
  const match = /^(.*), x$/.exec(right);
  return match && given && !match[1].includes("x") && !given.includes("x") ? { left, right: match[1], given } : null;
}

function equationTokens(left: string): string[] | null {
  const sentinel = ["997", "998", "999"].find(value => !left.includes(value));
  if (!sentinel || !/(^|[ (])x($|[ )])/.test(left)) return null;
  const tokens = expressionTokens(left.replace("x", sentinel));
  return tokens?.filter(token => token === sentinel).length === 1
    ? tokens.map(token => token === sentinel ? "x" : token) : null;
}

function splitAt(tokens: readonly string[]) {
  let depth = 0;
  let split: { index: number; op: Operator } | undefined;
  for (const [index, token] of tokens.entries()) {
    if (token === "(") depth++;
    else if (token === ")") depth--;
    else if (depth === 0 && isOperator(token) && (!split || precedence(token) <= precedence(split.op))) split = { index, op: token };
    if (depth < 0) return null;
  }
  return depth === 0 ? split : null;
}

function inverseStep(op: Operator, variableLeft: boolean, target: Fraction, known: Fraction) {
  if (op === "×" && known.top === 0 || op === "÷" && (known.top === 0 || !variableLeft && target.top === 0)) return null;
  if (op === "+") return { left: target, op: "-" as const, right: known };
  if (op === "-") return variableLeft ? { left: target, op: "+" as const, right: known } : { left: known, op: "-" as const, right: target };
  if (op === "×") return { left: target, op: "÷" as const, right: known };
  return variableLeft ? { left: target, op: "×" as const, right: known } : { left: known, op: "÷" as const, right: target };
}

function isolate(tokens: readonly string[], target: Fraction, lines: string[]): Fraction | null {
  if (tokens.length === 1) return tokens[0] === "x" ? target : null;
  const split = splitAt(tokens);
  if (split === null) return null;
  if (!split) return tokens[0] === "(" && tokens.at(-1) === ")" ? isolate(tokens.slice(1, -1), target, lines) : null;
  const left = tokens.slice(0, split.index), right = tokens.slice(split.index + 1);
  const variableLeft = left.includes("x");
  const variable = variableLeft ? left : right;
  const known = evaluateExpression(show(variableLeft ? right : left));
  const step = known && inverseStep(split.op, variableLeft, target, known);
  if (!step) return null;
  const next = operation[step.op](step.left, step.right);
  if (next.top < 0) return null;
  lines.push(`${signed(step.left)} ${step.op} ${signed(step.right)} = ${signed(next)}`);
  return isolate(variable, next, lines);
}

function worked(equation: string) {
  const prompt = sidesOf(equation);
  if (!prompt) return null;
  const { left, right, given } = prompt;
  const tokens = equationTokens(left);
  if (!tokens) return null;
  try {
    const rightValue = right === null ? null : evaluateExpression(right);
    if (right !== null && !rightValue) return null;
    const lines: string[] = [];
    const x = given ? evaluateExpression(given) : rightValue && isolate(tokens, rightValue, lines);
    if (!x || x.top < 0) return null;
    const written = left.replace("x", `(${signed(x)})`);
    const check = evaluateExpression(written);
    if (!check || rightValue && (check.top !== rightValue.top || check.bottom !== rightValue.bottom)) return null;
    const value = signed(given ? check : x);
    return { value, lines: [...lines, `${written} = ${signed(check)}`, value] };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}

function readAnswer(question: Question): string | null {
  const prompt = sidesOf(question.equation);
  if (!prompt) return null;
  const { left, right, given } = prompt;
  if (right === null && given) {
    const value = valueOf(left.replace("x", `(${given})`));
    return value ? simplestOf(value) : null;
  }
  if (right === null || !equationTokens(left) || !expressionTokens(right) || given !== null && !expressionTokens(given)) return null;
  const difference = (x: string) => valueOf(`(${left.replace("x", `(${x})`)}) - (${right})`);
  if (given) {
    const target = valueOf(right), check = difference(given);
    return target && check?.top === BigInt(0) ? simplestOf(target) : null;
  }
  const samples: { x: number; value: NonNullable<ReturnType<typeof valueOf>> }[] = [];
  const sampleBound = 3 + [...left].filter(token => token === "÷").length;
  for (let x = 0; x < sampleBound && samples.length < 3; x++) {
    const value = difference(String(x));
    if (value) samples.push({ x, value });
  }
  const [first, second, third] = samples;
  if (!first || !second || !third || isSame(second.value, third.value)) return null;

  const [a, b, c] = samples.map(({ value }) => `(${improperOf(value)})`);
  const step1 = second.x - first.x;
  const step2 = third.x - first.x;
  const d = valueOf(`((${c} - ${a}) ÷ ${step2} - (${b} - ${a}) ÷ ${step1}) ÷ (${b} - ${c})`);
  const root = d && valueOf(`${first.x} - ${a} ÷ ((${b} - ${a}) ÷ ${step1} + ${b} × (${improperOf(d)}))`);
  return root && difference(improperOf(root))?.top === BigInt(0) ? simplestOf(root) : null;
}

const printedPrompt = (equation: string) => givenFractionExpression(equation) ? equation
  : equation + (sidesOf(equation)?.given === null ? ", x" : ", value");
function difficulty({ equation }: Question): number {
  const prompt = givenFractionExpression(equation);
  if (!prompt) return equation.length;
  const exact = valueOf(prompt.left.replace("x", `(${prompt.given})`));
  if (!exact) return equation.length;
  const value = exact.bottom === BigInt(1) ? String(exact.top) : improperOf(exact);
  return `${prompt.left} = ${value}, x = ${prompt.given}`.length;
}
const workOf = ({ equation }: Question) => {
  const result = worked(equation);
  if (!result) throw new Error("Invalid inverse fraction equation");
  return result;
};

export const fractionInverseEquation: Shape<Limits, Question> = {
  id: "eq.fraction-inverse",
  version: 1,
  answerKind: "fraction",
  readLimits(raw) {
    return readLimitsThat<Limits>(readLimitFields(raw, {}, {}, {}, {
      equations(row) {
        const list = row.equations;
        if (!Array.isArray(list) || !list.length || list.length > 100) return { problem: "equations must contain 1 to 100 questions" };
        for (const [i, value] of list.entries()) {
          if (typeof value !== "string" || !worked(value)) return { problem: "equations must have one missing or given value and an exact answer" };
          if (i && list[i - 1] >= value) return { problem: "equations must be sorted and unique" };
        }
        return { value: [...list] };
      },
    }), limits => limits.equations.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.equations.map(equation => ({ equation })),
    item: question => ({ question, answer: answerOf(workOf(question).value) }),
    difficulty,
    width: question => Math.max(printedPrompt(question.equation).length, workOf(question).value.length),
  }),
  face: ({ equation }) => expressionFace(printedPrompt(equation)),
  answer: question => answerOf(workOf(question).value),
  steps: question => workOf(question).lines.map(text => ({ text, marks: [] })),
  solveAgain(rows) {
    const printed = expressionOf(rows)?.replace(/[−–]/g, "-").replaceAll("⁄", "/");
    const match = printed && /^(.*), (x|value)$/.exec(printed);
    if (!printed || !match && !givenFractionExpression(printed)) return null;
    const question = { equation: match?.[1] ?? printed };
    if (printed !== printedPrompt(question.equation)) return null;
    const value = readAnswer(question);
    return value === null ? null : { question, answer: answerOf(value) };
  },
};
