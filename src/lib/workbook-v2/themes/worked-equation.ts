import { isPrintable } from "../contract";
import type { FieldReader } from "../bank/fields";
import { solveStory } from "./fraction-story";
import { choiceCount, eachChoice } from "./ranges";
import type { DefinedQuestion, StoryWorked } from "./types";

const MAX_LINES = 4;
const MAX_LINE = 90;
const MAX_CHOICES = 500;
const PLACE = /\[([a-z][a-z0-9-]*)\]/g;
const LINE = /^[0-9x+\-−×÷/(). =,]+$/;
const ANSWER = "answer";

type Q = readonly [bigint, bigint];
const [ZERO, ONE, MINUS_ONE, TEN] = [BigInt(0), BigInt(1), BigInt(-1), BigInt(10)];

const reduce = (top: bigint, bottom: bigint): Q => {
  if (bottom === ZERO) throw new Error("division by zero");
  const sign = bottom < ZERO ? MINUS_ONE : ONE;
  let [a, b] = [top < ZERO ? -top : top, bottom < ZERO ? -bottom : bottom];
  while (b) [a, b] = [b, a % b];
  const g = a === ZERO ? ONE : a;
  return [(sign * top) / g, (sign * bottom) / g];
};
const add = (p: Q, q: Q): Q => reduce(p[0] * q[1] + q[0] * p[1], p[1] * q[1]);
const neg = (p: Q): Q => [-p[0], p[1]];
const mul = (p: Q, q: Q): Q => reduce(p[0] * q[0], p[1] * q[1]);
const div = (p: Q, q: Q): Q => reduce(p[0] * q[1], p[1] * q[0]);

export function rationalOf(value: string): Q | null {
  const fraction = /^(-?\d+)\/(\d+)$/.exec(value);
  if (fraction) return reduce(BigInt(fraction[1]), BigInt(fraction[2]));
  const decimal = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!decimal) return null;
  const places = decimal[3] ?? "";
  const top = BigInt(decimal[2] + places) * (decimal[1] ? MINUS_ONE : ONE);
  return reduce(top, TEN ** BigInt(places.length));
}

export function evaluateSide(text: string, x: Q): Q | null {
  const tokens = text.replaceAll("−", "-").replaceAll(" ", "").match(/\d+|[x+\-×÷/()]/g);
  if (!tokens || tokens.join("") !== text.replaceAll("−", "-").replaceAll(" ", "")) return null;
  let at = 0;
  const peek = () => tokens[at];
  const factor = (): Q => {
    const token = tokens[at++];
    if (token === "-") return neg(factor());
    if (token === "(") {
      const inner = sum();
      if (tokens[at++] !== ")") throw new Error("unclosed bracket");
      return inner;
    }
    if (token === "x") return x;
    if (token !== undefined && /^\d+$/.test(token)) {
      const value: Q = [BigInt(token), ONE];
      return peek() === "x" || peek() === "(" ? mul(value, factor()) : value;
    }
    throw new Error("unexpected token");
  };
  const product = (): Q => {
    let value = factor();
    while (peek() === "×" || peek() === "÷" || peek() === "/") {
      const op = tokens[at++];
      value = op === "×" ? mul(value, factor()) : div(value, factor());
    }
    return value;
  };
  const sum = (): Q => {
    let value = product();
    while (peek() === "+" || peek() === "-") value = tokens[at++] === "+" ? add(value, product()) : add(value, neg(product()));
    return value;
  };
  try {
    const value = sum();
    return at === tokens.length ? value : null;
  } catch {
    return null;
  }
}

export function lineEquations(line: string): string[][] {
  return line.split(/, (?:so )?/).map((part) => part.split(" = "));
}

export function fillWorked(text: string, values: Readonly<Record<string, number>>, answer: string): string {
  return text.replace(PLACE, (_, name: string) => (name === ANSWER ? answer : String(values[name])));
}

