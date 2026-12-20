import { authoredFractionRewrites } from "../bank/authored-example";
import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { faceTokenText, MIXED_REWRITE_TEMPLATE, tokenText, type BookItem, type Face, type Side } from "../contract";
import { canonicalJson } from "../hash";
import { MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import { expressionFace, gcd, lcm } from "../shapes/fraction";
import { isSame, valueOf } from "../shapes/fraction-read";
import { isRecord } from "../shapes/shape";
import type { StoryQuestion } from "../shapes/story";
import { hasStoryMultiplicationOrDivision } from "../themes/fraction-story";
import { commonDenominator, commonDenominatorLimit, commonDenominatorProblem } from "./common-denominator";
import { solutionResultProblem } from "./solution-rules";
import { fractionalStoryExpression, storyExerciseKey } from "./story-exercise-key";
import { levelFiveDenominatorCap, levelFiveDenominatorFloor, levelFiveOperandCap } from "./level-five-denominators";
import { notationText } from "../notation";

export const WORKBOOK_CONTENT_RULES = "source-content-v1" as const;
export type WorkbookContentRules = typeof WORKBOOK_CONTENT_RULES;

export const contentRulesFor = (version: { name?: unknown; contentRules?: unknown } | null | undefined): WorkbookContentRules | undefined =>
  version?.contentRules === WORKBOOK_CONTENT_RULES ? WORKBOOK_CONTENT_RULES : undefined;

const operand = /^(?:(\d+) )?(\d+)\/(\d+)$|^(\d+)$/;
const skillTopics = new Set(["5-4", "5-7", "5-8", "5-9", "5-11", "5-16"]);
const reductionShapes = new Set(["frac.reduce", "frac.reduce-once"]);
const printedFractions: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4" };
const loneNumber = /^\s*(?:[+−-]?\d+(?:\.\d+)?(?: \d+\/\d+)?|[+−-]?\d+\/\d+)\s*=\s*□\s*$/;
const conversionTasks: Record<string, RegExp> = {
  "frac.to-improper": /\b(?:write|convert|change|rewrite)\b.*\bimproper fractions?\b/i,
  "frac.to-mixed": /\b(?:write|convert|change|rewrite)\b.*\bmixed (?:numbers?|fractions?)\b/i,
  "frac.reduce": /\b(?:reduce|simplify|lowest terms|simplest form)\b/i,
  "frac.reduce-once": /\b(?:reduce|simplify|divide)\b/i,
};

function equation(face: Face): string | null {
  if (face.kind === "column") return `${face.top} ${face.sign} ${face.bottom}`;
  if (face.kind === "fields" || face.kind === "figure") return face.prompt;
  if (face.kind !== "equation") return null;
  return face.tokens.map(t => "blank" in t ? "□" : faceTokenText(t)).join(" ")
    .replace(/⁄/g, "/").replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").trim();
}

function part(text: string) {
  const match = operand.exec(text.trim());
  if (!match) return null;
  return match[4] ? { whole: Number(match[4]), top: 0, bottom: 1 } :
    { whole: Number(match[1] ?? 0), top: Number(match[2]), bottom: Number(match[3]) };
}

function binary(text: string) {
  const pair = /^(.+?)\s*([+−×÷-])\s*(.+)$/.exec(text);
  if (!pair) return null;
  const left = part(pair[1]), right = part(pair[3]);
  return left && right ? { left, right, sign: pair[2].replace("-", "−"), terms: [pair[1].trim(), pair[3].trim()] } : null;
}

function pairOf(text: string) {
  return /^LCM\(\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+))?\s*\)$/i.exec(text)?.slice(1).filter(Boolean).map(Number);
}

function rewriteParts(face: Face, rewriteOnly = true) {
  const text = equation(face) ?? "";
  const rewrite = /(\d+)\/(\d+)\s*=\s*□\/(\d+)/g;
  if (rewriteOnly && text.replace(rewrite, "").trim()) return [];
  return [...text.matchAll(rewrite)].map(([, numerator, denominator, target]) => ({
    numerator: Number(numerator), denominator: Number(denominator), target: Number(target),
  }));
}

