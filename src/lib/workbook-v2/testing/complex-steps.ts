// A step of complex working is a chain of "=" whose sides are the same complex number. Each side is read with exact
// fractions: whole numbers, i, brackets, powers, products (side by side or with ×), sums and division.
type Rational = readonly [top: bigint, bottom: bigint];
type Complex = readonly [real: Rational, imaginary: Rational];
const big = BigInt;
const gcdOf = (a: bigint, b: bigint): bigint => (b === big(0) ? (a < big(0) ? -a : a) : gcdOf(b, a % b));
const rational = (top: bigint, bottom: bigint): Rational => {
  const g = gcdOf(top, bottom) || big(1), sign = bottom < big(0) ? big(-1) : big(1);
  return [sign * top / g, sign * bottom / g];
};
const plus = ([a, b]: Rational, [c, d]: Rational) => rational(a * d + c * b, b * d);
const times = ([a, b]: Rational, [c, d]: Rational) => rational(a * c, b * d);
const whole = (n: number): Rational => [big(n), big(1)];
const ZERO: Rational = whole(0), ONE: Rational = whole(1);
const add = (x: Complex, y: Complex): Complex => [plus(x[0], y[0]), plus(x[1], y[1])];
const multiply = (x: Complex, y: Complex): Complex => [
  plus(times(x[0], y[0]), times(whole(-1), times(x[1], y[1]))),
  plus(times(x[0], y[1]), times(x[1], y[0])),
];
const negate = (x: Complex): Complex => multiply(x, [whole(-1), ZERO]);
function divide(x: Complex, y: Complex): Complex {
  const size = plus(times(y[0], y[0]), times(y[1], y[1]));
  if (size[0] === big(0)) throw new Unread();
  const [real, imaginary] = multiply(x, [y[0], times(whole(-1), y[1])]);
  const over = rational(size[1], size[0]);
  return [times(real, over), times(imaginary, over)];
}

class Unread extends Error {}

function evaluate(text: string): Complex {
  // A space between two digits is not a product: "1 2/3" is not 12/3.
  if (/\d\s+\d/.test(text)) throw new Unread();
  const compact = text.replaceAll(" ", "");
  const tokens = compact.match(/\d+|[i()+\-×/^]/g) ?? [];
  if (tokens.join("") !== compact) throw new Unread();
  let at = 0;
  const peek = () => tokens[at], next = () => tokens[at++];
  const number = (token: string | undefined) => token !== undefined && /^\d+$/.test(token);
  const atom = (): Complex => {
    const token = next();
    if (token === "i") return [ZERO, ONE];
    if (token === "(") {
      const inside = expression();
      if (next() !== ")") throw new Unread();
      return inside;
    }
    if (number(token)) return [[big(token!), big(1)], ZERO];
    throw new Unread();
  };
  const power = (): Complex => {
    const base = atom();
    if (peek() !== "^") return base;
    next();
    const exponent = number(peek()) ? Number(next()) : -1;
    if (exponent < 0 || exponent > 9) throw new Unread();
    let value: Complex = [ONE, ZERO];
    for (let i = 0; i < exponent; i++) value = multiply(value, base);
    return value;
  };
  const term = (): Complex => {
    let value = power();
    for (;;) {
      const token = peek();
      if (token === "×") { next(); value = multiply(value, power()); }
      else if (token === "/") { next(); value = divide(value, power()); }
      else if (token === "(" || token === "i" || number(token)) value = multiply(value, power());
      else return value;
    }
  };
  const expression = (): Complex => {
    const minus = peek() === "-";
    if (minus || peek() === "+") next();
    let value = term();
    if (minus) value = negate(value);
    for (;;) {
      const token = peek();
      if (token !== "+" && token !== "-") return value;
      next();
      const right = term();
      value = add(value, token === "-" ? negate(right) : right);
    }
  };
  const value = expression();
  if (at !== tokens.length) throw new Unread();
  return value;
}

/** Null when every side of the step is the same complex number. */
export function complexStepProblem(text: string): { unread: string } | { wrong: string } | null {
  const sides = text.split(" = ");
  if (sides.length < 2) return { unread: text };
  try {
    const values = sides.map(evaluate);
    return values.every(([re, im]) => re[0] === values[0][0][0] && re[1] === values[0][0][1] && im[0] === values[0][1][0] && im[1] === values[0][1][1])
      ? null : { wrong: text };
  } catch (error) {
    if (error instanceof Unread) return { unread: text };
    throw error;
  }
}