export function workedProblem(lines: readonly string[], answer: string): string | null {
  const x = rationalOf(answer);
  if (!x) return `the answer ${answer} is not a number`;
  const other = add(x, [ONE, ONE]);
  let first = true;
  let last: string[] | null = null;
  for (const line of lines) {
    if (!LINE.test(line.replaceAll(", so ", ", "))) return `"${line}" may use only numbers, x, + − × ÷ /, brackets and =`;
    for (const sides of lineEquations(line)) {
      if (sides.length < 2) return `"${line}" must be an equation`;
      const values = sides.map((side) => evaluateSide(side, x));
      if (values.some((value) => value === null)) return `"${line}" cannot be read`;
      if (values.some((value) => value![0] !== values[0]![0] || value![1] !== values[0]![1])) return `"${line}" is false when x = ${answer}`;
      if (first) {
        const moved = sides.map((side) => evaluateSide(side, other));
        if (!sides.some((side) => side.includes("x")) || moved.every((value) => value![0] === moved[0]![0] && value![1] === moved[0]![1])) {
          return `"${line}" must be an equation in x that holds only for the answer`;
        }
        first = false;
      }
      last = sides;
    }
  }
  if (!last || last.length !== 2 || last[0].trim() !== "x" || rationalOf(last[1].trim().replaceAll("−", "-")) === null) return "the last equation must give x as a number";
  return null;
}

export function workedLines(question: DefinedQuestion, values: Readonly<Record<string, number>>): string[] | null {
  if (!question.worked) return null;
  const solved = solveStory(question.solver, values);
  if (!solved.ok) return null;
  const lines = question.worked.lines.map((line) => fillWorked(line, values, solved.value));
  if (workedProblem(lines, solved.value)) return null;
  return [fillWorked(question.worked.unknown, values, solved.value), ...lines];
}

export function readWorked(r: FieldReader, place: string, raw: unknown, slots: readonly string[]): StoryWorked | null {
  const at = `${place}, worked`;
  const fields = r.object(at, raw, ["unknown", "lines"]);
  if (!fields) return null;
  const { unknown, lines } = fields;
  const names = new Set([...slots, ANSWER]);
  const textProblem = (value: unknown): string | null => {
    if (typeof value !== "string" || value === "" || value.trim() !== value || value.includes("  ")) return "must be text with one space between words";
    if (!isPrintable(value)) return "has a character that the fonts cannot print";
    if (value.length > MAX_LINE) return `has ${value.length} characters and the limit is ${MAX_LINE}`;
    const unknownName = [...value.matchAll(PLACE)].map((m) => m[1]).find((name) => !names.has(name));
    return unknownName ? `uses [${unknownName}], which is not a slot or [answer]` : null;
  };
  const unknownProblem = textProblem(unknown) ?? (typeof unknown === "string" && /^Let x be .+\.$/.test(unknown) ? null : 'must start with "Let x be" and end with a full stop');
  if (unknownProblem) r.problem(at, `unknown ${unknownProblem}`);
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > MAX_LINES) {
    r.problem(at, `lines must list 2 to ${MAX_LINES} equations`);
    return null;
  }
  const lineProblems = lines.map(textProblem);
  lineProblems.forEach((problem, i) => problem && r.problem(at, `line ${i + 1} ${problem}`));
  if (unknownProblem || lineProblems.some(Boolean)) return null;
  return { unknown: unknown as string, lines: lines as string[] };
}

export function workedChoiceProblem(question: DefinedQuestion): string | null {
  if (!question.worked) return null;
  if (choiceCount(question.slots) > MAX_CHOICES) return `a worked Solution allows at most ${MAX_CHOICES} choices of slot values`;
  let problem: string | null = null;
  eachChoice(question.slots, (values) => {
    const solved = solveStory(question.solver, values);
    if (!solved.ok) return true;
    problem = workedProblem(question.worked!.lines.map((line) => fillWorked(line, values, solved.value)), solved.value);
    if (problem) problem = `${problem} (slots ${JSON.stringify(values)})`;
    return problem === null;
  });
  return problem;
}