export function printedExerciseKeys(face: Face, shape: string, question: unknown): string[] {
  const rewrites = rewriteParts(face);
  if (rewrites.length) return rewrites.map(({ numerator, denominator, target }) => `${numerator}/${denominator}=□/${target}`);
  const printed = printedExerciseKey(face, shape, question);
  const story = face.kind === "story" ? storyExerciseKey(question) : undefined;
  const arithmetic = face.kind === "story" ? fractionalStoryExpression(question) : undefined;
  return [printed, ...(story ? [story] : []), ...(arithmetic ? [printedExerciseKey(expressionFace(arithmetic), shape, question)] : [])];
}

const pairKey = (numbers: number[]) => numbers.sort((a, b) => a - b).join(",");

export function rewritePairKey(face: Face): string | undefined {
  const rewrites = rewriteParts(face);
  return rewrites.length === 2 ? pairKey(rewrites.map(({ denominator }) => denominator)) : undefined;
}

export function lcmPairKey(face: Face): string | undefined {
  const numbers = pairOf(equation(face)?.split("=")[0].trim() ?? "");
  return numbers?.length === 2 ? pairKey(numbers) : undefined;
}

export function linkedRewriteProblems(sheet: SnapshotSheet, items: readonly BookItem[]): string[] {
  const sides: readonly Side[] = ["front", "back"];
  return sides.flatMap(side => {
    const source = sheet[side];
    if (source.template.id !== MIXED_REWRITE_TEMPLATE) return [];
    const [lcmRow] = MIXED_REWRITE_ROWS;
    const own = items.filter(item => item.side === side).sort((a, b) => a.number - b.number);
    const prompts = own.slice(0, lcmRow.count);
    const pairs = own.slice(lcmRow.count, lcmRow.count * 2);
    const location = `Sheet "${sheet.id}", ${side}`;
    const problems: string[] = [];
    if (!/\bLCMs?\b/i.test(source.instruction) || !/\b(?:rewrit\w*|numerators?)\b/i.test(source.instruction)
        || !/\b(?:match\w*|same|correspond\w*|use (?:them|the LCMs?)|then write the missing)\b/i.test(source.instruction)) {
      problems.push(`${location}, the instruction must ask for the LCMs and connect them to the matching fraction rewrites.`);
    }
    if (prompts.length !== lcmRow.count || pairs.length !== lcmRow.count) {
      return [...problems, `${location}, needs ${lcmRow.count} LCM prompts followed by their paired rewrites.`];
    }
    for (const [index, item] of prompts.entries()) {
      const key = lcmPairKey(item.face);
      const paired = pairs[index];
      if (!key || key !== rewritePairKey(paired.face)) {
        problems.push(`${location}, question ${item.number} asks for an LCM with no matching rewrite in question ${paired.number}.`);
        continue;
      }
      const denominator = key.split(",").map(Number).reduce(lcm, 1);
      if (rewriteParts(paired.face).some(part => part.target !== denominator)) {
        problems.push(`${location}, question ${paired.number} must use its LCM ${denominator} as the target denominator.`);
      }
    }
    return problems;
  });
}

export function printedExerciseKey(face: Face, shape: string, question: unknown): string {
  if (face.kind === "bracket") return `${face.inside}÷${face.outside}`;
  if (face.kind === "fields") return canonicalJson(["fields", face.prompt, face.rows.map(row => row.label)]);
  if (face.kind === "story") return face.tokens.map(tokenText).join(" ").replace(/\s+/g, " ").trim();
  if (face.kind === "figure") return canonicalJson(face);
  const text = equation(face);
  const expression = text?.split("=")[0].trim();
  const pair = expression && pairOf(expression);
  if (pair) return `LCM(${pair.sort((a, b) => a - b).join(",")})`;
  const sum = expression && binary(expression);
  if (sum) return (sum.sign === "+" || sum.sign === "×" ? sum.terms.sort() : sum.terms).join(sum.sign);
  if (text) return `${expression && loneNumber.test(text) ? shape + ":" : ""}${text.replace(/\s/g, "")}`;
  return `${shape} ${canonicalJson(question)}`;
}

function unordered(expression: string): string {
  const sign = ["+", "×"].find(one => expression.includes(one));
  return sign && !/[()÷−:]/.test(expression) && !expression.includes(sign === "+" ? "×" : "+")
    ? expression.split(sign).map(term => term.trim()).sort().join(sign) : expression;
}

