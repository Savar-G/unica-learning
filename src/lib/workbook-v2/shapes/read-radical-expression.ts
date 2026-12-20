import { greatestCommonDivisor } from "../written-numbers";

interface Sum {
  terms: Map<number, number>;
  denominator: number;
}
const constant = (n: number): Sum => ({ terms: new Map([[1, n]]), denominator: 1 });
export function squareFree(n: number) {
  let outside = 1;
  for (let i = 2; i * i <= n; i++)
    while (n % (i * i) === 0) {
      outside *= i;
      n /= i * i;
    }
  return { inside: n, outside };
}
function add(a: Sum, b: Sum, sign: number, exact: boolean): Sum | null {
  if (exact && [...a.terms.values()].some(n => !Number.isSafeInteger(n * b.denominator))) return null;
  if (exact && [...b.terms.values()].some(n => !Number.isSafeInteger(n * a.denominator))) return null;
  const terms = new Map(Array.from(a.terms, ([r, v]) => [r, v * b.denominator]));
  for (const [r, v] of b.terms) terms.set(r, (terms.get(r) ?? 0) + sign * v * a.denominator);
  return { terms, denominator: a.denominator * b.denominator };
}
function multiply(a: Sum, b: Sum, exact: boolean): Sum | null {
  const terms = new Map<number, number>();
  for (const [r, x] of a.terms)
    for (const [s, y] of b.terms) {
      if (exact && r * s > 100_000_000) return null;
      const { inside, outside } = squareFree(r * s);
      const contribution = x * y * outside;
      const next = (terms.get(inside) ?? 0) + contribution;
      if (exact && (!Number.isSafeInteger(contribution) || !Number.isSafeInteger(next))) return null;
      terms.set(inside, next);
    }
  return { terms, denominator: a.denominator * b.denominator };
}
function reciprocal(a: Sum): Sum | null {
  const terms = [...a.terms].filter(([, v]) => v !== 0);
  if (terms.length !== 1) return null;
  const [[r, v]] = terms;
  return { terms: new Map([[r, Math.sign(v) * a.denominator]]), denominator: Math.abs(v) * r };
}
function evaluateRadicals(text: string, writtenAnswer: boolean): { sum: Sum; irrationalDenominator: boolean } | null {
  if (text.length > 60) return null;
  const compact = text.replaceAll(" ", "").replaceAll(")(", ")×(");
  const checked = (value: Sum | null): Sum | null => value && (!writtenAnswer ||
    (Number.isSafeInteger(value.denominator) && [...value.terms.values()].every(Number.isSafeInteger))) ? value : null;
  const tokens = compact.match(/sqrt\(\d{1,4}(?:\/\d{1,2})?\)|\d{1,4}|\^2|[+×/()-]/g) ?? [];
  if (tokens.join("") !== compact) return null;
  let i = 0;
  let irrationalDenominator = false;
  function atom(): Sum | null {
    const token = tokens[i++];
    if (writtenAnswer && (token === "+" || token === "-")) {
      if (!/^(?:\d|\(|sqrt)/.test(tokens[i] ?? "")) return null;
      const value = atom();
      if (!value || token === "+") return value;
      return { ...value, terms: new Map([...value.terms].map(([root, n]) => [root, -n])) };
    }
    let value: Sum | null;
    if (token === "(") {
      value = sum();
      if (tokens[i++] !== ")") return null;
    } else if (/^\d+$/.test(token ?? "")) value = constant(Number(token));
    else {
      const root = /^sqrt\((\d+)(?:\/(\d+))?\)$/.exec(token ?? "");
      if (!root) return null;
      const n = Number(root[1]),
        d = Number(root[2] ?? 1);
      if (!d) return null;
      if (!n) value = constant(0);
      else {
        const { inside, outside } = squareFree(n * d);
        value = { terms: new Map([[inside, outside]]), denominator: d };
      }
    }
    if (value && tokens[i] === "^2") {
      i++;
      return checked(multiply(value, value, writtenAnswer));
    }
    return value;
  }
  function product(): Sum | null {
    let left = atom();
    while (left && (tokens[i] === "×" || tokens[i] === "/")) {
      const op = tokens[i++];
      let right = atom();
      if (right && op === "/") {
        irrationalDenominator ||= [...right.terms].some(([root, coefficient]) => root !== 1 && coefficient !== 0);
        right = reciprocal(right);
      }
      if (!right) return null;
      left = checked(multiply(left, right, writtenAnswer));
    }
    return left;
  }
  function sum(): Sum | null {
    let left = product();
    while (left && (tokens[i] === "+" || tokens[i] === "-")) {
      const op = tokens[i++],
        right = product();
      if (!right) return null;
      left = checked(add(left, right, op === "+" ? 1 : -1, writtenAnswer));
    }
    return left;
  }
  const result = sum();
  return result && i === tokens.length ? { sum: result, irrationalDenominator } : null;
}

function formattedRadicals(value: Sum, allowSum: boolean): string | null {
  const terms = [...value.terms].filter(([, v]) => v !== 0).sort(([a], [b]) => a - b);
  if (!terms.length) return "0";
  if (!allowSum && terms.length !== 1) return null;
  const common = terms.reduce((gcd, [, n]) => greatestCommonDivisor(gcd, n), value.denominator);
  const denominator = value.denominator / common;
  const numerator = terms.map(([root, n], i) => {
    const c = n / common;
    const magnitude = Math.abs(c);
    const term = root === 1 ? String(magnitude) : (magnitude === 1 ? "" : String(magnitude)) + `sqrt(${root})`;
    return (c < 0 ? "-" : i > 0 ? "+" : "") + term;
  }).join("");
  if (denominator === 1) return numerator;
  return `${terms.length === 1 ? numerator : `(${numerator})`}/${denominator}`;
}

export function readRadicalExpression(text: string): string | null {
  const parsed = evaluateRadicals(text, false);
  return parsed ? formattedRadicals(parsed.sum, false) : null;
}

export function readRadicalSum(text: string): { value: string; irrationalDenominator: boolean } | null {
  const parsed = evaluateRadicals(text, true);
  const value = parsed ? formattedRadicals(parsed.sum, true) : null;
  return parsed && value !== null ? { value, irrationalDenominator: parsed.irrationalDenominator } : null;
}
