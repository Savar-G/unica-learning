import { add, fraction, multiply, type Fraction } from "./fraction";

export interface LinearForm {
  x: Fraction;
  y: Fraction;
  constant: Fraction;
}

const zero = fraction(0, 1);
const one = fraction(1, 1);
export function addChecked(a: Fraction, b: Fraction): Fraction {
  if (!Number.isSafeInteger(a.top * b.bottom) || !Number.isSafeInteger(b.top * a.bottom)) {
    throw new Error("the fraction arithmetic left the safe whole numbers");
  }
  return add(a, b);
}

const negative = (n: Fraction): Fraction => ({ top: -n.top, bottom: n.bottom });
export const difference = (a: Fraction, b: Fraction) => addChecked(a, negative(b));
const scale = ({ x, y, constant }: LinearForm, n: Fraction): LinearForm => ({
  x: multiply(x, n), y: multiply(y, n), constant: multiply(constant, n),
});
const sumOf = (a: LinearForm, b: LinearForm): LinearForm => ({
  x: addChecked(a.x, b.x), y: addChecked(a.y, b.y), constant: addChecked(a.constant, b.constant),
});
const isScalar = ({ x, y }: LinearForm) => x.top === 0 && y.top === 0;

export function readLinearForm(text: string): LinearForm | null {
  if (text.length > 56 || /[\d.]\s+[\d.]/.test(text)) return null;
  const compact = text.replace(/\s+/g, "");
  const matched = compact.match(/(?:0|[1-9]\d?)(?:\.\d{1,3})?|[xy()+\-/]/g);
  if (!matched || matched.join("") !== compact) return null;
  const tokens: readonly string[] = matched;
  let at = 0;

  function atom(): LinearForm | null {
    const token = tokens[at++];
    if (token === "x" || token === "y") return { x: token === "x" ? one : zero, y: token === "y" ? one : zero, constant: zero };
    if (token === "(") {
      const inside = expression();
      return tokens[at++] === ")" ? inside : null;
    }
    if (!token || !/^\d/.test(token)) return null;
    const [whole, decimals = ""] = token.split(".");
    return { x: zero, y: zero, constant: fraction(Number(whole + decimals), 10 ** decimals.length) };
  }

  function term(): LinearForm | null {
    const sign = tokens[at] === "-" ? -1 : 1;
    if (sign === -1) at++;
    let value = atom();
    if (!value) return null;
    while (tokens[at] === "/" || tokens[at] === "(" || tokens[at] === "x" || tokens[at] === "y") {
      if (tokens[at] === "/") {
        at++;
        const bottom = tokens[at++];
        if (!bottom || !/^[1-9]\d?$/.test(bottom)) return null;
        value = scale(value, fraction(1, Number(bottom)));
      } else {
        const next = atom();
        if (!next) return null;
        if (isScalar(value)) value = scale(next, value.constant);
        else if (isScalar(next)) value = scale(value, next.constant);
        else return null;
      }
    }
    return sign === 1 ? value : scale(value, fraction(-1, 1));
  }

  function expression(): LinearForm | null {
    let value = term();
    if (!value) return null;
    while (tokens[at] === "+" || tokens[at] === "-") {
      const sign = tokens[at++] === "-" ? -1 : 1;
      const next = term();
      if (!next) return null;
      value = sumOf(value, sign === 1 ? next : scale(next, fraction(-1, 1)));
    }
    return value;
  }

  const form = expression();
  return at === tokens.length ? form : null;
}