export function visibleQuestionKeys(face: Face, shape: string, question: unknown): string[] {
  if (face.kind === "story") {
    const keys = printedExerciseKeys(face, shape, question);
    const arithmetic = fractionalStoryExpression(question);
    return arithmetic ? [...keys.slice(0, -1), ...visibleQuestionKeys(expressionFace(arithmetic), shape, question)] : keys;
  }
  if (face.kind === "figure" || rewriteParts(face).length) return printedExerciseKeys(face, shape, question);
  const text = (face.kind === "bracket" ? `${face.inside} ÷ ${face.outside}` : equation(face))?.replace(/(\d),(?=\d{3})/g, "$1").replace(/[-–]/g, "−");
  if (!text) return printedExerciseKeys(face, shape, question);
  const [asked, ...rest] = text.split("=").map(part => part.trim());
  const pair = pairOf(asked);
  if (pair) return [`LCM(${pair.sort((a, b) => a - b).join(",")})`];
  const works = /[\d)]\s*[+−×÷]\s*[\d(]/.test(asked) && !asked.includes("□");
  if (works) return [unordered(asked).replace(/\s*([+−×÷=])\s*/g, "$1")];
  if (face.kind === "fields") return printedExerciseKeys(face, shape, question);
  return [rest.some(part => /\d/.test(part)) ? text : asked];
}

export function visibleSolutionKeys(written: string, shape: string): string[] {
  const substitution = /^x = ([0-9 /]+)\. ([^=]+?) = /.exec(written);
  if (substitution && shape === "eq.fraction-inverse") {
    return visibleQuestionKeys(expressionFace(`x = ${substitution[1]}. Work out ${substitution[2]}`), shape, {});
  }
  if (shape.startsWith("frac.rewrite")) {
    const rewrites = authoredFractionRewrites(written);
    if (rewrites) return rewrites.sources.map(source => `${source}=□/${rewrites.target}`);
    const rewrite = /^(\d+\/\d+) = \d+\/(\d+)$/.exec(written);
    if (rewrite) return [`${rewrite[1]}=□/${rewrite[2]}`];
  }
  return visibleQuestionKeys(expressionFace(written.split("=")[0].trim()), shape, {});
}

export function exerciseDenominator(face: Face): number {
  if (face.kind === "story") {
    const fractions = face.tokens.filter(token => token.kind === "math").map(token => {
      const text = tokenText(token).replace(/⁄/g, "/");
      return part(printedFractions[text] ?? text)?.bottom ?? 1;
    });
    return fractions.reduce(lcm, 1);
  }
  const text = equation(face);
  if (!text) return 1;
  const prompt = text.split("=")[0].trim();
  const pair = pairOf(prompt);
  if (pair) return pair.reduce(lcm, 1);
  const printed = [...text.matchAll(/\/(\d+)/g)].map(match => Number(match[1]));
  if (printed.length === 0) return 1;
  if (prompt.includes("×") || prompt.includes("÷")) return Math.max(...printed);
  return /[+−-]/.test(prompt) ? printed.reduce(lcm, 1) : Math.max(...printed);
}

const UNRELATED_5_4 = new Set([8, 9]);
const NESTED_5_7 = new Set([4, 6]);
const CARRY_5_8 = new Set([4, 5, 8, 9]);
const FRACTIONS_ONLY_5_8 = new Set([5, 6, 7, 9]);
const NO_CARRY_5_9 = new Set([2, 3, 7, 9]);

const FRACTION_TIMES_FRACTION_5_16 = new Set(["5 front", "5 back", "8 front", "8 back", "9 front", "9 back"]);
const FRACTION_TIMES_MIXED_5_16 = new Set(["6 front", "6 back", "7 back", "8 front", "8 back", "9 front", "9 back"]);

