// Which facts a question asks and which facts a Solution shows, so that a Solution never gives away an answer of its book.
// A fact has one key in every form that the answer can be read from: 56 ÷ 7, 56 ÷ 8, 7 × 8 and 8 × 7 are one fact, and so
// are 59 ÷ 8 = 7 R 3, 59 ÷ 7 = 8 R 3 and the check 8 × 7 + 3. For an exact division this joins the question to the swapped
// form of its shape (Shape.swapped). Numbers are compared by value, so 2/4 + 1/4 and 1/2 + 1/4 are one sum.
import type { AuthoredExample } from "../bank/authored-example";
import { faceTokenText, writtenFraction, type BookItem, type FaceToken } from "../contract";
import { add, divide, fraction, fractionText, multiply, subtract, type Fraction } from "../shapes/fraction";
import type { StoryQuestion } from "../shapes/story";
import type { Expr } from "../themes/solver";

const NUMBER = String.raw`(?:\d+ )?\d+/\d+|\d+`;
/** One sum in a printed line. A third number is the left over of a check, or the last of three addends. */
const SUM = new RegExp(`(${NUMBER}) ?([+×÷-]) ?(${NUMBER})(?: ?\\+ ?(${NUMBER}))?`, "g");

const read = (text: string): Fraction => {
  const value = writtenFraction(text)?.value;
  if (!value) throw new Error(`"${text}" is not a number of a sum`);
  return value;
};
const textOf = ({ top, bottom }: Fraction) => fractionText(top, bottom);
/** One spelling for equal numbers: 2/4 and 1/2, or 7/5 and 1 2/5. Anything that is no such number stays as it is. */
export const valueKey = (text: string): string => {
  const value = writtenFraction(text)?.value;
  return value ? textOf(value) : text;
};

const family = (sign: string, parts: readonly Fraction[], total: Fraction) => [sign, ...parts.map(textOf).sort(), "=", textOf(total)].join(" ");

function factOf(left: Fraction, sign: string, right: Fraction, more?: Fraction): string {
  if (sign === "×") return family("×", [left, right], more ? add(multiply(left, right), more) : multiply(left, right));
  if (sign === "÷") {
    const whole = left.bottom === 1 && right.bottom === 1;
    return family("×", [right, whole ? fraction(Math.floor(left.top / right.top), 1) : divide(left, right)], left);
  }
  if (sign === "-") return family("+", [right, subtract(left, right)], left);
  const parts = more ? [left, right, more] : [left, right];
  return family("+", parts, parts.reduce(add));
}

/** Every sum of a line of print, and every fraction that it writes in two ways (1/4 = 2/8). */
export function factsIn(line: string): string[] {
  const text = line.replaceAll("⁄", "/").replaceAll("−", "-");
  const sums = [...text.matchAll(SUM)].map(([, left, sign, right, more]) => factOf(read(left), sign, read(right), more === undefined ? undefined : read(more)));
  const fractions = [...new Set([...text.matchAll(new RegExp(NUMBER, "g"))].map(([number]) => number).filter(number => /^\d+\/\d+$/.test(number)))];
  const rewrites = fractions.flatMap((one, i) => fractions.slice(i + 1).filter(other => valueKey(one) === valueKey(other)).map(other => ["same", ...[one, other].sort()].join(" ")));
  return [...sums, ...rewrites];
}

/** Every calculation of the formula of a story, also the first one of a story with two steps. */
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

/** The printed line of a question with its answer in each blank. */
function solvedLine(tokens: readonly FaceToken[], { answer }: Pick<BookItem, "answer">): string {
  return tokens.map((token, i) => {
    const before = tokens[i - 1];
    if ("blank" in token) return answer.parts.find(({ name }) => name === token.blank)?.value ?? "";
    const text = faceTokenText(token);
    // Two questions on one line stand next to each other: 1/3 = 4/12 1/4 = 3/12.
    return before && !("blank" in before) && /\d$/.test(faceTokenText(before)) && /^\d/.test(text) ? `  ${text}` : text;
  }).join("");
}

/** The facts that a question of a book asks, with those of its guide boxes. */
export function askedFacts(item: BookItem): string[] {
  const { face } = item;
  if (face.kind === "story") return storyLines(item.question as StoryQuestion).flatMap(factsIn);
  if (face.kind === "bracket") return factsIn(`${face.inside} ÷ ${face.outside}`);
  return face.kind === "equation" ? factsIn(solvedLine(face.tokens, item)) : [];
}

/** Whether a Solution shows a fact of `asked`, in its sum or in any line of its working. */
export const givesAway = ({ equation, explanation }: AuthoredExample, asked: ReadonlySet<string>): boolean =>
  [equation, explanation].flatMap(factsIn).some(fact => asked.has(fact));
