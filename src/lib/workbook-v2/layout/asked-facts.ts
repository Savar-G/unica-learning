import type { AuthoredExample } from "../bank/authored-example";
import { faceTokenText, writtenFraction, type BookItem, type FaceToken } from "../contract";
import { add, divide, fraction, fractionText, multiply, subtract, type Fraction } from "../shapes/fraction";
import type { StoryQuestion } from "../shapes/story";
import type { Expr } from "../themes/solver";

const NUMBER = String.raw`(?:\d+ )?\d+/\d+|\d+`;
const SUM = new RegExp(`(${NUMBER}) ?([+×÷-]) ?(${NUMBER})(?: ?\\+ ?(${NUMBER}))?`, "g");

const read = (text: string): Fraction => {
  const value = writtenFraction(text)?.value;
  if (!value) throw new Error(`"${text}" is not a number of a sum`);
  return value;
};
const textOf = ({ top, bottom }: Fraction) => fractionText(top, bottom);
export const valueKey = (text: string): string => {
  const value = writtenFraction(text)?.value;
  return value ? textOf(value) : text;
};

const family = (sign: string, parts: readonly Fraction[], total: Fraction) => [sign, ...parts.map(textOf).sort(), "=", textOf(total)].join(" ");

function factOf(left: Fraction, sign: string, right: Fraction): string {
  if (sign === "×") return family("×", [left, right], multiply(left, right));
  if (sign === "÷") {
    const whole = left.bottom === 1 && right.bottom === 1;
    return family("×", [right, whole ? fraction(Math.floor(left.top / right.top), 1) : divide(left, right)], left);
  }
  return sign === "-" ? family("+", [right, subtract(left, right)], left) : family("+", [left, right], add(left, right));
}

function twoSteps(left: Fraction, sign: string, right: Fraction, more: Fraction): [string, string, string] {
  const first = sign === "×" ? multiply(left, right) : add(left, right), total = add(first, more);
  return [family(sign, sign === "×" ? [left, right] : [left, right, more], total), factOf(left, sign, right), family("+", [first, more], total)];
}

function partsFact(left: string, sign: string, right: string): string[] {
  if (![left, right].some(number => number.includes(" ")) || ![left, right].every(number => number.includes("/"))) return [];
  const [a, b] = [left, right].map(number => read(number.split(" ").at(-1)!));
  return sign === "+" || (sign === "-" && a.top * b.bottom >= b.top * a.bottom) ? [factOf(a, sign, b)] : [];
}

const numbersIn = (text: string) => [...new Set([...text.matchAll(new RegExp(NUMBER, "g"))].map(([number]) => number).filter(number => number.includes("/")))];
const pairsIn = (text: string): [string, string][] => numbersIn(text).flatMap((one, i, all) => all.slice(i + 1).filter(other => valueKey(one) === valueKey(other)).map((other): [string, string] => [one, other]));
const plain = (line: string) => line.replaceAll("⁄", "/").replaceAll("−", "-");

export function factsIn(line: string, steps = false): string[] {
  const text = plain(line);
  const sums = [...text.matchAll(SUM)].flatMap(([, left, sign, right, more]) => more === undefined ? [factOf(read(left), sign, read(right))]
    : twoSteps(read(left), sign, read(right), read(more)).slice(0, steps ? 3 : 1));
  const parts = steps ? [...text.matchAll(SUM)].flatMap(([, left, sign, right]) => partsFact(left, sign, right)) : [];
  return [...sums, ...parts, ...pairsIn(text).map(pair => ["same", ...pair.sort()].join(" "))];
}

function storyLines({ solver, slots }: StoryQuestion): string[] {
  if ("fractionSum" in solver) return [solver.fractionSum.join(" + ")];
  if ("rational" in solver) return [];
  const lines: string[] = [];
  const solve = (expr: Expr): string => {
    if ("slot" in expr) return String(slots.find(({ name }) => name === expr.slot)!.value);
    if ("number" in expr) return String(expr.number);
    if ("fraction" in expr) return expr.fraction.join("/");
    const [left, right] = [solve(expr.left), solve(expr.right)];
    lines.push(`${left} ${expr.op === "remainder" ? "÷" : expr.op} ${right}`);
    const [a, b] = [read(left), read(right)];
    return expr.op === "remainder" ? String(a.top % b.top)
      : textOf(expr.op === "×" ? multiply(a, b) : expr.op === "÷" ? divide(a, b) : expr.op === "+" ? add(a, b) : subtract(a, b));
  };
  solve(solver);
  return lines;
}

function solvedLine(tokens: readonly FaceToken[], { answer }: Pick<BookItem, "answer">): string {
  return tokens.map((token, i) => {
    const before = tokens[i - 1];
    if ("blank" in token) return answer.parts.find(({ name }) => name === token.blank)?.value ?? "";
    const text = faceTokenText(token);
    return before && !("blank" in before) && /\d$/.test(faceTokenText(before)) && /^\d/.test(text) ? `  ${text}` : text;
  }).join("");
}

function finishedFractions(tokens: readonly FaceToken[], item: BookItem): string[] {
  return tokens.flatMap((token, i) => {
    if (!("blank" in token)) return [];
    const bottom = /^\/(\d+)/.exec(tokens.slice(i + 1, i + 3).map(next => "blank" in next ? " " : faceTokenText(next)).join(""))?.[1];
    return bottom ? [finished(`${item.answer.parts.find(({ name }) => name === token.blank)?.value}/${bottom}`)] : [];
  });
}
const finished = (fraction: string) => `finished ${fraction}`;

export function askedFacts(item: BookItem): string[] {
  const { face } = item;
  if (face.kind === "story") return storyLines(item.question as StoryQuestion).flatMap(line => factsIn(line, true));
  if (face.kind === "bracket") return factsIn(`${face.inside} ÷ ${face.outside}`);
  return face.kind === "equation" ? [...factsIn(solvedLine(face.tokens, item), true), ...finishedFractions(face.tokens, item)] : [];
}

const finishedIn = (line: string): string[] => [...plain(line).matchAll(/(\d+\/\d+) ?= ?(\d+\/\d+)/g)]
  .flatMap(([, from, to]) => valueKey(from) === valueKey(to) ? [finished(to)] : []);

export const shownFacts = ({ equation, explanation }: AuthoredExample): string[] =>
  [equation, explanation].flatMap(line => [...factsIn(line), ...pairsIn(plain(line)).map(([, last]) => finished(last)), ...finishedIn(line)]);

export const givesAway = (solution: AuthoredExample, asked: ReadonlySet<string>): boolean => shownFacts(solution).some(fact => asked.has(fact));
