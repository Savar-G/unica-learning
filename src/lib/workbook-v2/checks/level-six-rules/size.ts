import { authoredFractionRewrites } from "../../bank/authored-example";
import { writtenFraction } from "../../contract";
import { isRecord } from "../../shapes/shape";
import { valueOf } from "../../shapes/fraction-read";
import { arithmeticTree, exerciseExpressions, givenVariable, storedEquation, type ArithmeticNode } from "./exercise-math";
import { magnitude, normalizeMath, numbers, readableFace } from "./numbers";
import type { Report, RuleFace } from "./types";

const DENOMINATOR_CAP = 60;
const STANDALONE_LCM_CEILING = 120;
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

export function checkStandaloneLcm(pages: readonly RuleFace[], reportFor: (face: RuleFace) => Report) {
  const introduction = pages.find(face => face.model.page === 61 && /\bintroduce\b/i.test(face.ladder ?? ""));
  if (introduction && !/\bLCM\s*\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)\s*=/.test(introduction.solution ?? "")) {
    reportFor(introduction)("R2", "standalone-lcm-trio-solution", "The first Solution must model the LCM of three numbers.");
  }
  const opener = pages.find(face => face.model.page === 63 && /\btrio with a shared factor\b/i.test(face.ladder ?? ""));
  const equation = opener?.solution ?? pages[0]?.solution;
  const worked = equation && /\bLCM\s*\([^)]*\)\s*=\s*(\d+)\b/i.exec(equation);
  const solutionLcm = worked ? Number(worked[1]) : null;
  const records = pages.flatMap(face => {
    const report = reportFor(face);
    let pairs = 0;
    let trios = 0;
    const answers = face.items.flatMap(item => {
      const prompt = readableFace(item.face);
      if (!/^LCM\s*\(/i.test(prompt)) return [];
      const inputs = numbers(prompt).length;
      if (inputs === 2) pairs++;
      if (inputs === 3) trios++;
      const answer = Number(item.answer.parts[0]?.value);
      if (!Number.isInteger(answer) || answer < 1) return [];
      if (answer > STANDALONE_LCM_CEILING) report("R3", "standalone-lcm-ceiling",
        `LCM ${answer}; ceiling ${STANDALONE_LCM_CEILING}`, item.number);
      if (opener && face.model.sheetId === opener.model.sheetId && solutionLcm && answer > 2 * solutionLcm) {
        report("R3", "standalone-lcm-opener-size", `LCM ${answer}; at most twice the worked LCM ${solutionLcm}`, item.number);
      }
      return [answer];
    });
    if (pairs > 0 && pairs > trios && /\b(?:trio with a shared factor|only a pair shares a factor)\b/i.test(face.ladder ?? "")) {
      report("R3", "standalone-lcm-trio-majority", `Only ${trios} of ${trios + pairs} standalone LCM questions use three inputs`);
    }
    return answers.length ? [{ page: face.model.page, ladder: face.ladder ?? "", answers, pairs, trios }] : [];
  });
  if (opener && solutionLcm === null) reportFor(opener)("R3", "standalone-lcm-opener-reference", "The opener requires a worked LCM to set its size bound.");
  return records.length ? { ceiling: STANDALONE_LCM_CEILING, solutionLcm, pages: records } : null;
}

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
  const rewrites = authoredFractionRewrites(solution);
  if (rewrites) return rewrites.sources.join(" + ");
  const substitution = givenVariable(solution);
  return substitution ? substitution.expression.split("=")[0].replace(/\bx\b/g, substitution.value) : solution.split("=")[0];
}

function hasLargePrimeFactor(denominator: number): boolean {
  for (const prime of [2, 3, 5, 7, 11]) while (denominator > 1 && denominator % prime === 0) denominator /= prime;
  return denominator > 1;
}

const denominatorNumbers = (text: string) => [...normalizeMath(text).matchAll(/(?:\d|□)\s*\/\s*(\d+)/g)]
  .map(([, denominator]) => Number(denominator));

function checkPrintedDenominators(text: string, report: Report, question?: number, allowedDenominator?: number) {
  const denominators = new Set(denominatorNumbers(text));
  const largePrimes = [...denominators].filter(hasLargePrimeFactor);
  if (largePrimes.length) report("R3", "printed-denominator-prime-factor",
    `Printed denominator has a prime factor above 12: ${largePrimes.map(value => "/" + value).join(", ")}`, question);
  const tooLarge = [...denominators].filter(value => value > DENOMINATOR_CAP && value !== allowedDenominator);
  if (tooLarge.length) report("R3", "printed-denominator-cap",
    `Printed denominators ${tooLarge.map(value => "/" + value).join(", ")} exceed ${DENOMINATOR_CAP}`, question);
}

