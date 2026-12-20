import { add, fraction, multiply, type Fraction } from "./fraction";

interface Term {
  variable: string;
  coefficient: Fraction;
}

const tokenPattern = /[a-z](?:\^2)?|[1-9]\d?|[()+\-/]/g;
const isVariable = (token: string) => /^[a-z](?:\^2)?$/.test(token);
const isNumber = (token: string) => /^[1-9]\d?$/.test(token);
const constant = (n: number): Term => ({ variable: "", coefficient: fraction(n, 1) });
const scale = (terms: readonly Term[], by: Fraction): Term[] => terms.map(term => ({
  variable: term.variable,
  coefficient: multiply(term.coefficient, by),
}));

function expand(expression: string): Term[] | null {
  if (expression.length > 64 || /\d\s+\d/.test(expression)) return null;
  const compact = expression.replace(/\s+/g, "");
  const parsed = compact.match(tokenPattern);
  if (!parsed || parsed.join("") !== compact) return null;
  const tokens: readonly string[] = parsed;
  let at = 0;

  function atom(): Term[] | null {
    const current = tokens[at++];
    if (!current) return null;
    if (isVariable(current)) return [{ variable: current, coefficient: fraction(1, 1) }];
    if (current === "(") {
      const inside = sum();
      return tokens[at++] === ")" ? inside : null;
    }
    if (!isNumber(current)) return null;
    const next = tokens[at] ?? "";
    if (next === "(" || isVariable(next)) {
      const factor = atom();
      return factor && scale(factor, fraction(Number(current), 1));
    }
    return [constant(Number(current))];
  }

  function term(): Term[] | null {
    const sign = tokens[at] === "-" ? -1 : 1;
    if (sign === -1) at++;
    const terms = atom();
    if (!terms) return null;
    if (tokens[at] !== "/") return sign === 1 ? terms : scale(terms, fraction(-1, 1));
    at++;
    const denominator = tokens[at++] ?? "";
    return isNumber(denominator) ? scale(terms, fraction(sign, Number(denominator))) : null;
  }

  function sum(): Term[] | null {
    const terms = term();
    if (!terms) return null;
    while (tokens[at] === "+" || tokens[at] === "-") {
      const negative = tokens[at++] === "-";
      const next = term();
      if (!next) return null;
      terms.push(...(negative ? scale(next, fraction(-1, 1)) : next));
    }
    return terms;
  }

  const terms = sum();
  return at === tokens.length && terms?.some(({ variable }) => variable) ? terms : null;
}

function textOf(terms: readonly Term[]): string {
  return terms.map(({ variable, coefficient: { top, bottom } }, i) => {
    const sign = top < 0 ? "-" : i === 0 ? "" : "+";
    const magnitude = Math.abs(top);
    const value = bottom === 1 ? magnitude === 1 && variable ? "" : String(magnitude) : `${magnitude}/${bottom}`;
    return sign + value + variable;
  }).join("") || "0";
}

function collect(terms: readonly Term[]): Term[] {
  const byVariable = new Map<string, Fraction>();
  for (const { variable, coefficient } of terms) {
    const prior = byVariable.get(variable) ?? fraction(0, 1);
    if (!Number.isSafeInteger(prior.top * coefficient.bottom) || !Number.isSafeInteger(coefficient.top * prior.bottom)) {
      throw new Error("the fraction arithmetic left the safe whole numbers");
    }
    byVariable.set(variable, add(prior, coefficient));
  }
  const degree = (variable: string) => variable.length === 3 ? 2 : variable ? 1 : 0;
  return [...byVariable].filter(([, coefficient]) => coefficient.top !== 0)
    .sort(([a], [b]) => degree(b) - degree(a) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([variable, coefficient]) => ({ variable, coefficient }));
}

export function collectWorking(expression: string): string[] {
  const terms = expand(expression);
  if (!terms) return [];
  const groups = new Map<string, Fraction[]>();
  for (const { variable, coefficient } of terms) {
    groups.set(variable, [...(groups.get(variable) ?? []), coefficient]);
  }
  const expanded = textOf(terms);
  const grouped = [...groups].filter(([, coefficients]) => coefficients.length > 1).map(([variable, coefficients]) => {
    const sum = coefficients.reduce(add, fraction(0, 1));
    const numeric = (coefficient: Fraction) => textOf([{ variable: "", coefficient }]);
    const parts = coefficients.map(numeric);
    const calculation = parts.map((part, i) => i && !part.startsWith("-") ? "+" + part : part).join("");
    return `${variable ? `${variable} terms` : "constants"}: ${calculation} = ${numeric(sum)}.`;
  });
  const scaledFractions = /^(\d+)\(\(([^()]+)\)\/(\d+)([+-])\(([^()]+)\)\/(\d+)\)$/.exec(expression.replace(/\s/g, ""));
  const scale = scaledFractions ? Number(scaledFractions[1]) : 0;
  const multiply = scaledFractions && scale % Number(scaledFractions[3]) === 0 && scale % Number(scaledFractions[6]) === 0
    ? [`Multiply each fraction by ${scale}: ${scale / Number(scaledFractions[3])}(${scaledFractions[2]}) ${scaledFractions[4]} ${scale / Number(scaledFractions[6])}(${scaledFractions[5]})`]
    : [];
  return [
    ...multiply,
    ...(expression.includes("(") ? [`Remove parentheses: ${expanded}`] : []),
    ...grouped.map(text => `Add like coefficients, ${text}`),
  ];
}

export function collectExpression(expression: string): string | null {
  try {
    const terms = expand(expression);
    return terms ? textOf(collect(terms)) : null;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}