function skillProblem(topic: string, sheetNumber: number, sideName: "front" | "back", expression: string): string | null {
  const sum = binary(expression);
  if (!sum) return skillTopics.has(topic) ? "requires the topic’s arithmetic operation" : null;
  const { left: a, right: b, sign } = sum;
  const alignedLeft = a.top * b.bottom, alignedRight = b.top * a.bottom;
  const carries = alignedLeft + alignedRight >= a.bottom * b.bottom;
  const related = a.bottom % b.bottom === 0 || b.bottom % a.bottom === 0;
  switch (topic) {
    case "5-4": return sign === "+" && (related || UNRELATED_5_4.has(sheetNumber)) ? null : "requires related denominators";
    case "5-7": {
      const allowsNested = NESTED_5_7.has(sheetNumber);
      const coprime = gcd(a.bottom, b.bottom) === 1;
      const nested = a.bottom !== b.bottom && related;
      if (sign === "+" && a.bottom > 1 && b.bottom > 1 && (coprime || (allowsNested && nested))) return null;
      return allowsNested ? "requires coprime or nested denominators" : "requires coprime denominators";
    }
    case "5-8": {
      const mixed = a.whole > 0 || b.whole > 0;
      if (sign === "+" && (mixed || FRACTIONS_ONLY_5_8.has(sheetNumber)) && (!carries || CARRY_5_8.has(sheetNumber))) return null;
      if (sign === "+" && mixed) return "requires a mixed-number sum without a carry";
      return sign === "+" && !carries ? "requires a mixed-number sum" : "requires a mixed-number sum without a carry";
    }
    case "5-9": return sign === "+" && (carries || NO_CARRY_5_9.has(sheetNumber)) ? null : "requires a sum with a carry";
    case "5-11": return sign === "−" && alignedLeft >= alignedRight ? null : "requires subtraction without borrowing";
    case "5-16": {
      if (sign === "×" && (a.bottom === 1) !== (b.bottom === 1)) return null;
      const kinds = [a, b].map(factor => factor.bottom === 1 ? "whole" : factor.whole > 0 ? "mixed" : "fraction").sort().join(" ");
      const place = `${sheetNumber} ${sideName}`;
      const taught = (kinds === "fraction fraction" && FRACTION_TIMES_FRACTION_5_16.has(place)) ||
        (kinds === "fraction mixed" && FRACTION_TIMES_MIXED_5_16.has(place));
      return sign === "×" && taught ? null : "requires a fraction and a whole-number factor";
    }
    default: return null;
  }
}

function unreducedFactor(expression: string): boolean {
  const factors = /(?:^|[ (])(?:[−-]?\d+ )?(\d+)\/(\d+)\s*×|×\s*\(?\s*(?:[−-]?\d+ )?(\d+)\/(\d+)/g;
  return [...expression.matchAll(factors)].some(([, a, b, c, d]) => {
    const top = Number(a ?? c), bottom = Number(b ?? d);
    return bottom === 1 || gcd(top, bottom) > 1;
  });
}

function hasUnreducedSource(face: Face, expression: string): boolean {
  const rewrites = rewriteParts(face);
  if (rewrites.length) return rewrites.some(({ numerator, denominator }) => gcd(numerator, denominator) > 1);
  const text = face.kind === "story"
    ? face.tokens.map(token => token.notation ? notationText(token.notation) : tokenText(token)).join(" ")
    : expression;
  return [...text.matchAll(/(\d+)\s*[/⁄]\s*(\d+)/g)].some(([, top, bottom]) => gcd(Number(top), Number(bottom)) > 1);
}

function trivial(expression: string, sameValueDivision: boolean): string | null {
  const text = expression.replace(/[−–]/g, "-");
  if (/(?:^|[(+×÷-])\s*0(?:\.0+)?\s*\+|\+\s*0(?:\.0+)?(?=\s*(?:[)×÷+-]|$))/.test(text)) return "+ 0";
  if (/[\w)]\s*-\s*0(?:\.0+)?(?=\s*(?:[)×÷+-]|$))/.test(text)) return "− 0";
  if (/×\s*1(?:\.0+)?(?=\s*(?:[)×÷+-]|$))|(?:^|[(+÷-])\s*1(?:\.0+)?\s*×/.test(text)) return "× 1";
  if (/÷\s*1(?:\.0+)?(?=\s*(?:[)×÷+-]|$))/.test(text)) return "÷ 1";
  let result: string | null = null;
  const zero = BigInt(0);
  valueOf(text, true, (left, sign, right) => {
    if (sign === "+" && (left.top === zero || right.top === zero)) result ??= "+ 0";
    if (sign === "-" && right.top === zero) result ??= "− 0";
    if (sign === "×" && (left.top === left.bottom || right.top === right.bottom)) result ??= "× 1";
    if (sign === "÷" && right.top === right.bottom) result ??= "÷ 1";
    if (sameValueDivision && sign === "÷" && isSame(left, right)) result ??= "trivial division";
  });
  return result;
}

