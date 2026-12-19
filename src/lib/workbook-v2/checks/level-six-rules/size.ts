import { writtenFraction } from "../../contract";
import { isRecord } from "../../shapes/shape";
import { valueOf } from "../../shapes/fraction-read";
import { magnitude, normalizeMath, numbers, readableFace } from "./numbers";
import type { Report, RuleFace } from "./types";

const DENOMINATOR_CAP = 60;
const DECIMAL_PLACES = 3;
const PLACE_VALUE_TOPICS = new Set(["6-14", "6-15", "6-16", "6-19", "6-20"]);
const HUNDREDTHS_ROWS = new Set([265, 266, 385, 386, 387, 388]);
export const isWholeMinusMixedTeachingRow = (face: RuleFace) => face.model.topicCode === "6-7" &&
  (face.model.page === 125 || face.model.page === 126) &&
  /\bsubtracting a mixed number from a whole\b/i.test(face.ladder ?? "");
export const isWholeMinusMixedProduct = (text: string) =>
  /^\(\s*\d+\s*-\s*\d+\s+\d+\/\d+\s*\)\s*×/.test(normalizeMath(text));
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
const lcm = (a: number, b: number): number => a / gcd(a, b) * b;

export function expressionSize(text: string, placeValueExempt = false) {
  const normalized = normalizeMath(text);
  const operands = numbers(normalized);
  const denominators = operands.flatMap(value => {
    const found = writtenFraction(value.replace(/^[-+]/, ""))?.fraction?.bottom;
    return found ? [found] : [];
  });
  if (denominators.length) for (const operand of operands) {
    const places = operand.match(/\.(\d+)$/)?.[1].length;
    if (places === undefined || placeValueExempt && places <= DECIMAL_PLACES) continue;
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

export function sizeException(page: number, step: string | undefined, shape: string) {
  if (!step || !HUNDREDTHS_ROWS.has(page) || shape !== "decimal.from-fraction" && shape !== "decimal.to-fraction") return undefined;
  const practice = step.split(/\bContinue\b|\bThen practise\b/i).at(-1) ?? step;
  const unit = /\b(thousandths|hundredths)\b/i.exec(practice)?.[1].toLowerCase();
  if (!unit) return undefined;
  return { denominator: 100, thousandths: unit === "thousandths", ladder: step };
}

type Size = ReturnType<typeof expressionSize>;
const bigger = (a: Size, b: Size) => a.commonDenominator > b.commonDenominator ||
  a.maxOperand > b.maxOperand + 1e-8 || a.decimalPlaces > b.decimalPlaces;

function solutionInput(solution: string): string {
  const substitution = /^x\s*=\s*([^.=]+)\.\s*([^=]+)=/.exec(solution);
  return substitution ? substitution[2].replace(/\bx\b/g, substitution[1].trim()) : solution.split("=")[0];
}

export function checkSize(
  face: RuleFace, openerSolution: string | undefined, report: Report, teachingSolution?: string,
) {
  const { model, items } = face;
  const placeValueExempt = PLACE_VALUE_TOPICS.has(model.topicCode);
  const solution = openerSolution && expressionSize(solutionInput(openerSolution), placeValueExempt);
  const teachingSize = teachingSolution && expressionSize(solutionInput(teachingSolution));
  const firstSheet = /-s01$/.test(model.sheetId);
  const bounds = { commonDenominator: 1, answerDenominator: 1, decimalPlaces: 0, maxOperand: 0, opener: null as Size | null,
    solution: solution || null, exceptions: [] as { page: number; ladder: string; denominator: number }[], difficulty: [] as number[] };
  for (const item of items) {
    const prompt = readableFace(item.face);
    const size = expressionSize(prompt, placeValueExempt);
    const mixedWithDecimal = placeValueExempt && /\d+\s*[/⁄]\s*\d+/.test(prompt) && size.decimalPlaces > 0;
    const exception = sizeException(model.page, face.ladder, item.shape);
    const violatesDenominator = (denominator: number) => denominator > DENOMINATOR_CAP && denominator !== exception?.denominator;
    const denominatorLimit = exception ? `${DENOMINATOR_CAP} or the approved /${exception.denominator}` : String(DENOMINATOR_CAP);
    bounds.commonDenominator = Math.max(bounds.commonDenominator, size.commonDenominator);
    bounds.decimalPlaces = Math.max(bounds.decimalPlaces, size.decimalPlaces);
    bounds.maxOperand = Math.max(bounds.maxOperand, size.maxOperand);
    if (exception && !bounds.exceptions.length) bounds.exceptions.push({ page: model.page, ladder: exception.ladder, denominator: exception.denominator });
    if (firstSheet) {
      const previous = bounds.opener ?? { commonDenominator: 1, maxOperand: 0, decimalPlaces: 0 };
      bounds.opener = {
        commonDenominator: Math.max(previous.commonDenominator, size.commonDenominator),
        maxOperand: Math.max(previous.maxOperand, size.maxOperand),
        decimalPlaces: Math.max(previous.decimalPlaces, size.decimalPlaces),
      };
      if (solution && bigger(size, solution)) report("R3", "opener-exceeds-solution", `Practice ${JSON.stringify(size)}; Solution ${JSON.stringify(solution)}`, item.number);
    }
    if (teachingSize && isWholeMinusMixedProduct(prompt) && bigger(size, teachingSize)) {
      report("R3", "teaching-practice-exceeds-solution", `Practice ${JSON.stringify(size)}; Solution ${JSON.stringify(teachingSize)}`, item.number);
    }
    bounds.difficulty.push(item.difficulty);
    if (violatesDenominator(size.commonDenominator)) report("R3", "common-denominator-cap", `LCD ${size.commonDenominator}; allowed ${denominatorLimit}`, item.number);
    for (const part of item.answer.parts) {
      const value = normalizeMath(part.value);
      const fraction = writtenFraction(value.replace(/^[-+]/, ""))?.fraction;
      if (fraction) {
        bounds.answerDenominator = Math.max(bounds.answerDenominator, fraction.bottom);
        if (violatesDenominator(fraction.bottom)) report("R3", "answer-denominator-cap", `Answer ${value}; allowed ${denominatorLimit}`, item.number);
        if (gcd(Math.abs(fraction.top), fraction.bottom) > 1 || fraction.bottom === 1) {
          report("R3", "unsimplified-answer", value, item.number);
        }
      }
      if (mixedWithDecimal && (part.kind === "decimal" || part.decimalQuantity) && !/^[+-]?(?:\d+|\d*\.\d+)$/.test(value)) {
        report("R3", "mixed-answer-not-terminating-decimal", value, item.number);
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

type SheetSize = Size & { answerDenominator: number };
type ProgressionException = { page: number; ladder: string; metric: "maxOperand"; from: number; to: 2 };
const jumpMetrics = [
  ["commonDenominator", "LCD", 20],
  ["answerDenominator", "answer denominator", 20],
  ["maxOperand", "largest operand", 1],
  ["decimalPlaces", "decimal places", 2],
] as const;

export function checkSheetSizeJumps(
  faces: readonly RuleFace[],
  sizes: readonly SheetSize[],
  reportFor: (face: RuleFace) => Report,
): ProgressionException[] {
  const sheets = new Map<string, { faces: RuleFace[]; size: SheetSize }>();
  for (const [i, face] of faces.entries()) {
    const previous = sheets.get(face.model.sheetId);
    if (!previous) {
      sheets.set(face.model.sheetId, { faces: [face], size: { ...sizes[i] } });
      continue;
    }
    previous.faces.push(face);
    for (const [key] of jumpMetrics) previous.size[key] = Math.max(previous.size[key], sizes[i][key]);
  }
  const exceptions: ProgressionException[] = [];
  const ordered = [...sheets.values()];
  for (let i = 1; i < ordered.length; i++) {
    const before = ordered[i - 1], after = ordered[i];
    const first = after.faces[0];
    const teachingRows = after.faces.filter(isWholeMinusMixedTeachingRow);
    const jumps = jumpMetrics.flatMap(([key, label, minimum]) => {
      const from = before.size[key], to = after.size[key];
      if (to < 2 * from || to - from < minimum) return [];
      if (key === "maxOperand" && before.faces[0].model.page === 123 && first.model.page === 125 &&
          from < 1 && to === 2 && teachingRows.length === after.faces.length) {
        for (const face of teachingRows) exceptions.push({ page: face.model.page, ladder: face.ladder!, metric: key, from, to });
        return [];
      }
      return [`${label} ${Number(from.toPrecision(5))} → ${Number(to.toPrecision(5))}`];
    });
    if (jumps.length) reportFor(first)("R3", "sheet-size-jump",
      `From p${before.faces[0].model.page}: ${jumps.join("; ")}`);
  }
  return exceptions;
}
