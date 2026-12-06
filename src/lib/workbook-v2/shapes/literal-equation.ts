import { greatestCommonDivisor, type Answer, type Face, type Notation } from "../contract";
import { fraction, lcm } from "./fraction";
import { valueOf } from "./fraction-read";
import { isRecord, type Shape } from "./shape";
import { smallSpace } from "./small-space";

const parameters = ["a", "b", "c"] as const;
interface Question { equation: string }
interface Limits { equations: string[] }
interface Equation { multiplier: number; divisor: number; offset: string; sign: number; rhs: string }

function readEquation(equation: string): Equation | null {
  const one = /^x([+-])([abc])=([abc])$/.exec(equation);
  if (one) return { multiplier: 1, divisor: 1, sign: one[1] === "+" ? 1 : -1, offset: one[2], rhs: one[3] };
  const multiply = /^([2-9])x([+-])([abc])=([abc])$/.exec(equation);
  if (multiply) return { multiplier: Number(multiply[1]), divisor: 1, sign: multiply[2] === "+" ? 1 : -1, offset: multiply[3], rhs: multiply[4] };
  const divided = /^(?:x|\(x([+-])([abc])\))\/([2-9])=([abc]|1[0-2]|[1-9])$/.exec(equation);
  return divided ? { multiplier: 1, divisor: Number(divided[3]), sign: divided[1] === "-" ? -1 : 1, offset: divided[2] ?? "", rhs: divided[4] } : null;
}

interface Term { label: string; coefficient: number }
function solution(terms: readonly Term[], divisor: number): Answer {
  const common = terms.reduce((gcd, term) => greatestCommonDivisor(gcd, term.coefficient), divisor);
  const bottom = divisor / common;
  const output = terms.filter(term => term.coefficient !== 0).map(({ label, coefficient }, i) => {
    const scaled = coefficient / common;
    const sign = scaled < 0 ? "-" : i > 0 ? "+" : "";
    const magnitude = Math.abs(scaled);
    return sign + (label && magnitude === 1 ? "" : String(magnitude)) + label;
  });
  const numerator = output.join("") || "0";
  const value = bottom === 1 ? numerator : (output.length === 1 ? numerator : `(${numerator})`) + "/" + bottom;
  return { parts: [{ name: "x", kind: "simplified-expression", value }] };
}

function answer({ equation }: Question): Answer {
  const { divisor, multiplier, offset, rhs, sign } = readEquation(equation)!;
  const terms: Term[] = parameters.map(label => ({
    label, coefficient: (rhs === label ? divisor : 0) - (offset === label ? sign : 0),
  }));
  if (/^\d/.test(rhs)) terms.push({ label: "", coefficient: Number(rhs) * divisor });
  return solution(terms, multiplier);
}

// Find the effect of x and each parameter by exact numeric substitution in
// the printed equation. The difference is affine, so these values determine it.
function answerFromPrint(equation: string): Answer | null {
  const [left, right] = equation.split("=");
  const difference = `(${left})-(${right})`.replace(/(\d)x/g, "$1×x").replaceAll("/", "÷");
  const at = (active = "") => valueOf(difference.replace(/[abcx]/g, label => label === active ? "1" : "0"));
  const origin = at(), atX = at("x");
  if (!origin || !atX) return null;
  const slope = atX.top * origin.bottom - origin.top * atX.bottom;
  if (slope === BigInt(0)) return null;
  const root = (top: bigint, bottom: bigint) =>
    fraction(Number(-top * origin.bottom * atX.bottom), Number(bottom * slope));
  const constant = root(origin.top, origin.bottom);
  const samples = parameters.map(label => {
    const next = at(label);
    return next ? root(next.top * origin.bottom - origin.top * next.bottom, next.bottom * origin.bottom) : null;
  });
  if (samples.some(value => value === null)) return null;
  const bottom = [constant, ...samples].reduce((common, value) => lcm(common, value?.bottom ?? 1), 1);
  const terms = parameters.map((label, i) => ({ label, coefficient: samples[i]!.top * (bottom / samples[i]!.bottom) }));
  return solution([...terms, { label: "", coefficient: constant.top * (bottom / constant.bottom) }], bottom);
}

const number = (text: number): Notation => ({ kind: "num", text: String(text) });
const variable = (name: string): Notation => ({ kind: "var", name });
function face({ equation }: Question): Face {
  const { multiplier, divisor, offset, sign, rhs } = readEquation(equation)!;
  const terms: Notation[] = multiplier > 1 ? [number(multiplier), variable("x")] : [variable("x")];
  if (offset) terms.push({ kind: "sign", sign: sign === 1 ? "+" : "−" }, variable(offset));
  const sum: Notation = terms.length === 1 ? terms[0] : { kind: "row", items: terms };
  const left: Notation = divisor > 1 ? { kind: "frac", form: "stacked", num: sum, den: number(divisor) } : sum;
  const right = /^\d/.test(rhs) ? number(Number(rhs)) : variable(rhs);
  return { kind: "equation", tokens: [
    { notation: { kind: "row", items: [left, { kind: "sign", sign: "=" }, right] } },
    { text: "x" }, { blank: "x" },
  ] };
}

export const literalEquation: Shape<Limits, Question> = {
  id: "eq.literal",
  version: 1,
  answerKind: "simplified-expression",
  readLimits(raw) {
    if (!isRecord(raw)) return { ok: false, problem: "the limits must be an object" };
    const extra = Object.keys(raw).find(name => name !== "equations");
    if (extra !== undefined) return { ok: false, problem: `unknown limit "${extra}"` };
    if (!Array.isArray(raw.equations) || !raw.equations.length || raw.equations.length > 256) {
      return { ok: false, problem: "equations must list from 1 to 256 symbolic equations in x" };
    }
    const equations = new Set<string>();
    for (const equation of raw.equations as unknown[]) {
      if (typeof equation !== "string" || !readEquation(equation) || equations.has(equation)) {
        return { ok: false, problem: "equations must be distinct and use an offset, a divisor, or a multiplier with an offset" };
      }
      equations.add(equation);
    }
    return { ok: true, limits: { equations: [...equations] } };
  },
  ...smallSpace({
    list: ({ equations }: Limits) => equations.map(equation => ({ equation })),
    item: question => ({ question, answer: answer(question) }),
    difficulty({ equation }) {
      const { multiplier, divisor, offset, sign } = readEquation(equation)!;
      const complexity = multiplier > 1 ? 2 : divisor > 1 ? 1 : 0;
      return 100 * complexity + 10 * Number(Boolean(offset)) + multiplier + divisor + Number(sign === -1);
    },
    width: question => answer(question).parts[0].value.length,
  }),
  answer,
  face,
  steps(question) {
    const value = answer(question).parts[0].value;
    return [{ text: `${question.equation}, x = ${value}`, marks: [] }, { text: value, marks: [] }];
  },
  solveAgain(rows) {
    const [row, ...more] = rows;
    const printed = more.length === 0 && row?.endsWith("x□") ? row.slice(0, -2) : null;
    if (!printed || printed !== printed.trim() || /\d\s+\d/.test(printed)) return null;
    const equation = printed.replaceAll("−", "-").replaceAll("⁄", "/").replace(/\s+/g, "");
    if (!readEquation(equation)) return null;
    const key = answerFromPrint(equation);
    return key ? { question: { equation }, answer: key } : null;
  },
};