export function magnitudeBand(number: string): string {
  const text = normalizeMath(number).trim();
  const mixed = /^(\d+)\s+\d+\/(\d+)$/.exec(text) ?? /^()\d+\/(\d+)$/.exec(text);
  if (mixed) return `${mixed[1].replace(/^0+/, "").length} wholes, ${mixed[2].length}-digit denominator`;
  const decimal = /^(\d*)(?:\.(\d+))?$/.exec(text);
  return decimal ? `${decimal[1].replace(/^0+/, "").length} wholes, ${decimal[2]?.length ?? 0} places` : text;
}

function operandKinds(text: string): string {
  return numbers(text).map(value => {
    if (value.includes(" ")) return "mixed";
    if (value.includes(".")) return "decimal";
    const fraction = writtenFraction(value)?.fraction;
    if (!fraction) return "whole";
    return fraction.top >= fraction.bottom ? "improper" : "proper";
  }).join(",");
}

function solutionOperandShapes(face: RuleFace, worked: string): string[] {
  const items = face.items.filter(item => item.face.kind !== "story");
  const input = normalizeMath(worked);
  if (!/[+×÷-]/.test(input)) return [];
  const inverse = items.length > 0 && items.every(item => item.shape === "eq.fraction-inverse" && !givenVariable(storedEquation(item) ?? ""));
  if (inverse) {
    return items.flatMap(item => {
      const equation = storedEquation(item);
      if (!equation) return [];
      const [left, right] = equation.split("=");
      if (!right) return [];
      if (/^-?x\b/.test(left.trim()) && /[+×÷-]/.test(right)) {
        return [operandKinds(`${right} ${left}`)];
      }
      return [operandKinds(/-\s*x\s*$/.test(left) ? `${left} ${right}` : `${right} ${left}`)];
    });
  }
  return items.flatMap(item => {
    const prompt = exerciseExpressions(item)[0];
    return prompt && (input.match(/[+×÷-]/g)?.length === prompt.match(/[+×÷-]/g)?.length) ? [operandKinds(prompt)] : [];
  });
}

export function checkSolutionRange(face: RuleFace, sheet: readonly RuleFace[], report: Report) {
  if (!face.solution) return;
  const example = face.solution;
  checkPrintedDenominators(example, report);
  const given = givenVariable(example);
  const variables: number[] = [];
  const practice: number[] = [];
  for (const page of sheet) {
    for (const item of page.items) {
      const equation = storedEquation(item);
      const substitution = equation && givenVariable(equation);
      if (substitution) variables.push(magnitude(substitution.value));
      const raw = substitution ? substitution.expression.replace(/\bx\b/g, substitution.value)
        : equation ?? readableFace(item.face).split("=")[0];
      practice.push(...numbers(raw).map(magnitude).filter(Number.isFinite));
    }
  }
  const outOfRange = (actual: number[], scope: number[]) => {
    if (!scope.length) return;
    const from = Math.min(...scope), to = Math.max(...scope);
    const outside = actual.find(value => value < from - 1e-8 || value > to + 1e-8);
    if (outside !== undefined) return `${outside.toPrecision(6)} outside ${from.toPrecision(6)}–${to.toPrecision(6)}`;
  };
  const variable = given && outOfRange([magnitude(given.value)], variables);
  const worked = numbers(solutionInput(example));
  const singles = sheet.flatMap(page => page.items.map(item => numbers(storedEquation(item) ?? readableFace(item.face).split("=")[0])));
  const topOfBand = !given && worked.length === 1 && singles.length > 0 && singles.every(row => row.length === 1) &&
    magnitude(worked[0]) >= Math.min(...practice) - 1e-8 && singles.some(([value]) => value !== undefined && magnitudeBand(value) === magnitudeBand(worked[0]));
  const operands = topOfBand ? undefined : outOfRange(worked.map(magnitude).filter(Number.isFinite), practice);
  if (variable || operands) report("R2", "solution-number-range", variable ? `Given x: ${variable}` : `Worked operand: ${operands}`);
  const inputs = solutionInput(example);
  const shapes = solutionOperandShapes(face, inputs);
  if (shapes.length && !shapes.includes(operandKinds(inputs))) {
    report("R2", "solution-operand-shape", `Worked operands have forms ${operandKinds(inputs)}. Practice uses ${[...new Set(shapes)].join(" or ")}.`);
  }
  if (/\bcommon denominator found from the full trio\b/i.test(face.ladder ?? "")) {
    const nested = (text: string) => {
      const denominators = denominatorNumbers(text.split("=")[0]);
      return denominators.length !== 3 || denominators.reduce(lcm, 1) === Math.max(...denominators);
    };
    if (nested(example)) report("R2", "solution-full-trio-lcd", "The Solution must find the LCD from the full trio.");
  }
  const practiceItems = sheet.flatMap(({ items }) => items.filter(item => item.face.kind !== "story"));
  if (!practiceItems.length || /^LCM\b/i.test(example)) return;
  const exemptPlaces = PLACE_VALUE_TOPICS.has(face.model.topicCode);
  const maximum = Math.max(1, ...practiceItems.map(item => {
    const prompt = readableFace(item.face);
    return Math.max(expressionSize(prompt, exemptPlaces).commonDenominator, ...denominatorNumbers(prompt),
      ...item.answer.parts.flatMap(part => denominatorNumbers(part.value)));
  }));
  const opener = /-s01$/.test(face.model.sheetId);
  const limit = opener ? Math.min(24, maximum) : maximum;
  const workedLcd = /[+-]/.test(inputs) ? expressionSize(inputs, exemptPlaces).commonDenominator : 1;
  const used = Math.max(workedLcd, ...denominatorNumbers(example));
  if (used > limit) report("R2", "solution-denominator-range",
    `Solution uses denominator ${used}. Sheet maximum ${maximum}${opener ? ", topic opener cap 24" : ""}.`);
}

