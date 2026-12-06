import type { Answer } from "../contract";
import { divide, multiply, simplestText, type Fraction } from "./fraction";
import { simplestOf, valueOf, type Exact } from "./fraction-read";
import { readLimitFields, readLimitsThat, type Shape } from "./shape";
import { smallSpace } from "./small-space";
import { difference, readLinearForm } from "./two-variable-form";

interface Question { system: string }
interface Limits { systems: string[] }
type Sides = [string, string];

export const normalizeTwoVariableSystem = (text: string) => text.replace(/[−–]/g, "-").replace(/⁄/g, "/");
const signed = ({ top, bottom }: Fraction) => (top < 0 ? "-" : "") + simplestText({ top: Math.abs(top), bottom });
const wrap = (number: Fraction) => number.top < 0 ? `(${signed(number)})` : signed(number);
const key = (x: string, y: string): Answer => ({ parts: [{ name: "answer", kind: "solution-pair", value: `(${x}, ${y})` }] });

function splitSystem(system: string): [Sides, Sides] | null {
  const equations = system.split(/; ?/);
  if (equations.length !== 2 || system.length > 90 || !system.includes("x") || !system.includes("y")) return null;
  const [a, b] = equations.map(equation => equation.split("="));
  if (a.length !== 2 || b.length !== 2 || [...a, ...b].some(side => !side || side.trim() !== side)) return null;
  return [[a[0], a[1]], [b[0], b[1]]];
}

