// The keyterms of a voice call (#326): the words the speech-to-text is told to expect, from the call's question package.
// Pure: no network, no clock. Re-exported from src/lib/maya-voice.ts.
import type { AnswerValue, QuestionPackage } from "@/lib/question-package";

/** AssemblyAI takes at most 100 keyterms, each at most 50 characters. */
export const MAX_KEYTERMS = 100;
export const MAX_KEYTERM_CHARS = 50;

/** The number words children confuse by sound: thirteen and thirty, fourteen and forty, and so on to nineteen and ninety. */
export const CONFUSABLE_NUMBER_WORDS = [
  "thirteen", "thirty", "fourteen", "forty", "fifteen", "fifty", "sixteen", "sixty", "seventeen", "seventy", "eighteen", "eighty", "nineteen", "ninety",
] as const;
/** A few words a child uses in math. */
export const MATH_KEYTERMS = [
  "carried", "regroup", "regrouped", "borrow", "ones", "tens", "hundreds", "plus", "minus", "times", "divided by", "equals", "remainder", "numerator", "denominator", "decimal",
] as const;

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** A whole number from 0 to 9999 in words ("forty-seven", "one hundred five"), or null outside that. */
function wholeWords(n: number): string | null {
  if (!Number.isInteger(n) || n < 0 || n > 9999) return null;
  if (n < 20) return ONES[n];
  if (n < 100) return n % 10 ? `${TENS[Math.floor(n / 10)]}-${ONES[n % 10]}` : TENS[n / 10];
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${wholeWords(n % 100)}` : ""}`;
  return `${ONES[Math.floor(n / 1000)]} thousand${n % 1000 ? ` ${wholeWords(n % 1000)}` : ""}`;
}

/** A non-negative number as the words a child says: "0.85" is "zero point eight five". Null when code has no words for it. */
function spokenNumber(n: number): string | null {
  if (!Number.isFinite(n) || n < 0) return null;
  if (Number.isInteger(n)) return wholeWords(n);
  const [whole, decimals] = String(n).split(".");
  const head = wholeWords(Number(whole));
  if (head === null || !decimals || !/^\d{1,4}$/.test(decimals)) return null;
  return `${head} point ${[...decimals].map((d) => ONES[Number(d)]).join(" ")}`;
}

/** The numbers an answer value holds: a number or amount, the parts of a fraction, a remainder form, a time. */
function numbersOfValue(v: AnswerValue): number[] {
  switch (v.type) {
    case "number": case "quantity": return [v.value];
    case "fraction": return [v.numerator, v.denominator];
    case "mixed": return [v.whole, v.numerator, v.denominator];
    case "remainder": return [v.quotient, v.remainder];
    case "compound": return v.parts.map((p) => p.value);
    case "time": return [v.hours, v.minutes];
    default: return [];
  }
}

/** The number of an operand: a plain number, or an answer value; an expression (a string) holds none. */
const numbersOfOperand = (o: unknown): number[] =>
  typeof o === "number" ? [o] : o !== null && typeof o === "object" && "type" in o ? numbersOfValue(o as AnswerValue) : [];

/** The number written backwards: 47 is 74, 70 is 7. Null for a number with one digit, or one that reads the same. */
function reversed(n: number): number | null {
  if (!Number.isInteger(n) || n < 10) return null;
  const r = Number([...String(n)].reverse().join(""));
  return r === n ? null : r;
}

/**
 * The terms the speech-to-text is told to expect in a call, from the call's question package: the right answer AND the
 * wrong answers a child is likely to say, so no answer is favoured over another (a model told to expect only the right
 * answer can hear it in what was said). In order, each as digits and as words: the answer, the stored wrong answers, the
 * operands, the answer and its neighbours (plus or minus 1 and 10) and its digits reversed; then the number words that
 * sound alike (thirteen and thirty) and a few math words. At most MAX_KEYTERMS terms of MAX_KEYTERM_CHARS characters.
 * It reads only the package's numbers and codes, never its text, so no name can be in it. Null package: the fixed words.
 */
export function callKeyterms(pkg: QuestionPackage | null): string[] {
  const numbers: number[] = [];
  if (pkg) {
    const answers = pkg.answer ? numbersOfValue(pkg.answer.value) : [];
    numbers.push(...answers);
    for (const w of pkg.wrongAnswers) numbers.push(...numbersOfValue(w.value));
    for (const o of (pkg.operation?.operands ?? []) as unknown[]) numbers.push(...numbersOfOperand(o));
    const main = pkg.answer && (pkg.answer.value.type === "number" || pkg.answer.value.type === "quantity") ? pkg.answer.value.value : null;
    if (main !== null) {
      for (const near of [main + 1, main - 1, main + 10, main - 10]) numbers.push(near);
      const flipped = reversed(main);
      if (flipped !== null) numbers.push(flipped);
    }
  }
  const terms: string[] = [];
  const add = (term: string | null) => { if (term && term.length <= MAX_KEYTERM_CHARS) terms.push(term); };
  const fixed = CONFUSABLE_NUMBER_WORDS.length + MATH_KEYTERMS.length;
  const seenNumbers = new Set<string>();
  for (const n of numbers) {
    if (!Number.isFinite(n) || n < 0 || seenNumbers.has(String(n))) continue;
    seenNumbers.add(String(n));
    add(String(n));
    add(spokenNumber(n));
  }
  const questionTerms = [...new Set(terms.map((t) => t.toLowerCase()))].slice(0, MAX_KEYTERMS - fixed);
  const out = [...questionTerms];
  for (const w of [...CONFUSABLE_NUMBER_WORDS, ...MATH_KEYTERMS]) if (!out.includes(w)) out.push(w);
  return out.slice(0, MAX_KEYTERMS);
}
