// Answer keys for whole-number workbook questions. Layout decides where each part is written.
import type { Answer } from "../contract";
import { wholeNumber, type Item } from "./shape";

interface ProductQuestion { a: number; b: number }

export function productAnswer(a: number, b: number): Answer {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 10 || a > 9999 || b < 2 || b > 99 || (b >= 10 && a >= 100)) {
    throw new RangeError("Expected two to four digits by one digit, or two digits by two digits");
  }
  return wholeNumber(a * b);
}

/** Work from the two operand rows alone, adding copies of each column's digit. */
export function solveProductRows(rows: readonly string[]): Item<ProductQuestion> | null {
  const [top, low] = rows;
  if (rows.length !== 2 || !/^[1-9]\d{1,3}$/.test(top) || !/^×(?:[2-9]|[1-9]\d)$/.test(low)) return null;
  if (low.length === 3 && top.length !== 2) return null;
  const times = Number(low.slice(1));
  let carry = 0;
  let written = "";
  for (const digit of [...top].reverse()) {
    let column = carry;
    for (let i = 0; i < times; i++) column += Number(digit);
    const text = String(column);
    written = text.slice(-1) + written;
    carry = Number(text.slice(0, -1));
  }
  return { question: { a: Number(top), b: times }, answer: wholeNumber(carry > 0 ? String(carry) + written : written) };
}

/** One answer area is reserved for exact division. A remainder area can also hold zero. */
export function divisionAnswer(dividend: number, divisor: number, parts: 1 | 2): Answer {
  if (!Number.isInteger(dividend) || dividend < 0 || dividend > 999999 || !Number.isInteger(divisor) || divisor < 2 || divisor > 99 || (parts !== 1 && parts !== 2)) {
    throw new RangeError("Expected a dividend of up to six digits and a divisor from 2 to 99");
  }
  const quotient = Math.floor(dividend / divisor);
  const remainder = dividend % divisor;
  if (parts === 1) {
    if (remainder !== 0) throw new RangeError("An inexact division needs a remainder area");
    return wholeNumber(quotient);
  }
  return { parts: [
    { name: "quotient", kind: "whole-number", value: String(quotient) },
    { name: "remainder", kind: "whole-number", value: String(remainder) },
  ] };
}