function checkIntermediateSize(item: RuleFace["items"][number], report: Report) {
  const denominators = new Set<number>();
  const negatives = new Set<string>();
  const stepDenominators = new Set<number>();
  function visit(node: ArithmeticNode, root: boolean) {
    if (node.op === "number") return;
    const denominator = Number(node.value.bottom);
    if (!root && (denominator > DENOMINATOR_CAP || hasLargePrimeFactor(denominator))) stepDenominators.add(denominator);
    visit(node.left, false);
    visit(node.right, false);
  }
  for (const expression of exerciseExpressions(item)) {
    const fractionInput = /\d+\/\d+/.test(expression);
    if (fractionInput) {
      const tree = arithmeticTree(expression);
      if (tree) visit(tree, true);
    }
    valueOf(expression, true, (left, op, right, result) => {
      if (result.top < BigInt(0)) negatives.add(`${result.top}/${result.bottom}`);
      if (fractionInput && (op === "+" || op === "-")) {
        const common = lcm(Number(left.bottom), Number(right.bottom));
        if (common > DENOMINATOR_CAP) denominators.add(common);
      }
    });
  }
  if (stepDenominators.size) report("R3", "intermediate-denominator",
    `Intermediate denominators ${[...stepDenominators].join(", ")} must be at most ${DENOMINATOR_CAP} with prime factors at most 12`, item.number);
  if (denominators.size) report("R3", "intermediate-common-denominator-cap",
    `Intermediate LCDs ${[...denominators].join(", ")}; allowed ${DENOMINATOR_CAP}`, item.number);
  if (negatives.size) report("R3", "negative-intermediate", `Intermediate values ${[...negatives].join(", ")}`, item.number);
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
    checkIntermediateSize(item, report);
    const size = expressionSize(prompt, placeValueExempt);
    const mixedWithDecimal = placeValueExempt && /\d+\s*[/⁄]\s*\d+/.test(prompt) && size.decimalPlaces > 0;
    const exception = sizeException(model.page, face.ladder, item.shape);
    checkPrintedDenominators(prompt, report, item.number, exception?.denominator);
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
        if (firstSheet && fraction.bottom > 24) report("R3", "opener-answer-denominator-cap", `Answer ${value}; opener cap 24`, item.number);
        if (hasLargePrimeFactor(fraction.bottom)) {
          report("R3", "answer-denominator-prime-factor", `Answer ${value}; denominator has a prime factor above 12`, item.number);
        }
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