export function identityExerciseProblem(face: Face, sameValueDivision = true): string | null {
  const expression = face.kind === "bracket" ? `${face.inside} ÷ ${face.outside}` : equation(face)?.split("=")[0].trim();
  const identity = expression && trivial(expression, sameValueDivision);
  if (identity) return `has a trivial operation (${identity})`;
  return rewriteParts(face, false).some(({ denominator, target }) => denominator === target) ? "has an identity rewrite" : null;
}

function isLevelSixSimplifyFirst(sheet: SnapshotSheet, side: SnapshotSide, shape: string): boolean {
  if (sheet.topic.code !== "6-1" || shape !== "frac.to-mixed") return false;
  const rowId = sheet.id === "l6-t01-s07" ? side === sheet.front ? "a-practice-1" : "b-practice-2"
    : sheet.id === "l6-t01-s08" && side === sheet.back ? "b-review-1" : null;
  return rowId !== null && side.rows.some(row => row.id === rowId && row.shape.id === shape
    && isRecord(row.limits) && row.limits.reduces === "only");
}

function isLevelSixExactQuotient(sheet: SnapshotSheet, side: SnapshotSide, shape: string): boolean {
  if (sheet.topic.code !== "6-1" || shape !== "frac.to-mixed") return false;
  const rowId = sheet.id === "l6-t01-s04" && side === sheet.back ? "b-practice-2"
    : sheet.id === "l6-t01-s05" ? side === sheet.front ? "a-review-3" : "b-review-1" : null;
  return rowId !== null && side.rows.some(row => row.id === rowId && row.shape.id === shape
    && isRecord(row.limits) && row.limits.wholeAnswer === "only");
}

export function exerciseProblem(sheet: SnapshotSheet, side: SnapshotSide, shape: string, face: Face, question?: unknown): string | null {
  if (face.kind === "story" && face.tokens.some(token => /[¼½¾⅐-⅞]/.test(tokenText(token)))) return "must write story fractions with a slash";
  const identity = identityExerciseProblem(face, sheet.topic.code.startsWith("5-"));
  if (identity) return identity;
  const text = equation(face);
  const expression = text?.split("=", 1)[0].trim() ?? "";
  const quotient = isLevelSixExactQuotient(sheet, side, shape) ? /^(\d+)\s*[/⁄]\s*(\d+)$/.exec(expression) : null;
  if (quotient && Number(quotient[1]) === Number(quotient[2])) return "has an identity quotient";
  const exactQuotient = quotient !== null && Number(quotient[1]) % Number(quotient[2]) === 0;
  if (unreducedFactor(expression)) return "uses a multiplier that is not in simplest form";
  const rewrites = rewriteParts(face);
  const linked = side.template.id === MIXED_REWRITE_TEMPLATE && shape === "lcm.pair" ? pairOf(expression) : undefined;
  const rewriteDenominators = rewrites.length > 1 ? rewrites.map(part => part.denominator) : undefined;
  const operandCap = levelFiveOperandCap(sheet.topic.code, sheet.firstPage, shape);
  if (operandCap !== undefined) {
    const sourceText = face.kind === "story" ? face.tokens.map(tokenText).join(" ") : expression;
    const operands = pairOf(expression) ?? (rewrites.length ? rewrites.map(part => part.denominator)
      : [...sourceText.matchAll(/[/⁄]\s*(\d+)/g)].map(([, denominator]) => Number(denominator)));
    const largest = Math.max(...operands);
    if (largest > operandCap) return `has operand denominator ${largest}; the source sheet caps it at ${operandCap}`;
  }
  const common = (linked ?? rewriteDenominators)?.reduce(lcm, 1) ?? commonDenominator(face, question);
  const commonProblem = commonDenominatorProblem(sheet, common);
  if (commonProblem) return commonProblem;
  if (!reductionShapes.has(shape) && hasUnreducedSource(face, expression) && !isLevelSixSimplifyFirst(sheet, side, shape) && !exactQuotient) {
    return rewrites.length ? "starts a rewrite with a fraction that is not in simplest form" : "starts with a fraction that is not in simplest form";
  }
  if (text) {
    if (shape !== "frac.rewrite") {
      const skill = skillProblem(sheet.topic.code, Math.floor((sheet.firstPage - 1) / 2) % 10 + 1, side === sheet.back ? "back" : "front", expression);
      if (skill) return skill;
    }
    if (loneNumber.test(text) && sheet.topic.code.startsWith("5-") && !conversionTasks[shape]?.test(side.instruction)) {
      return "needs an instruction naming the task";
    }
    if (/\brewrite both fractions\b/i.test(side.instruction) && shape !== "frac.rewrite" &&
        (face.kind !== "equation" || face.tokens.filter(t => "blank" in t).length < 3)) {
      return "asks for two rewrites without both numerator boxes and a sum box";
    }
  }
  const cap = levelFiveDenominatorCap(sheet.topic.code, sheet.firstPage, shape);
  const denominator = exerciseDenominator(face);
  if (cap !== undefined && denominator > cap) return `has denominator ${denominator}; the source sheet caps it at ${cap}`;
  return null;
}

