// Exact evaluation for the small radical expressions used in the question generator.
// Keys are square-free positive radicands; coefficients have a common denominator.
interface Sum {
  terms: Map<number, number>;
  denominator: number;
}
const constant = (n: number): Sum => ({ terms: new Map([[1, n]]), denominator: 1 });
function simplify(n: number) {
  let outside = 1;
  for (let i = 2; i * i <= n; i++)
    while (n % (i * i) === 0) {
      outside *= i;
      n /= i * i;
    }
  return { inside: n, outside };
}
function add(a: Sum, b: Sum, sign: number): Sum {
  const terms = new Map(Array.from(a.terms, ([r, v]) => [r, v * b.denominator]));
  for (const [r, v] of b.terms) terms.set(r, (terms.get(r) ?? 0) + sign * v * a.denominator);
  return { terms, denominator: a.denominator * b.denominator };
}
function multiply(a: Sum, b: Sum): Sum {
  const terms = new Map<number, number>();
  for (const [r, x] of a.terms)
    for (const [s, y] of b.terms) {
      const { inside, outside } = simplify(r * s);
      terms.set(inside, (terms.get(inside) ?? 0) + x * y * outside);
    }
  return { terms, denominator: a.denominator * b.denominator };
}
function reciprocal(a: Sum): Sum | null {
  const terms = [...a.terms].filter(([, v]) => v !== 0);
  if (terms.length !== 1) return null;
  const [[r, v]] = terms;
  return { terms: new Map([[r, Math.sign(v) * a.denominator]]), denominator: Math.abs(v) * r };
}
export function readRadicalExpression(text: string): string | null {
  if (text.length > 60) return null;
  const compact = text.replaceAll(" ", "").replaceAll(")(", ")×(");
  const tokens = compact.match(/sqrt\(\d{1,4}(?:\/\d{1,2})?\)|\d{1,4}|\^2|[+×/()-]/g) ?? [];
  if (tokens.join("") !== compact) return null;
  let i = 0;
  function atom(): Sum | null {
    const token = tokens[i++];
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
        const { inside, outside } = simplify(n * d);
        value = { terms: new Map([[inside, outside]]), denominator: d };
      }
    }
    if (value && tokens[i] === "^2") {
      i++;
      return multiply(value, value);
    }
    return value;
  }
  function product(): Sum | null {
    let left = atom();
    while (left && (tokens[i] === "×" || tokens[i] === "/")) {
      const op = tokens[i++];
      let right = atom();
      if (right && op === "/") right = reciprocal(right);
      if (!right) return null;
      left = multiply(left, right);
    }
    return left;
  }
  function sum(): Sum | null {
    let left = product();
    while (left && (tokens[i] === "+" || tokens[i] === "-")) {
      const op = tokens[i++],
        right = product();
      if (!right) return null;
      left = add(left, right, op === "+" ? 1 : -1);
    }
    return left;
  }
  const value = sum();
  if (!value || i !== tokens.length) return null;
  const terms = [...value.terms].filter(([, v]) => v !== 0);
  if (!terms.length) return "0";
  if (terms.length !== 1) return null;
  const [[radicand, v]] = terms;
  let a = Math.abs(v),
    b = value.denominator;
  while (b) [a, b] = [b, a % b];
  const c = v / a,
    d = value.denominator / a;
  const top = radicand === 1 ? String(c) : (c === 1 ? "" : c === -1 ? "-" : String(c)) + `sqrt(${radicand})`;
  return d === 1 ? top : `${top}/${d}`;
}
