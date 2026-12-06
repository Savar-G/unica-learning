// Recover the coefficients from printed values at zero, one and minus one.
import { valueOf, type Exact } from "./fraction-read";

export function normalizeCollectExpression(text: string): string {
  return text.replace(/[−–]/g, "-").replace(/⁄/g, "/").replace(/²/g, "^2");
}

const exactText = ({ top, bottom }: Exact) => bottom === BigInt(1) ? String(top) : `${top}/${bottom}`;
const whole = BigInt(1);
const zero = BigInt(0);

function asTerm(value: Exact, variable: string): string {
  const magnitude = value.top < zero ? -value.top : value.top;
  const coefficient = magnitude === whole && value.bottom === whole && variable
    ? "" : exactText({ top: magnitude, bottom: value.bottom });
  return (value.top < zero ? "-" : "+") + coefficient + variable;
}

export function collectedFromPrint(text: string): string | null {
  const source = normalizeCollectExpression(text);
  if (source.length > 100 || /\d\s+\d/.test(source)) return null;
  const compact = source.replace(/\s+/g, "");
  if (/(?:^|\D)0(?:\D|$)|(?:^|\()--/.test(compact) || !/^(?:[a-z](?:\^2)?|[0-9()+\-/])+$/.test(compact)) return null;
  // Put a written rational coefficient on the same footing as a term divided by a number.
  const terms = compact.replace(/(\d+)\/(\d+)([a-z](?:\^2)?)/g, "$1$3/$2");
  if (/[a-z](?:\^2)?(?=[a-z(])|\)(?=[a-z(\d])|\/(?![1-9]\d*(?:[-+)]|$))/.test(terms)) return null;
  const explicit = terms.replace(/(?<!\^)(\d)(?=[a-z(])/g, "$1×").replaceAll("/", "÷");
  const letters = [...new Set(terms.match(/[a-z]/g) ?? [])].sort();
  const evaluate = (active = "", n = 0) =>
    valueOf(explicit.replace(/[a-z]/g, letter => `(${letter === active ? n : 0})`), true);
  const constant = evaluate();
  if (!constant) return null;
  const squares: string[] = [];
  const linears: string[] = [];
  for (const letter of letters) {
    const positive = evaluate(letter, 1), negative = evaluate(letter, -1);
    if (!positive || !negative) return null;
    const p = exactText(positive), n = exactText(negative), c = exactText(constant);
    const linear = valueOf(`((${p}) - (${n})) ÷ 2`, true);
    const square = valueOf(`((${p}) + (${n})) ÷ 2 - (${c})`, true);
    if (!linear || !square || (square.top !== zero && !terms.includes(`${letter}^2`))) return null;
    if (linear.top !== zero) linears.push(asTerm(linear, letter));
    if (square.top !== zero) squares.push(asTerm(square, `${letter}^2`));
  }
  const result = [...squares, ...linears, ...(constant.top === zero ? [] : [asTerm(constant, "")])];
  return result.join("").replace(/^\+/, "") || "0";
}
