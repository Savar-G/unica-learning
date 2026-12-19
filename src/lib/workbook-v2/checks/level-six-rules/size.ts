import { writtenFraction } from "../../contract";
import { isRecord } from "../../shapes/shape";
import { valueOf } from "../../shapes/fraction-read";
import { magnitude, normalizeMath, numbers, readableFace } from "./numbers";
import type { Report, RuleFace } from "./types";

const DENOMINATOR_CAP = 60;
const DECIMAL_PLACES = 3;
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
const lcm = (a: number, b: number): number => a / gcd(a, b) * b;

export function expressionSize(text: string) {
  const normalized = normalizeMath(text);
  const operands = numbers(normalized);
  const denominators = operands.flatMap(value => {
    const found = writtenFraction(value.replace(/^[-+]/, ""))?.fraction?.bottom;
    return found ? [found] : [];
  });
  if (denominators.length) for (const operand of operands) {
    if (!operand.includes(".")) continue;
    const rational = valueOf(operand);
    if (rational) denominators.push(Number(rational.bottom));
  }
  const conversionPlaces = operands.map(value => value.match(/\.(\d+)/)?.[1].length ?? 0);
  return {
    commonDenominator: denominators.reduce(lcm, 1),
    maxOperand: Math.max(0, ...operands.map(magnitude).filter(Number.isFinite).map(Math.abs)),
    decimalPlaces: Math.max(0, ...conversionPlaces),
  };
}

export function sizeException(step: string | undefined, shape: string) {
  if (!step || shape !== "decimal.from-fraction" && shape !== "decimal.to-fraction") return undefined;
  const practice = step.split(/\bContinue\b|\bThen practise\b/i).at(-1) ?? step;
  const unit = /\b(thousandths|hundredths)\b/i.exec(practice)?.[1].toLowerCase();
  if (!unit) return undefined;
  return { denominator: unit === "thousandths" ? 1000 : 100, thousandths: unit === "thousandths", ladder: step };
}

type Size = ReturnType<typeof expressionSize>;
const bigger = (a: Size, b: Size) => a.commonDenominator > b.commonDenominator ||
  a.maxOperand > b.maxOperand + 1e-8 || a.decimalPlaces > b.decimalPlaces;

export function checkSize(face: RuleFace, openerSolution: string | undefined, report: Report) {
  const { model, items } = face;
  const solution = openerSolution && expressionSize(openerSolution.split("=")[0]);
  const firstSheet = /-s01$/.test(model.sheetId);
  const bounds = { commonDenominator: 1, answerDenominator: 1, decimalPlaces: 0, opener: null as Size | null,
    solution: solution || null, exceptions: [] as { page: number; ladder: string; denominator: number }[], difficulty: [] as number[] };
  for (const item of items) {
    const prompt = readableFace(item.face);
    const size = expressionSize(prompt);
    const exception = sizeException(face.ladder, item.shape);
    const cap = exception?.denominator ?? DENOMINATOR_CAP;
    bounds.commonDenominator = Math.max(bounds.commonDenominator, size.commonDenominator);
    bounds.decimalPlaces = Math.max(bounds.decimalPlaces, size.decimalPlaces);
    if (exception && !bounds.exceptions.length) bounds.exceptions.push({ page: model.page, ladder: exception.ladder, denominator: cap });
    if (firstSheet) {
      const previous = bounds.opener ?? { commonDenominator: 1, maxOperand: 0, decimalPlaces: 0 };
      bounds.opener = {
        commonDenominator: Math.max(previous.commonDenominator, size.commonDenominator),
        maxOperand: Math.max(previous.maxOperand, size.maxOperand),
        decimalPlaces: Math.max(previous.decimalPlaces, size.decimalPlaces),
      };
      if (solution && bigger(size, solution)) report("R3", "opener-exceeds-solution", `Practice ${JSON.stringify(size)}; Solution ${JSON.stringify(solution)}`, item.number);
    }
    bounds.difficulty.push(item.difficulty);
    if (size.commonDenominator > cap) report("R3", "common-denominator-cap", `LCD ${size.commonDenominator} exceeds ${cap}`, item.number);
    for (const part of item.answer.parts) {
      const value = normalizeMath(part.value);
      const fraction = writtenFraction(value.replace(/^[-+]/, ""))?.fraction;
      if (fraction) {
        bounds.answerDenominator = Math.max(bounds.answerDenominator, fraction.bottom);
        if (fraction.bottom > cap) report("R3", "answer-denominator-cap", `Answer ${value}; cap ${cap}`, item.number);
        if (gcd(Math.abs(fraction.top), fraction.bottom) > 1 || fraction.bottom === 1) {
          report("R3", "unsimplified-answer", value, item.number);
        }
      }
      const places = expressionSize(value).decimalPlaces;
      bounds.decimalPlaces = Math.max(places, bounds.decimalPlaces);
      if (places > DECIMAL_PLACES && !exception?.thousandths) report("R3", "decimal-answer-places", `${value} has ${places} places`, item.number);
      if (item.face.kind !== "story") continue;
      const numeric = valueOf(value);
      const solver = isRecord(item.question) && isRecord(item.question.solver) && isRecord(item.question.solver.rational)
        ? item.question.solver.rational : undefined;
      if (numeric && (solver?.answer === "decimal" || /(?:as a decimal|decimal (?:answer|form|amount))/i.test(prompt))) {
        let bottom = numeric.bottom;
        for (const factor of [BigInt(2), BigInt(5)]) while (bottom % factor === BigInt(0)) bottom /= factor;
        if (bottom > BigInt(1)) report("R3", "repeating-story-decimal", `Decimal requested for ${value}`, item.number);
      }
    }
    if (size.decimalPlaces > DECIMAL_PLACES && !exception?.thousandths) {
      report("R3", "decimal-prompt-places", `Prompt has ${size.decimalPlaces} decimal places`, item.number);
    }
    if (item.face.kind === "story" && /(?:\d+\.\d*(?:…|\.\.\.)|\boverline\b)/i.test(prompt)) {
      report("R3", "printed-repeating-decimal", prompt, item.number);
    }
  }
  return bounds;
}