/** Make scalar products and divisions explicit for the independent numeric reader. */
function explicit(text: string): string | null {
  const compact = text.replace(/\s+/g, "");
  if (!/^[xy0-9.()+\-/]+$/.test(compact) || /(?:^|\()--|[xy](?=[xy(])/.test(compact)) return null;
  const scalars = compact.replace(/\(([1-9]\d?\/[1-9]\d?)\)(?=[xy(])/g, "($1)×");
  if (/\)(?=[xy(\d])|\/(?![1-9]\d?(?:[-+)]|$))/.test(scalars)) return null;
  return scalars.replace(/(\d)(?=[xy(])/g, "$1×").replaceAll("/", "÷");
}

function work(system: string) {
  const sides = splitSystem(system);
  if (!sides || sides.flat().some(side => explicit(side) === null)) return null;
  try {
    const [a1, a2, b1, b2] = sides.flat().map(readLinearForm);
    if (!a1 || !a2 || !b1 || !b2) return null;
    const ax = difference(a1.x, a2.x), ay = difference(a1.y, a2.y), u = difference(a2.constant, a1.constant);
    const bx = difference(b1.x, b2.x), by = difference(b1.y, b2.y), v = difference(b2.constant, b1.constant);
    const determinant = difference(multiply(ax, by), multiply(bx, ay));
    if (!determinant.top) return null;
    const xTop = difference(multiply(u, by), multiply(v, ay));
    const yTop = difference(multiply(ax, v), multiply(bx, u));
    return { determinant, xTop, yTop, x: divide(xTop, determinant), y: divide(yTop, determinant) };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}

function required(system: string) {
  const result = work(system);
  if (!result) throw new Error("Invalid two-variable system");
  return result;
}

const answer = ({ system }: Question) => {
  const { x, y } = required(system);
  return key(signed(x), signed(y));
};
const quoted = ({ top, bottom }: Exact) => `(${top}/${bottom})`;
const calc = (text: string) => valueOf(text, true);
const zero = BigInt(0);

/** Read the two printed equations by evaluating each on three points, then eliminate and verify by substitution. */
function fromPrint(system: string): Answer | null {
  const sides = splitSystem(system);
  if (!sides) return null;
  const [a, b, c, d] = sides.flat().map(explicit);
  if (!a || !b || !c || !d) return null;
  function at(left: string, right: string, x: string, y: string): Exact | null {
    const values = [left, right].map(text => calc(text.replaceAll("x", x).replaceAll("y", y)));
    const [lhs, rhs] = values;
    return lhs && rhs ? calc(`${quoted(lhs)} - ${quoted(rhs)}`) : null;
  }
  function coefficients(left: string, right: string) {
    const constant = at(left, right, "(0)", "(0)");
    const x = at(left, right, "(1)", "(0)"), y = at(left, right, "(0)", "(1)");
    if (!constant || !x || !y) return null;
    const xCoefficient = calc(`${quoted(x)} - ${quoted(constant)}`);
    const yCoefficient = calc(`${quoted(y)} - ${quoted(constant)}`);
    return xCoefficient && yCoefficient ? [quoted(xCoefficient), quoted(yCoefficient), quoted(constant)] as const : null;
  }
  const first = coefficients(a, b), second = coefficients(c, d);
  if (!first || !second) return null;
  const [ax, ay, u] = first, [bx, by, v] = second;
  const denominator = calc(`${ax} × ${by} - ${bx} × ${ay}`);
  if (!denominator || denominator.top === zero) return null;
  const y = calc(`(${bx} × ${u} - ${ax} × ${v}) ÷ ${quoted(denominator)}`);
  if (!y) return null;
  const [coefficient, other, constant] = calc(ax)?.top === zero ? [bx, by, v] : [ax, ay, u];
  const x = calc(`(-${constant} - ${other} × ${quoted(y)}) ÷ ${coefficient}`);
  if (!x || at(a, b, quoted(x), quoted(y))?.top !== zero || at(c, d, quoted(x), quoted(y))?.top !== zero) return null;
  const text = (value: Exact) => (value.top < zero ? "-" : "") + simplestOf({ top: value.top < zero ? -value.top : value.top, bottom: value.bottom });
  return key(text(x), text(y));
}

export const twoVariableSystem: Shape<Limits, Question> = {
  id: "sys2.two-variable",
  version: 1,
  answerKind: "solution-pair",
  readLimits(raw) {
    const fields = readLimitFields(raw, {}, {}, {}, {
      systems(row) {
        const list = row.systems;
        if (!Array.isArray(list) || list.length < 1 || list.length > 100) return { problem: "systems must contain 1 to 100 questions" };
        for (const [i, system] of list.entries()) {
          if (typeof system !== "string" || normalizeTwoVariableSystem(system) !== system || !work(system) ||
              /\s{2,}|[^ -~]/.test(system)) return { problem: "systems contains an invalid pair of equations or a pair without a unique solution" };
          if (i && list[i - 1] >= system) return { problem: "systems must be sorted and unique" };
        }
        return { value: [...list] };
      },
    });
    return readLimitsThat<Limits>(fields, limits => limits.systems.length);
  },
  ...smallSpace({
    list: (limits: Limits) => limits.systems.map(system => ({ system })),
    item: question => ({ question, answer: answer(question) }),
    difficulty: ({ system }) => system.replace(/\d+/g, "n").length + (system.match(/[/.]/g)?.length ?? 0) * 3,
    width: q => Math.max(q.system.length, answer(q).parts[0].value.length),
  }),
  answer,
  face: ({ system }) => ({ kind: "equation", tokens: [{ text: system }, { text: ":" }, { blank: "answer" }] }),
  solveAgain(rows) {
    const printed = rows.length === 1 ? rows[0] : undefined;
    if (!printed?.endsWith(":□")) return null;
    const system = normalizeTwoVariableSystem(printed.slice(0, -2));
    const answer = fromPrint(system);
    return answer ? { question: { system }, answer } : null;
  },
  steps({ system }) {
    const { determinant, xTop, yTop, x, y } = required(system);
    return [
      `${wrap(xTop)} ÷ ${wrap(determinant)} = ${signed(x)}`,
      `${wrap(yTop)} ÷ ${wrap(determinant)} = ${signed(y)}`,
      key(signed(x), signed(y)).parts[0].value,
    ].map(text => ({ text, marks: [] }));
  },
};