const PRODUCT_QUOTIENT_SHAPES = new Set(["frac.mul", "frac.div", "frac.mul-div-review"]);
const MAX_PRODUCT_QUOTIENT_DENOMINATOR = 60;

function productQuotientAnswerProblem(item: BookItem): string | null {
  if (item.shape === "story") {
    const solver = (item.question as Partial<StoryQuestion> | null | undefined)?.solver;
    if (!solver || !hasStoryMultiplicationOrDivision(solver)) return null;
  } else if (!PRODUCT_QUOTIENT_SHAPES.has(item.shape)) return null;
  const answer = valueOf(item.answer.parts[0]?.value ?? "");
  return answer && answer.bottom > MAX_PRODUCT_QUOTIENT_DENOMINATOR
    ? `has a simplified answer denominator of ${answer.bottom}, above the Level 5 multiplication and division limit of ${MAX_PRODUCT_QUOTIENT_DENOMINATOR}`
    : null;
}

interface ContentProblemOptions {
  allowsEarlierRepeat?: (item: BookItem, key: string) => boolean;
  preserveAnswerDenominators?: boolean;
}

export function contentProblems(sheet: SnapshotSheet, items: readonly BookItem[], seen: ReadonlySet<string>,
  { allowsEarlierRepeat = () => false, preserveAnswerDenominators = false }: ContentProblemOptions = {}): string[] {
  const own = new Set<string>();
  const checkAnswerDenominators = !preserveAnswerDenominators && sheet.topic.code.startsWith("5-");
  const findings = items.flatMap(item => {
    const keys = printedExerciseKeys(item.face, item.shape, item.question);
    const repeated = new Set<string>();
    for (const key of keys) {
      if (own.has(key) || (seen.has(key) && !allowsEarlierRepeat(item, key))) repeated.add(key);
      own.add(key);
    }
    const rewriteKeys = [...repeated].filter(key => /^\d+\/\d+=□\/\d+$/.test(key));
    const repeatProblems = rewriteKeys.length > 0
      ? rewriteKeys.map(key => `repeats an exercise in this book (${key})`)
      : repeated.size > 0 ? ["repeats an exercise in this book"] : [];
    const answerProblem = item.answer?.parts.some(part => solutionResultProblem(part.value, item.shape));
    const problems = [
      exerciseProblem(sheet, sheet[item.side], item.shape, item.face, item.question),
      ...repeatProblems,
      answerProblem ? "has an answer outside simplest form" : null,
      checkAnswerDenominators ? productQuotientAnswerProblem(item) : null,
    ];
    return problems.flatMap(problem => problem ? [`Sheet "${sheet.id}", ${item.side}, question ${item.number} ${problem}.`] : []);
  });
  const practice = items.flatMap(item => {
    const floor = item.shape === "story" ? undefined : levelFiveDenominatorFloor(sheet.topic.code, sheet.firstPage, item.shape);
    const common = commonDenominator(item.face, item.question);
    const target = common === undefined || floor === undefined ? floor : Math.min(floor, commonDenominatorLimit(sheet));
    return target === undefined || /review/.test(item.rowId) ? [] : [exerciseDenominator(item.face) >= target];
  });
  if (practice.filter(Boolean).length < Math.ceil(practice.length / 2)) {
    findings.push(`Sheet "${sheet.id}" is below the source difficulty of this stage: fewer than half its practice questions reach the denominator floor.`);
  }
  return [...findings, ...linkedRewriteProblems(sheet, items)];
}
