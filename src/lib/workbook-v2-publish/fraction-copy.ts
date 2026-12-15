// Checked question packages for v2 fraction sums and differences, so Maya can teach them (Level 5, Kumon E).
// Only two proper fractions, like or unlike denominators: Maya teaches the common denominator, the numerators and the
// simplest form. A whole or mixed operand needs a to-improper step she has no lines for, so those items stay
// not-checked and Maya holds them. Imports only the question package, so the stored-question reader can use it.
import {
  checkQuestionPackage,
  operationProblem,
  operationResult,
  operationText,
  sameValue,
  workedSteps,
  type AnswerValue,
  type Item,
  type Operation,
  type QuestionPackage,
  type WorkbookQuestionRef,
} from "@/lib/question-package";

type Fraction = Extract<AnswerValue, { type: "fraction" }>;
type FractionOperation = { kind: "fraction-add" | "fraction-subtract"; operands: [Fraction, Fraction] } & Operation;

/** The BC standard that names adding and subtracting fractions. */
export const FRACTION_STANDARD = "8.5";

const fraction = (numerator: number, denominator: number): Fraction => ({ type: "fraction", numerator, denominator });
const isProper = (f: Fraction) => Number.isSafeInteger(f.numerator) && Number.isSafeInteger(f.denominator) && f.numerator > 0 && f.numerator < f.denominator;

/** The sum or difference of two proper fractions, or null for any other operand. */
export function fractionOperation(kind: FractionOperation["kind"], a: Fraction, b: Fraction): FractionOperation | null {
  return isProper(a) && isProper(b) ? { kind, operands: [a, b] } : null;
}

/** Smaller sums and differences with one denominator, tried in order until the package check accepts one. */
function examples(kind: FractionOperation["kind"]): FractionOperation[] {
  const triples = kind === "fraction-add" ? [[1, 1, 3], [1, 1, 4], [1, 2, 5], [1, 1, 5], [2, 1, 5]] : [[2, 1, 3], [3, 1, 4], [3, 1, 5], [2, 1, 5], [4, 1, 5]];
  return triples.map(([x, y, d]) => ({ kind, operands: [fraction(x, d), fraction(y, d)] }));
}

/** The classic slips: tops with tops and bottoms with bottoms (1/2 + 1/3 as 2/5), or a numerator off by one. */
function slips({ kind, operands: [a, b] }: FractionOperation): QuestionPackage["wrongAnswers"] {
  const add = kind === "fraction-add";
  const top = add ? a.numerator + b.numerator : a.numerator - b.numerator;
  const bottom = add ? a.denominator + b.denominator : a.denominator - b.denominator;
  const out: QuestionPackage["wrongAnswers"] = [];
  if (top > 0 && bottom > 0) {
    out.push({ value: fraction(top, bottom), cause: "F2", description: add ? "Adds the numerators and the denominators" : "Subtracts the numerators and the denominators", step: null });
  }
  const right = operationResult({ kind, operands: [a, b] });
  if (right.type === "fraction") out.push({ value: fraction(right.numerator + 1, right.denominator), cause: "calculation", description: "Gives a different result.", step: null });
  return out;
}

/** A checked package for this sum or difference, when its result is `answer` and every check passes; else null. */
export function fractionPackage(
  operation: FractionOperation,
  answer: AnswerValue,
  base: { id: string; ref: WorkbookQuestionRef; text: string; level: number; regionId: string },
): QuestionPackage | null {
  if (operationProblem(operation) !== null || !sameValue(operationResult(operation), answer)) return null;
  const item: Item = {
    format: "write-number", scorable: true, parentChecked: false,
    regions: [{ id: base.regionId, kind: "box", label: null, answer }],
    checks: [{ kind: "operation", region: base.regionId }],
    error: null,
  };
  const steps = workedSteps(operation);
  // A slip that happens to be right (or listed twice) fails the check, so try each slip on its own, then both.
  const all = slips(operation);
  const wrongChoices = [all, ...all.map((w) => [w])];
  for (const example of examples(operation.kind)) {
    if (operationProblem(example) !== null) continue;
    for (const wrongAnswers of wrongChoices) {
      if (wrongAnswers.length === 0) continue;
      const candidate: QuestionPackage = {
        id: base.id, ref: base.ref, templateId: null, textSource: "code", text: base.text, item,
        answer: { value: answer, accepted: [], unit: null }, operation, steps, skill: { standard: FRACTION_STANDARD, skills: [] },
        level: base.level, difficulty: 2, wrongAnswers,
        easierExample: { text: `${operationText(example)} = ?`, operation: example, answer: operationResult(example), steps: workedSteps(example) },
      };
      if (checkQuestionPackage(candidate).ok) return candidate;
    }
  }
  return null;
}

/** "3/4", "3⁄4" (the printed fraction slash): a written fraction, or null. */
const FRACTION = String.raw`(\d{1,3})\s*[/⁄]\s*(\d{1,3})`;
const PROMPT = new RegExp(String.raw`^${FRACTION}\s*([+−-])\s*${FRACTION}\s*=\s*□$`);

/**
 * A v2 package stored not-checked before this mapping existed (books published before it), upgraded to a checked one
 * when its printed prompt is a sum or difference of two proper fractions and its one stored answer is that result.
 * Anything else returns null and stays as stored. Reads only the package itself: no question data is guessed.
 */
export function upgradedFractionPackage(pkg: QuestionPackage): QuestionPackage | null {
  if (!pkg.id.startsWith("v2:") || pkg.operation !== null || pkg.answer !== null || pkg.ref.source !== "workbook") return null;
  const regions = pkg.item?.regions ?? [];
  if (regions.length !== 1 || regions[0].kind !== "box" || regions[0].label !== null) return null;
  const answer = regions[0].answer as AnswerValue;
  if (answer.type !== "fraction" && answer.type !== "mixed" && answer.type !== "number") return null;
  const m = PROMPT.exec(pkg.text.trim());
  if (!m) return null;
  const kind = m[3] === "+" ? "fraction-add" : "fraction-subtract";
  const operation = fractionOperation(kind, fraction(Number(m[1]), Number(m[2])), fraction(Number(m[4]), Number(m[5])));
  if (!operation) return null;
  return fractionPackage(operation, answer, { id: pkg.id, ref: pkg.ref, text: pkg.text, level: pkg.level, regionId: regions[0].id });
}
