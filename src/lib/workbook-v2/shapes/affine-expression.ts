import { add, fraction, multiply, type Fraction } from "./fraction";

export interface Affine {
  coefficient: Fraction;
  constant: Fraction;
}

const zero = fraction(0, 1);
const one = fraction(1, 1);
const minusOne = fraction(-1, 1);
const number = /^(?:0|[1-9]\d?)(?:\.\d{1,3})?$/;

function literal(raw: string): Fraction {
  const [whole, decimals = ""] = raw.split(".");
  return fraction(Number(whole + decimals), 10 ** decimals.length);
}

const scale = ({ coefficient, constant }: Affine, by: Fraction): Affine => ({
  coefficient: multiply(coefficient, by),
  constant: multiply(constant, by),
});

export function addExact(a: Fraction, b: Fraction): Fraction {
  if (!Number.isSafeInteger(a.top * b.bottom) || !Number.isSafeInteger(b.top * a.bottom)) {
    throw new Error("the fraction arithmetic left the safe whole numbers");
  }
  return add(a, b);
}

export function affineExpression(expression: string): Affine | null {
  if (expression.length > 64 || /[\d.]\s+[\d.]/.test(expression)) return null;
  const compact = expression.replace(/\s+/g, "");
  const matched = compact.match(/(?:[1-9]\d?|0)(?:\.\d{1,3})?|[x()+\-/]/g);
  if (!matched || matched.join("") !== compact) return null;
  const tokens: readonly string[] = matched;
  let at = 0;

  function atom(): Affine | null {
    const token = tokens[at++];
    if (token === "x") return { coefficient: one, constant: zero };
    if (token === "(") {
      const inside = sum();
      return tokens[at++] === ")" ? inside : null;
    }
    return token && number.test(token) ? { coefficient: zero, constant: literal(token) } : null;
  }

  function term(): Affine | null {
    const opposite = tokens[at] === "-";
    if (opposite) at++;
    let value = atom();
    if (!value) return null;
    while (tokens[at] === "/" || tokens[at] === "x" || tokens[at] === "(") {
      if (tokens[at] === "/") {
        at++;
        const denominator = tokens[at++];
        if (!denominator || !/^[1-9]\d?$/.test(denominator)) return null;
        value = scale(value, fraction(1, Number(denominator)));
      } else {
        const factor = atom();
        if (!factor || (value.coefficient.top !== 0 && factor.coefficient.top !== 0)) return null;
        value = value.coefficient.top === 0 ? scale(factor, value.constant) : scale(value, factor.constant);
      }
    }
    return opposite ? scale(value, minusOne) : value;
  }

  function sum(): Affine | null {
    let value = term();
    if (!value) return null;
    while (tokens[at] === "+" || tokens[at] === "-") {
      const subtract = tokens[at++] === "-";
      const next = term();
      if (!next) return null;
      const right = subtract ? scale(next, minusOne) : next;
      value = {
        coefficient: addExact(value.coefficient, right.coefficient),
        constant: addExact(value.constant, right.constant),
      };
    }
    return value;
  }

  try {
    const result = sum();
    return at === tokens.length ? result : null;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("the fraction arithmetic left the safe whole numbers")) return null;
    throw error;
  }
}
