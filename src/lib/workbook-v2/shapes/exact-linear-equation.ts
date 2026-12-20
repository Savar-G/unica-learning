import type { Answer } from "../contract";
import { addExact, affineExpression } from "./affine-expression";
import { divide, fraction, simplestText, type Fraction } from "./fraction";
import { expressionOf, valueOf, type Exact } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";

interface Question { equation: string }
interface Limits { equations: string[] }

export const normalizeLinearEquation = (text: string) => text.replace(/[−–]/g, "-").replace(/⁄/g, "/");
const signed = ({ top, bottom }: Fraction) => (top < 0 ? "-" : "") + simplestText({ top: Math.abs(top), bottom });
const wrapped = (value: Fraction) => value.top < 0 ? `(${signed(value)})` : signed(value);
const key = (value: string): Answer => ({ parts: [{ name: "x", kind: "fraction", value }] });
const opposite = ({ top, bottom }: Fraction) => ({ top: -top, bottom });

function equationsSides(equation: string): [string, string] | null {
  const [left, right, ...more] = equation.split(" = ");
  return left && right && !more.length && left.trim() === left && right.trim() === right && equation.includes("x") ? [left, right] : null;
}

function solution(equation: string) {
  const sides = equationsSides(equation);
  if (!sides || sides.some(side => explicitSide(side) === null)) return null;
  const left = affineExpression(sides[0]), right = affineExpression(sides[1]);
  if (!left || !right) return null;
  try {
    const coefficient = addExact(left.coefficient, opposite(right.coefficient));
    if (coefficient.top === 0) return null;
    const constant = addExact(right.constant, opposite(left.constant));
    const x = divide(constant, coefficient);
    return { coefficient, constant, left: left.constant, right: right.constant, x };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}

function work(equation: string) {
  const result = solution(equation);
  if (!result) throw new Error("Invalid linear equation");
  return result;
}
const answer = ({ equation }: Question) => key(signed(work(equation).x));

function explicitSide(text: string): string | null {
  if (text.length > 64 || /[\d.]\s+[\d.]/.test(text)) return null;
  const compact = text.replace(/\s+/g, "");
  if (!/^[x0-9.()+\-/]+$/.test(compact) || /(?:^|\()--|x(?=[x(])/.test(compact)) return null;
  const scalars = compact.replace(/\(([1-9]\d?\/[1-9]\d?)\)(?=[x(])/g, "($1)×");
  if (/\)(?=[x(\d])|\/(?![1-9]\d?(?:[-+)]|$))/.test(scalars)) return null;
  return scalars.replace(/(\d)(?=[x(])/g, "$1×").replaceAll("/", "÷");
}

function solveAgain(rows: readonly string[]) {
  const printed = expressionOf(rows);
  if (!printed?.endsWith(", x")) return null;
  const equation = normalizeLinearEquation(printed.slice(0, -3));
  const sides = equationsSides(equation);
  if (!sides) return null;
  const leftText = explicitSide(sides[0]), rightText = explicitSide(sides[1]);
  if (!leftText || !rightText) return null;
  const quote = ({ top, bottom }: Exact) => `(${top}/${bottom})`;
  const difference = (x: string) => {
    const left = valueOf(leftText.replaceAll("x", `(${x})`), true);
    const right = valueOf(rightText.replaceAll("x", `(${x})`), true);
    return left && right ? valueOf(`${quote(left)} - ${quote(right)}`, true) : null;
  };
  const zero = difference("0"), one = difference("1");
  if (!zero || !one || zero.top * one.bottom === one.top * zero.bottom) return null;
  const x = valueOf(`-${quote(zero)} ÷ (${quote(one)} - ${quote(zero)})`, true);
  if (!x || difference(`${x.top}/${x.bottom}`)?.top !== BigInt(0)) return null;
  const exact = fraction(Number(x.top), Number(x.bottom));
  return { question: { equation }, answer: key(signed(exact)) };
}

const difficulty = ({ equation }: Question) => {
  const terms = equation.match(/[-+]/g)?.length ?? 0;
  const product = equation.match(/\d\(|\)\(/g)?.length ?? 0;
  return terms + product * 3 + (equation.match(/[/.]/g)?.length ?? 0) * 4;
};

export const exactLinearEquation: Shape<Limits, Question> = {
  id: "eq.linear-exact",
  version: 1,
  answerKind: "fraction",
  readLimits(raw) {
    const fields = readLimitFields(raw, {}, {}, {}, {
      equations(row) {
        const list = row.equations;
        if (!Array.isArray(list) || list.length < 1 || list.length > 100) return { problem: "equations must contain 1 to 100 questions" };
        for (const [i, text] of list.entries()) {
          if (typeof text !== "string" || normalizeLinearEquation(text) !== text || text.trim() !== text ||
              /\s{2,}|[^ -~]/.test(text) || !solution(text)) return { problem: "equations contains an invalid equation or one without a unique solution" };
          if (i && list[i - 1] >= text) return { problem: "equations must be sorted and unique" };
        }
        return { value: [...list] };
      },
    });
    return readLimitsThat<Limits>(fields, limits => limits.equations.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.equations.map(equation => ({ equation })),
    item: question => ({ question, answer: answer(question) }),
    difficulty,
    width: q => Math.max(q.equation.length + 3, signed(work(q.equation).x).length),
  }),
  answer,
  face: ({ equation }) => ({ kind: "equation", tokens: [{ text: `${equation}, x` }, { text: "=" }, { blank: "x" }] }),
  solveAgain,
  workedSteps(question) {
    const { equation } = question;
    const { left, right, coefficient, constant, x } = work(equation);
    const result = signed(x);
    const step = (text: string) => ({ text, marks: [] });
    const finish = [step(`x = ${result}`), step(result)];
    const fractions = /^\((x [+-] \d+)\)\/(\d+) - \((x [+-] \d+)\)\/(\d+) = (\d+)$/.exec(equation);
    if (fractions && Number(fractions[4]) % Number(fractions[2]) === 0) {
      const multiple = Number(fractions[4]);
      const left = affineExpression(equation.split(" = ")[0])!;
      const expanded = `${signed(fraction(left.coefficient.top * multiple, left.coefficient.bottom)) === "1" ? "" :
        signed(fraction(left.coefficient.top * multiple, left.coefficient.bottom))}x + ${signed(fraction(left.constant.top * multiple, left.constant.bottom))}`;
      return [
        step(`Multiply both sides by ${multiple}: ${multiple / Number(fractions[2])}(${fractions[1]}) - (${fractions[3]}) = ${multiple * Number(fractions[5])}.`),
        step(`Expand: ${expanded} = ${multiple * Number(fractions[5])}.`), ...finish,
      ];
    }
    const scalar = /^x\/(\d+) ([+-]) (\d+) = (\d+)$/.exec(equation);
    if (scalar) return [
      step(`Subtract: ${signed(right)} - ${wrapped(left)} = ${signed(constant)}.`),
      step(`Multiply by ${scalar[1]}: ${signed(constant)} × ${scalar[1]} = ${result}.`), ...finish,
    ];
    const sides = equationsSides(equation)!;
    const distributed = /\d\(/.test(sides[0]) ? affineExpression(sides[0]) : null;
    const term = (value: Fraction) => `${value.top === value.bottom ? "" : value.top === -value.bottom ? "-" : signed(value)}x`;
    const collect = step(`Collect: ${term(coefficient)} = ${signed(constant)}.`);
    if (distributed) return [
      step(`Distribute: ${term(distributed.coefficient)} ${left.top < 0 ? "-" : "+"} ${signed(fraction(Math.abs(left.top), left.bottom))} = ${sides[1]}.`),
      collect, ...finish,
    ];
    if (/^[0-9]*x [+-] \d+ = [0-9]*x [+-] \d+$/.test(equation)) {
      const [a, b] = sides.map(side => affineExpression(side)!.coefficient);
      return [step(`Collect: ${term(a)} - ${term(b)} = ${term(coefficient)} and ${signed(right)} - ${wrapped(left)} = ${signed(constant)}.`),
        collect, ...finish];
    }
    const divided = /^x\s*\/\s*(\d+)\s*=/.exec(equation);
    return divided ? [step(`Multiply both sides by ${divided[1]}: x = ${result}`), step(result)] : this.steps(question);
  },
  steps({ equation }) {
    const { left, right, coefficient, constant, x } = work(equation);
    return [
      `${wrapped(right)} - ${wrapped(left)} = ${signed(constant)}`,
      `${wrapped(constant)} ÷ ${wrapped(coefficient)} = ${signed(x)}`,
      signed(x),
    ].map(text => ({ text, marks: [] }));
  },
};
