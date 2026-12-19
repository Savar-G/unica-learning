import { evaluate, same } from "./fraction-facts";

function substitute(side: string, x: number) {
  const collected = /^(?:\d*x\^2(?:\+\d+x)?(?:\+\d+)?|\d+x)$/;
  const terms = /^\d+x (?:×|\+) \d+x$/;
  const brackets = /^\(x \+ \d+\)\(x \+ \d+\)$/;
  const linear = /^\d+x \+ \d+$/;
  const commonLetter = /^\d+x\^2 \+ \d+x$/;
  const factored = /^\d+x?\(x\+\d+\)$/;
  if (![collected, terms, brackets, linear, factored, commonLetter].some(re => re.test(side))) return null;
  const numeric = side.replace(/x\(/g, "x×(").replace(/(\d)\(/g, "$1×(").replace(/(\d)x/g, "$1×x").replaceAll("x^2", "(x × x)").replaceAll(")(", ") × (").replaceAll("x", String(x));
  return evaluate(numeric);
}
export function polynomialStepProblem(text: string) {
  const sides = text.split(" = ");
  if (sides.length !== 2) return { unread: text };
  for (const x of [0, 1, 2]) {
    const left = substitute(sides[0], x), right = substitute(sides[1], x);
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

export function derivativeTermStepProblem(text: string) {
  const found = /^d\/dx\((-?)([1-9])?(x(?:\^([2-6]))?)?\) = (.+)$/.exec(text);
  if (!found || (!found[2] && !found[3])) return { unread: text };
  const [, sign, coefficient, variable, exponent, actual] = found;
  const power = variable ? Number(exponent ?? 1) : 0;
  const magnitude = Number(coefficient ?? 1) * power;
  const variableAfter = power > 2 ? `x^${power - 1}` : power === 2 ? "x" : "";
  const expected = power === 0 ? "0" : sign + (magnitude === 1 && variableAfter ? "" : magnitude) + variableAfter;
  return actual === expected ? null : { wrong: text };
}

export function factoringStepProblem(text: string) {
  const [left, right, ...more] = text.split(" = ");
  const expanded = /^(?:[1-9]\d*)?x\^2(?:[+-](?:[1-9]\d*)?x)?(?:[+-][1-9]\d*)?$/;
  const factors = /^(?:[1-9]\d*)?(?:x|\((?:[1-9]\d*)?x[+-][1-9]\d*\))\((?:[1-9]\d*)?x[+-][1-9]\d*\)$/;
  if (more.length || !expanded.test(left) || !factors.test(right)) return { unread: text };
  const at = (expression: string, x: number) => evaluate(
    expression.replaceAll("x^2", "(x×x)").replace(/([0-9x)])(?=[x(])/g, "$1×").replaceAll("x", `(${x})`),
  );
  for (const x of [0, 1, -1]) {
    const lhs = at(left, x), rhs = at(right, x);
    if (!lhs || !rhs) return { unread: text };
    if (!same(lhs, rhs)) return { wrong: text };
  }
  return null;
}

export function productStepProblem(text: string) {
  const sides = text.split(" = ");
  const letters = [...new Set(text.match(/[a-z]/g))];
  if (sides.length !== 2 || letters.length > 4) return { unread: text };
  const explicit = sides.map(side => side.replace(/([a-z])\^([2-4])/g, (_, letter, power) => letter.repeat(Number(power)))
    .replace(/([0-9a-z])(?=[a-z])/g, "$1×").replaceAll(")(", ")×("));
  const assignments = letters.reduce<readonly string[][]>((points) =>
    points.flatMap(point => ["(-2)", "(-1)", "0", "1", "2"].map(value => [...point, value])), [[]]);
  for (const point of assignments) {
    const lookup = new Map(letters.map((letter, i) => [letter, point[i]]));
    const [left, right] = explicit.map(side => evaluate(side.replace(/[a-z]/g, letter => lookup.get(letter)!)));
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

export function identityStepProblem(text: string) {
  const sides = text.split(" = ");
  const letters = [...new Set(text.match(/[a-z]/g))];
  if (sides.length !== 2 || letters.length > 2 || text.length > 160) return { unread: text };
  const explicit = sides.map(side => side.replace(/\(([^()]+)\)\^([234])/g, (_, body: string, power: string) => Array(Number(power)).fill(`(${body})`).join("×"))
    .replace(/([a-z])\^([2-6])/g, (_, letter, power) => letter.repeat(Number(power)))
    .replace(/([0-9a-z)])(?=[a-z(])/g, "$1×"));
  const inputs = ["(-3)", "(-2)", "(-1)", "0", "1", "2", "3"];
  const grid = letters.length === 2 ? inputs.flatMap(x => inputs.map(y => [x, y])) : inputs.map(x => [x]);
  for (const point of grid) {
    const [left, right] = explicit.map(side => evaluate(side.replace(/[a-z]/g, letter => point[letters.indexOf(letter)])));
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

function hasCubicDegreeBound(expression: string): boolean {
  const groups: { degree: number; term: number }[] = [];
  let group = { degree: 0, term: 0 };
  for (const token of expression) {
    if (token === "x") {
      group.term++;
    } else if (token === "+" || token === "-") {
      group.degree = Math.max(group.degree, group.term);
      group.term = 0;
    } else if (token === "(") {
      groups.push(group);
      group = { degree: 0, term: 0 };
    } else if (token === ")") {
      const outer = groups.pop();
      if (!outer) return false;
      outer.term += Math.max(group.degree, group.term);
      group = outer;
    }
  }
  return groups.length === 0 && Math.max(group.degree, group.term) <= 3;
}

export function commonBracketStepProblem(text: string) {
  const sides = text.split(" = ");
  if (sides.length !== 2 || !/^[0-9x()^+\- =]+$/.test(text)) return { unread: text };
  const explicit = sides.map(side => side
    .replace(/\(([^()]+)\)\^([23])/g, (_, body: string, power: string) => Array(Number(power)).fill(`(${body})`).join("×"))
    .replace(/x\^([23])/g, (_, power: string) => Array(Number(power)).fill("x").join("×"))
    .replace(/([0-9x)])(?=[x(])/g, "$1×"));
  if (!explicit.every(hasCubicDegreeBound)) return { unread: text };
  for (const x of [-1, 0, 1, 2]) {
    const [left, right] = explicit.map(side => evaluate(side.replaceAll("x", `(${x})`)));
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

export function substitutionFactoringStepProblem(text: string) {
  const sides = text.split(" = ");
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (sides.length !== 2 || letters.length > 2) return { unread: text };
  const explicit = sides.map(side => side.replace(/\(([^()]+)\)\^2/g, "($1)×($1)")
    .replace(/([a-z])\^2/g, "$1×$1").replace(/([0-9a-z)])(?=[a-z(])/g, "$1×"));
  for (const x of [-1, 0, 1]) for (const y of letters.length === 2 ? [-1, 0, 1] : [0]) {
    const [left, right] = explicit.map(side => evaluate(side.replace(/[a-z]/g, l => `(${l === letters[0] ? x : y})`)));
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

export function integerFactorStepProblem(text: string) {
  const sides = text.split(" = ");
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (sides.length !== 2 || letters.length > 2) return { unread: text };
  const explicit = sides.map(side => side.replace(/\(([^()]+)\)\^2/g, "($1)×($1)")
    .replace(/(\d+)\^2/g, "($1×$1)")
    .replace(/([a-z])\^([23])/g, (_, letter, power) => letter.repeat(Number(power)))
    .replace(/([0-9a-z)])(?=[a-z(])/g, "$1×"));
  const samples = [-1, 0, 1, 2];
  for (const x of samples) for (const y of letters.length === 2 ? samples : [0]) {
    const [a, b] = explicit.map(side => evaluate(side.replace(/[a-z]/g, letter => `(${letter === letters[0] ? x : y})`)));
    if (!a || !b) return { unread: text };
    if (!same(a, b)) return { wrong: text };
  }
  return null;
}

export function quotientStepProblem(text: string) {
  const [left, right, extra] = text.split(" = ");
  if (!left || !right || extra !== undefined) return { unread: text };
  const monomial = "-?(?:[1-9]\\d*(?:/[1-9]\\d*)?)?(?:[a-z](?:\\^[2-8])?)*";
  const division = new RegExp(`^(${monomial}) ÷ \\((${monomial})\\)$`);
  const parts = division.exec(left);
  if (!parts?.[1] || !parts[2] || !new RegExp(`^${monomial}$`).test(right)) return { unread: text };
  const letters = [...new Set(text.match(/[a-z]/g))];
  const assigned = (term: string, varied: string) => term.replace(/([a-z])(?:\^([2-8]))?/g,
    (_, letter: string, exponent: string | undefined) => "×" + (letter === varied ? 3 ** Number(exponent ?? 1) : 1))
    .replace(/^(-?)×/, (_, sign: string) => sign + "1×");
  for (const varied of ["", ...letters]) {
    const numerator = assigned(parts[1], varied);
    const divisor = assigned(parts[2], varied);
    const divided = evaluate(`(${numerator}) ÷ (${divisor})`);
    const simplified = evaluate(assigned(right, varied));
    if (!divided || !simplified) return { unread: text };
    if (!same(divided, simplified)) return { wrong: text };
  }
  return null;
}

export function monomialStepProblem(text: string) {
  const sides = text.split(" = ");
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (sides.length !== 2 || letters.length > 3) return { unread: text };
  const explicit = sides.map(side => side.replace(/([a-z])\^([1-9][0-9]?)/g, (_, letter, power) => letter.repeat(Number(power)))
    .replaceAll(")(", ")×(").replace(/([0-9a-z])(?=[a-z])/g, "$1×"));
  for (const active of ["", ...letters]) {
    const [left, right] = explicit.map(side => evaluate(side.replace(/[a-z]/g, letter => letter === active ? "2" : "1")));
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

export function monomialDivisionStepProblem(text: string) {
  const sides = text.split(" = ");
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (sides.length !== 2 || letters.length > 3) return { unread: text };
  const explicit = sides.map(side => side.replace(/\/([a-z](?:\^[1-9]\d?)?)$/, "÷($1)").replace(/\/(?=[(a-z])/g, "÷")
    .replace(/([a-z])\^([1-9]\d?)/g, (_, letter, power) =>
    letter.repeat(Number(power))).replace(/([0-9a-z)])(?=[a-z])/g, "$1×"));
  for (const active of ["", ...letters]) {
    const [left, right] = explicit.map(side => evaluate(side.replace(/[a-z]/g, letter => letter === active ? "2" : "1")));
    if (!left || !right) return { unread: text };
    if (!same(left, right)) return { wrong: text };
  }
  return null;
}

export function monomialPowerStepProblem(text: string) {
  const [left, right, ...extra] = text.split(" = ");
  const monomial = String.raw`-?(?:[1-9]\d*(?:\/[1-9]\d*)?)?(?:[a-z](?:\^[1-9]\d?)?){1,3}`;
  const group = String.raw`\(${monomial}\)(?:\^[2-5])?`;
  if (extra.length || !new RegExp(`^-?(?:[2-9])?(?:${group}){1,3}$`).test(left) || !new RegExp(`^${monomial}$`).test(right)) {
    return { unread: text };
  }
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (letters.length > 3) return { unread: text };
  const expand = (side: string) => side.replace(/\(([^()]+)\)\^([2-5])/g, (_, inner: string, p: string) =>
    Array<string>(Number(p)).fill(`(${inner})`).join("×"))
    .replace(/([a-z])\^([1-9]\d?)/g, (_, letter: string, p: string) => letter.repeat(Number(p)))
    .replace(/([0-9a-z)])(?=[a-z(])/g, "$1×");
  const sides = [expand(left), expand(right)];
  for (const active of ["", ...letters]) {
    const [a, b] = sides.map(side => evaluate(side.replace(/[a-z]/g, letter => letter === active ? "2" : "1")));
    if (!a || !b) return { unread: text };
    if (!same(a, b)) return { wrong: text };
  }
  return null;
}

export function literalEquationStepProblem(text: string) {
  const match = /^([\dabcx+\-/()]+)=([\dabcx+\-/()]+), x = ([\dabc+\-/()]+)$/.exec(text);
  if (!match) return { unread: text };
  const [, source, expected, written] = match;
  const substitute = (expression: string) => expression.replace(/(\d+)?x/g, (_, coefficient?: string) =>
    (coefficient === undefined ? "" : `${coefficient}×`) + `(${written})`);
  const at = (expression: string, active: string) => evaluate(
    expression.replace(/(\d)(?=[abc])/g, "$1×").replaceAll("/", "÷")
      .replace(/[abc]/g, letter => letter === active ? "1" : "0"),
  );
  for (const active of ["", "a", "b", "c"]) {
    const a = at(substitute(source), active), b = at(substitute(expected), active);
    if (!a || !b) return { unread: text };
    if (!same(a, b)) return { wrong: text };
  }
  return null;
}

export function distributeMonomialStepProblem(text: string) {
  const [left, right, ...extra] = text.split(" = ");
  const factor = String.raw`[1-9]?(?:[a-z](?:\^[2-4])?){1,2}`;
  const term = String.raw`(?:${factor}|[1-9])`;
  const product = String.raw`${factor}\(-?${term}(?:[+-]${term}){1,2}\)`;
  const output = String.raw`(?:[1-9]\d{0,2}?(?:[a-z](?:\^[2-8])?){0,2}|(?:[a-z](?:\^[2-8])?){1,2})`;
  if (extra.length || !new RegExp(`^-?${product}(?:[+-]${product})?$`).test(left) ||
      !new RegExp(`^(?:0|-?${output}(?:[+-]${output}){0,5})$`).test(right)) return { unread: text };
  const letters = [...new Set(text.match(/[a-z]/g))].sort();
  if (letters.length > 2) return { unread: text };
  const base = BigInt(16384);
  const digits = new Map(letters.map((letter, i) => [letter, String(base ** BigInt(17 ** i))]));
  const at = (side: string) => evaluate(side.replace(/([a-z])\^([2-8])/g, (_, letter: string, p: string) => letter.repeat(Number(p)))
    .replace(/([0-9a-z)])(?=[a-z(])/g, "$1×").replace(/[a-z]/g, letter => digits.get(letter)!));
  const a = at(left), b = at(right);
  if (!a || !b) return { unread: text };
  return same(a, b) ? null : { wrong: text };
}

export function monomialFactorStepProblem(text: string) {
  const [left, right, ...more] = text.split(" = ");
  const term = String.raw`(?:\d*x(?:\^[2-8])?|\d+)`;
  const sum = String.raw`-?${term}(?:[+-]${term}){1,2}`;
  if (more.length || !new RegExp(`^${sum}$`).test(left) || !new RegExp(`^${term}\\(${sum}\\)$`).test(right)) {
    return { unread: text };
  }
  const degree = (side: string) => Math.max(...[...side.matchAll(/x(?:\^([2-8]))?/g)].map(([, p]) => Number(p ?? 1)), 0);
  const [factor, inside] = right.split("(");
  if (degree(factor) + degree(inside) > 8) return { unread: text };
  const at = (side: string, x: number) => evaluate(
    side.replace(/x\^([2-8])/g, (_, p) => "(" + Array<string>(Number(p)).fill("x").join("×") + ")")
      .replace(/([0-9x)])(?=[x(])/g, "$1×").replaceAll("x", `(${x})`),
  );
  for (const x of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) {
    const lhs = at(left, x), rhs = at(right, x);
    if (!lhs || !rhs) return { unread: text };
    if (!same(lhs, rhs)) return { wrong: text };
  }
  return null;
}
