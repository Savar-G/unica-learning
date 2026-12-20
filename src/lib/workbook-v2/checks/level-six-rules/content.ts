import { writtenFraction, type BookItem } from "../../contract";
import { gcd, lcm } from "../../shapes/fraction";
import { isSame, valueOf } from "../../shapes/fraction-read";
import { expressionTokens } from "../../shapes/rational-expression";
import { isRecord } from "../../shapes/shape";
import { identityExerciseProblem } from "../content-rules";
import { wholeNumberGroups } from "../fixed-projection-answer-leaks";
import { arithmeticTree, bracketGroups, exerciseExpressions, givenVariable, storedEquation, type ArithmeticNode } from "./exercise-math";
import { groupCount, magnitude, normalizeMath, numbers, readableFace } from "./numbers";
import { storyParts } from "./variety";
import type { Report, RuleFace } from "./types";

export const LEVEL_SIX_NESTED_LCM_SHEET = "l6-t04-s01";

const fraction = /\d+\/\d+/;
const mixed = /\b\d+ \d+\/\d+/;
const decimal = /\d\.\d/;
const operationCount = (text: string) => (text.match(/[+×÷−]|\s-\s/g) ?? []).length;

const UNIT_SYMBOL = "(?:mm|cm|km|m|mL|ml|L|kg|g)";
const BARE_UNIT = new RegExp(`^${UNIT_SYMBOL}[.,;:?!]?$`);
const JOINED_UNIT = new RegExp(`\\d${UNIT_SYMBOL}(?![A-Za-z])`);

export function bareUnitSymbols(tokens: readonly { kind: string; text: string }[]): string[] {
  return tokens.flatMap((token, i) => {
    if (JOINED_UNIT.test(token.text)) return [token.text];
    const next = tokens[i + 1];
    const quantity = token.kind === "math" || /\d$/.test(token.text);
    return quantity && next?.kind === "word" && BARE_UNIT.test(next.text) ? [`${token.text} ${next.text}`] : [];
  });
}

const COUNT_MODIFIERS = new Set(["more", "full", "whole", "equal", "extra", "complete", "small", "large"]);
const nounStem = (word: string) => {
  const bare = word.toLowerCase().replace(/[^a-z]/g, "");
  return /(?:x|s|ch|sh)es$/.test(bare) ? bare.slice(0, -2) : /[^s]s$/.test(bare) ? bare.slice(0, -1) : bare;
};

export function countedNoun(ask: string): string | undefined {
  const after = /\bHow many\s+(.*)$/i.exec(ask)?.[1];
  return after?.split(/\s+/).find(word => !/^[\d.\/]+$/.test(word) && !BARE_UNIT.test(word) && !COUNT_MODIFIERS.has(word.toLowerCase()))?.replace(/[^A-Za-z]+$/, "");
}

export const sameNoun = (a: string, b: string) => nounStem(a) === nounStem(b);

function itemRung(face: RuleFace, item: BookItem): string {
  const [warmup, current] = (face.ladder ?? "").split(/\bContinue\b|\bThen practise\b/i);
  return current && /(?:^|-)review(?:-|$)/.test(item.rowId) ? warmup : current ?? warmup;
}

const ALIGNED_SUBTRACTION = /\bsubtracting aligned decimals\b/i;
const EXACT_QUOTIENTS = /\bexact quotients\b/i;
const UNGROUPED_PRACTICE = /\b(?:grouped and ungrouped forms|grouped forms and ungrouped fraction chains|groups and ungrouped chains)\b/i;

export function approvedAlignedSubtraction(face: RuleFace, item: BookItem): boolean {
  return face.model.topicCode === "6-19" && ALIGNED_SUBTRACTION.test(itemRung(face, item)) &&
    /^\d+\.\d+ +- +\d+\.\d+(?=\s*=|\s*$)/.test(normalizeMath(readableFace(item.face)));
}

export function approvedUngroupedPractice(face: RuleFace, item: BookItem): boolean {
  const prompt = readableFace(item.face);
  return UNGROUPED_PRACTICE.test(itemRung(face, item)) && groupCount(prompt).count === 0 && operationCount(prompt) >= 2;
}

function exactImproperQuotient(text: string): boolean {
  const inputs = numbers(text);
  const fraction = writtenFraction(inputs[0] ?? "")?.fraction;
  return inputs.length === 1 && Boolean(fraction && fraction.top > fraction.bottom && fraction.top % fraction.bottom === 0);
}

export function checkLadderFace(face: RuleFace, report: Report) {
  const { items, ladder, solution } = face;
  if (/^Practise converting improper fractions with exact quotients/i.test(ladder ?? "") && (!solution || !exactImproperQuotient(solution.split("=")[0]))) {
    report("R2", "solution-exact-quotient", "Show an improper fraction with an exact whole-number quotient.");
  }
  if (UNGROUPED_PRACTICE.test((ladder ?? "").split(/\bContinue\b|\bThen practise\b/i).at(-1) ?? "")) {
    const count = items.filter(item => item.face.kind !== "story" && groupCount(readableFace(item.face)).count === 0 &&
      operationCount(readableFace(item.face)) >= 2).length;
    if (count < 2) report("R2", "missing-ungrouped-practice", `Found ${count} ungrouped chains. This side needs at least two.`);
  }
}

export function checkLadder(face: RuleFace, item: BookItem, report: Report) {
  const rung = itemRung(face, item);
  const prompt = normalizeMath(readableFace(item.face)).split("=")[0];
  const operands = numbers(prompt);
  const fractions = operands.map(operand => writtenFraction(operand)?.fraction ?? undefined);
  const denominators = fractions.flatMap(fraction => fraction ? [fraction.bottom] : []);
  const distinct = new Set(denominators).size;
  const calculation = exerciseExpressions(item)[0];
  const miss = (why: string) => report("R2", "ladder-step-mismatch", `${why}. ${rung}`, item.number);
  const exactQuotientPractice = EXACT_QUOTIENTS.test(rung);
  const exactQuotient = item.shape === "frac.to-mixed" && exactImproperQuotient(prompt);
  const exactQuotientReview = face.model.topicCode === "6-1" && [8, 9, 10].includes(face.model.page) && exactQuotient;
  if (exactQuotientPractice && !exactQuotient) miss("Use an improper fraction with an exact whole-number quotient");
  if (ALIGNED_SUBTRACTION.test(rung) && !approvedAlignedSubtraction(face, item)) miss("Subtract aligned decimals");
  if (/\bdenominators that already match a decimal place\b/i.test(rung) &&
      item.shape === "decimal.from-fraction" && ![10, 100, 1000].includes(denominators[0])) {
    miss("Start from a denominator that already matches a decimal place");
  }
  if (/\bconverting terminating fractions through thousandths\b/i.test(rung) &&
      /(?:^|-)review(?:-|$)/.test(item.rowId) &&
      (item.shape !== "decimal.from-fraction" || !/^\d+\.\d{3}$/.test(item.answer.parts[0]?.value ?? ""))) {
    miss("Convert a fraction to an exact decimal through the thousandths place");
  }
  if (/\binner difference\b/i.test(rung)) {
    const inner = bracketGroups(prompt).find(group => group.includes("(") && groupCount(group).count > 0);
    if (!inner || !inner.replace(/\([^()]*\)/g, "#").includes("-")) miss("Use subtraction within the outer group");
  }
  const intentionalFraction = face.model.topicCode === "6-1" && /\bsimplif\w*\b/i.test(rung) || face.model.topicCode === "6-20" &&
    (item.shape === "decimal.from-fraction" || item.shape === "decimal.to-fraction") || exactQuotientPractice || exactQuotientReview;
  if (!intentionalFraction) {
    const reducible = operands.find((_, index) => {
      const fraction = fractions[index];
      return fraction && gcd(fraction.top, fraction.bottom) > 1;
    });
    if (reducible) report("R3", "unsimplified-operand", `${reducible} has a common factor`, item.number);
  }
  if (/\bcomplete packs\b/i.test(rung) && calculation && !/[+×-]/.test(calculation) && calculation.includes("÷")) {
    miss("Give a count of complete packs and express the leftover as a fraction of a pack");
  }
  if (/\bregrouping a whole\b/i.test(rung) && prompt.includes("+") &&
      fractions.reduce((sum, value) => sum + (value ? (value.top % value.bottom) / value.bottom : 0), 0) < 1 - 1e-8) {
    miss("The fraction parts do not make a whole to regroup");
  }
  if (/\bmore than one cancellable pair\b/i.test(rung) && fractions.length >= 3 && fractions.every(value => value != null)) {
    const tops = fractions.map(({ top }) => top);
    const bottoms = fractions.map(({ bottom }) => bottom);
    let pairs = 0;
    for (const [i, top] of tops.entries()) {
      let numerator = top;
      for (const [j, denominator] of bottoms.entries()) {
        const common = i === j ? 1 : gcd(numerator, denominator);
        if (common <= 1) continue;
        pairs++;
        numerator /= common;
        bottoms[j] /= common;
      }
    }
    if (pairs < 2) miss("Fewer than two cross-cancellable pairs");
  }
  if (/\bmultiplying after dividing by a mixed number\b/i.test(rung) && !/÷\s*\d+ +\d+\/\d+\s*×/.test(prompt)) {
    miss("Divide by a mixed number before multiplying");
  }
  if (/\b(?:common denominator found from the full trio|less familiar denominators|renaming fractions when one denominator fits)\b/i.test(rung) &&
      denominators.length >= 2 && distinct < 2) miss("The denominators already match, so no renaming is needed");
  if (/\bcommon denominator found from the full trio\b/i.test(rung) && item.shape === "frac.expression" &&
      (denominators.length !== 3 || denominators.reduce(lcm, 1) === Math.max(...denominators))) {
    miss("Find the LCD from the full trio");
  }
  if (/\bsimplifying the sum after adding\b/i.test(rung) && fractions.length >= 2 && denominators.length === operands.length) {
    const denominator = denominators.reduce(lcm, 1);
    const numerator = fractions.reduce((sum, value) => sum + value!.top * (denominator / value!.bottom), 0);
    if (gcd(numerator, denominator) === 1) miss("The sum is already in simplest form");
  }
  if (/\b(?:no whole to carry|without regrouping)\b/i.test(rung) &&
      fractions.reduce((sum, value) => sum + (value ? (value.top % value.bottom) / value.bottom : 0), 0) >= 1 - 1e-8) {
    miss("The fraction parts make a whole to carry");
  }
  if (/\b(?:no whole has to be borrowed|borrowing (?:a whole|after the first subtraction)|both subtractions need a common denominator)\b/i.test(rung) && calculation) {
    const subtracts: { borrow: boolean; rename: boolean }[] = [];
    valueOf(calculation, true, (left, op, right) => {
      if (op !== "-") return;
      subtracts.push({ borrow: (left.top % left.bottom) * right.bottom < (right.top % right.bottom) * left.bottom,
        rename: left.bottom !== right.bottom });
    });
    if (/\bno whole has to be borrowed\b/i.test(rung) && subtracts.some(step => step.borrow)) miss("A subtraction needs borrowing");
    if (/\bborrowing a whole\b/i.test(rung) && !subtracts.some(step => step.borrow)) miss("Neither subtraction needs borrowing");
    if (/\bborrowing after the first subtraction\b/i.test(rung) && (subtracts[0]?.borrow || !subtracts[1]?.borrow)) miss("Borrow on the second subtraction");
    if (/\bboth subtractions need a common denominator\b/i.test(rung) && (subtracts.length !== 2 || !subtracts.every(step => step.rename))) {
      miss("Both subtractions must need renaming");
    }
  }
  if (/\bdividing by a grouped difference of unlike fractions\b/i.test(rung) &&
      !/÷\s*\(\s*(?:\d+ )?\d+\/(\d+)\s*-\s*(?:\d+ )?\d+\/(?!\1\b)\d+\s*\)/.test(prompt)) {
    miss("The divisor must be a grouped difference with two unlike denominators");
  }
}

export function topicFits(topic: string, item: BookItem): boolean {
  const prompt = normalizeMath(readableFace(item.face));
  if (item.face.kind === "story") return true;
  const groups = groupCount(prompt);
  const operations = operationCount(prompt);
  switch (topic) {
    case "6-1": return item.face.kind === "column" && prompt.includes("×") || fraction.test(prompt);
    case "6-2": return fraction.test(prompt) && operations >= 1;
    case "6-3": return fraction.test(prompt) && /[×÷]/.test(prompt);
    case "6-4": return /^LCM/i.test(prompt) || fraction.test(prompt);
    case "6-5": return mixed.test(prompt) && operations >= 2;
    case "6-6": return fraction.test(prompt) && /[+-]/.test(prompt) && operations >= 2;
    case "6-7": return groups.count >= 1 && /[×÷]/.test(prompt);
    case "6-8": return /[×÷]/.test(prompt) && /[+-]/.test(prompt);
    case "6-9": return operations >= 2;
    case "6-10": return fraction.test(prompt) && operations >= 2;
    case "6-11": return groups.count >= 2;
    case "6-12": return groups.count >= 1;
    case "6-13": return groups.depth >= 2;
    case "6-14": return decimal.test(prompt) || item.answer.parts.some(part => part.kind === "place-name");
    case "6-15": return operations > 1;
    case "6-16": return fraction.test(prompt) && groups.count >= 1;
    case "6-17": return fraction.test(prompt);
    case "6-18": return /\b[xn]\b|□/.test(prompt);
    case "6-19": return /[+×]/.test(prompt) && !/[-÷]/.test(prompt);
    case "6-20": return fraction.test(prompt) || decimal.test(prompt);
    default: return true;
  }
}

export function groupedDivisionForm(expression: string): string | undefined {
  const tree = arithmeticTree(expression.split("=")[0]);
  if (tree?.op !== "÷") return;
  if (tree.right.grouped && tree.right.op === "-") return "division by a grouped difference";
  if (tree.left.grouped && tree.left.op === "+") return "division of a grouped sum";
}

export function newSkill(item: BookItem, previous?: string): string {
  const prompt = normalizeMath(readableFace(item.face));
  const groups = groupCount(prompt);
  if (item.face.kind === "story") return "story";
  if (previous === "6-13" && groups.depth >= 2) return "nested groups";
  if (previous === "6-19") return prompt.includes("×") ? "decimal multiplication" : prompt.includes("-") ? "decimal subtraction" : "decimal addition";
  return `${item.shape}, ${groups.depth > 1 ? "nested" : groups.count > 1 ? "two groups" : groups.count ? "one group" : "ungrouped"}`;
}

function cancellationInSum(source: string) {
  const expression = source.replace(/\(\s*/g, "(").replace(/\s*\)/g, ")");
  const tokens = expressionTokens(expression);
  if (!tokens) return undefined;
  const prior = new Map<string, { text: string; sign: string; whole: boolean }>();
  let depthOfTerm = 0;
  let additiveOperators = 0;
  for (const token of tokens) {
    if (token === "(") depthOfTerm++;
    else if (token === ")") depthOfTerm--;
    else if (depthOfTerm === 0 && (token === "+" || token === "-")) additiveOperators++;
  }
  const hasSubtractionChain = additiveOperators >= 2;
  const fractionalSums = new Set(["0/1"]);
  let fractionalRun = "0";
  let depth = 0;
  let from = 0;
  let sign = "+";
  for (let i = 0; i <= tokens.length; i++) {
    const token = tokens[i];
    if (token === "(") depth++;
    if (token === ")") depth--;
    if (i < tokens.length && (depth !== 0 || token !== "+" && token !== "-")) continue;
    if (i > from) {
      const term = tokens.slice(from, i).join(" ");
      const exact = valueOf(term, true);
      if (!exact) return undefined;
      const whole = exact.top / exact.bottom;
      const rest = exact.top % exact.bottom;
      const keys = [...(whole ? [`whole:${whole}`] : []), ...(rest ? [`fraction:${rest}/${exact.bottom}`] : [])];
      for (const key of keys) {
        const previous = prior.get(key);
        const whole = exact.bottom === BigInt(1);
        if (previous && previous.sign !== sign && (key.startsWith("fraction:") || whole || previous.whole || hasSubtractionChain)) {
          return `${previous.text} and ${sign}${term}`;
        }
        prior.set(key, { text: sign + term, sign, whole });
      }
      if (rest) {
        const value = valueOf(`${fractionalRun} ${sign} ${rest}/${exact.bottom}`);
        if (!value) return undefined;
        fractionalRun = `${value.top}/${value.bottom}`;
        if (fractionalSums.has(fractionalRun)) return `The fractional terms cancel in ${source}`;
        fractionalSums.add(fractionalRun);
      }
    }
    from = i + 1;
    sign = token;
  }
  return undefined;
}

function arithmeticProblems(expression: string, story: boolean, wholeShares = false): Set<string> {
  const problems = new Set<string>();
  const tree = arithmeticTree(expression);
  if (!tree) return problems;
  const one = BigInt(1);
  const zero = BigInt(0);
  function productFactors(node: ArithmeticNode): ArithmeticNode[] {
    return node.op === "×" ? [...productFactors(node.left), ...productFactors(node.right)] : [node];
  }
  function initialDividend(node: ArithmeticNode): ArithmeticNode {
    return node.op === "÷" && !node.grouped ? initialDividend(node.left) : node;
  }
  function subtrahends(node: ArithmeticNode): ArithmeticNode[] {
    return node.op === "-" && !node.grouped ? [...subtrahends(node.left), node.right] : [];
  }
  function visit(node: ArithmeticNode, root: boolean) {
    if (node.op === "number") return;
    const { left, right } = node;
    if (node.op === "÷" && (
      productFactors(right).some(factor => isSame(left.value, factor.value)) ||
      left.op === "÷" && isSame(initialDividend(left).value, right.value)
    )) problems.add("division-cancellation");
    if (node.op === "×" && node.value.top === node.value.bottom && left.value.bottom !== one && right.value.bottom !== one) {
      problems.add(left.grouped && right.grouped ? "reciprocal-groups" : "reciprocal-product");
    }
    if (!story && (node.op === "+" || node.op === "-")) {
      const fractions = new Map<string, boolean>();
      function additiveTerms(term: ArithmeticNode, negative: boolean) {
        if (term.op === "+" || term.op === "-") {
          additiveTerms(term.left, negative);
          if (term.op !== "-" || !term.right.grouped) additiveTerms(term.right, term.op === "-" ? !negative : negative);
        } else if (term.op === "number") {
          const { top, bottom } = term.value;
          if (bottom === one) return;
          const part = top % bottom;
          const key = `${part}/${bottom}`;
          const prior = fractions.get(key);
          if (prior !== undefined && prior !== negative) problems.add("nested-additive-cancellation");
          fractions.set(key, negative);
        }
      }
      additiveTerms(node, false);
    }
    const negatives = subtrahends({ ...node, grouped: false }).filter(term => term.value.bottom !== one);
    if (negatives.length > 1) {
      const total = valueOf(negatives.map(({ value }) => `${value.top}/${value.bottom}`).join(" + "));
      if (total?.bottom === one && total.top > zero) problems.add("subtrahends-make-whole");
    }
    const wholeShare = wholeShares && node.op === "×" && left.value.bottom === one &&
      right.value.top > zero && right.value.top < right.value.bottom;
    if (story && !root && !wholeShare && node.value.bottom === one && (left.value.bottom !== one || right.value.bottom !== one)) {
      problems.add("whole-story-substep");
    }
    visit(left, false);
    visit(right, false);
  }
  visit(tree, true);
  return problems;
}

export function checkSolutionTrivial(solution: string, report: Report) {
  if (!solution.includes("=")) return;
  const given = givenVariable(solution);
  const expression = given ? given.expression.split("=")[0].replace(/\bx\b/g, given.value) : normalizeMath(solution).split("=")[0].trim();
  const cancellation = [expression, ...bracketGroups(expression)].map(cancellationInSum).find(Boolean);
  const problems = arithmeticProblems(expression, false);
  if (cancellation || problems.size) report("R4", "solution-cancellation", cancellation ?? `${expression}: ${[...problems].join(", ")}`);
}

export function checkTrivial(item: BookItem, report: Report, instruction = "", topic?: string) {
  const prompt = normalizeMath(readableFace(item.face));
  const identity = identityExerciseProblem(item.face, false);
  if (identity) report("R4", "identity-operation", identity, item.number);
  if (item.shape === "frac.to-mixed" && isRecord(item.question) &&
      typeof item.question.top === "number" && item.question.top === item.question.bottom) {
    report("R4", "identity-quotient", prompt, item.number);
  }
  const answers = item.answer.parts.map(part => valueOf(normalizeMath(part.value)));
  if (answers.some(answer => answer?.top === BigInt(0))) report("R4", "zero-answer", prompt, item.number);
  if (/\bas a decimal\b/i.test(instruction) && answers.length === 1 && answers[0]?.bottom === BigInt(1)) {
    report("R4", "whole-decimal-answer", prompt, item.number);
  }
  const ownDecimal = /^\s*1\.(\d+)\s*-\s*(\d+\/\d+|0\.\d+)/.exec(prompt);
  if (ownDecimal && magnitude(`0.${ownDecimal[1]}`) === magnitude(ownDecimal[2]) && answers.some(answer => answer?.top === BigInt(1) && answer.bottom === BigInt(1))) {
    report("R4", "decimal-part-of-one", prompt, item.number);
  }
  const equation = storedEquation(item) ?? prompt;
  const seenGroups = item.face.kind === "story" ? [prompt] : exerciseExpressions(item);
  for (const expression of seenGroups) for (const group of wholeNumberGroups(expression)) {
    report("R4", "whole-group", `(${group.group}) = ${group.value}`, item.number);
  }
  for (const expression of exerciseExpressions(item)) {
    for (const code of arithmeticProblems(expression, item.face.kind === "story", topic === "6-17")) {
      report("R4", code, expression, item.number);
    }
    const cancellation = [expression, ...bracketGroups(expression)].map(cancellationInSum).find(Boolean);
    if (cancellation) report("R4", "additive-cancellation", cancellation, item.number);
    let selfDivision = /\bx\s*÷\s*x\b/.test(equation);
    valueOf(expression, true, (left, op, right) => {
      if (op === "÷" && isSame(left, right)) selfDivision = true;
    });
    if (selfDivision) report("R4", "self-division", expression, item.number);
  }
  const right = equation.split("=").at(1)?.split(",")[0].trim() ?? "";
  const rhs = valueOf(right);
  const solvesForX = item.shape === "eq.fraction-inverse" && !givenVariable(equation);
  const left = equation.split("=")[0];
  if (solvesForX && rhs && answers[0] && isSame(rhs, answers[0]) && /[+×÷-]/.test(left)) {
    report("R4", "equation-cancels-to-right-side", `x equals the printed right side ${right}`, item.number);
  }
  if (rhs?.bottom === BigInt(1) && (solvesForX || /[+×÷/-]/.test(right))) report("R4", "whole-right-side", right, item.number);
  if (/\bLCM\s*\(/i.test(prompt) && item.sheetId !== LEVEL_SIX_NESTED_LCM_SHEET) {
    const operands = numbers(prompt).map(Number);
    const whole = operands.reduce(lcm, 1);
    for (const [index, number] of operands.entries()) {
      if (number > 0 && operands.filter((_, i) => i !== index).reduce(lcm, 1) === whole) {
        report("R4", "redundant-lcm-input", `Removing ${number} leaves the same LCM in ${prompt}`, item.number);
      }
    }
  }
  if (numbers(prompt).some(number => /\.\d*0$/.test(number))) report("R4", "trailing-decimal-zero", prompt, item.number);
}

export const PROPOSED_MEASURE_RANGES = [
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /\b(?:bulk delivery|bulk tank)\b/i, minimum: 5, maximum: 200, label: "bulk liquid (L)" },
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /\bpaint\b/i, minimum: 0.25, maximum: 20, label: "paint (L)" },
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /\bwater\b/i, minimum: 0.75, maximum: 50, label: "water (L)" },
  { unit: /^(?:L|lit(?:re|er)s?)$/i, context: /./, minimum: 0.125, maximum: 50, label: "other liquid (L)" },
  { unit: /^(?:m|met(?:re|er)s?)$/i, context: /\b(?:ribbon|string|rope|fabric)\b/i, minimum: 0.1, maximum: 50, label: "ribbon/string/rope/fabric (m)" },
  { unit: /^(?:kg|kilograms?)$/i, context: /./, minimum: 0.1, maximum: 50, label: "packaged mass (kg)" },
] as const;
const quantityWithUnit = /((?:\d+ )?\d+\/\d+|\d+(?:\.\d+)?)\s+((?:(?:milli)?lit(?:re|er)|(?:milli|centi|kilo)?met(?:re|er)|(?:kilo)?gram)s?|mL|L|mm|cm|km|m|kg|g)\b/gi;
const MEASUREMENT_DENOMINATORS = new Set([2, 3, 4, 5, 6, 8, 10, 12, 20, 100]);
export const PHYSICAL_UNIT = /^(?:(?:(?:milli)?lit(?:re|er)|(?:milli|centi|kilo)?met(?:re|er)|(?:kilo)?gram)s?|mL|L|mm|cm|km|m|kg|g)$/i;
const CALCULATED_MEASURES = new Set([1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 24, 30, 40]);
function checkCalculatedMeasures(item: BookItem, text: string, report: Report) {
  const known = new Set([...text.matchAll(quantityWithUnit)].flatMap(([, amount]) => {
    const value = valueOf(amount);
    return value ? [`${value.top}/${value.bottom}`] : [];
  }));
  const decimalMeasures = [...text.matchAll(quantityWithUnit)].some(([, amount]) => amount.includes("."));
  const isRealistic = (bottom: bigint) => CALCULATED_MEASURES.has(Number(bottom)) ||
    decimalMeasures && BigInt(1000) % bottom === BigInt(0);
  const results = new Set<string>();
  function visit(node: ArithmeticNode, root: boolean): boolean {
    const { top, bottom } = node.value;
    if (node.op === "number") return known.has(`${top}/${bottom}`);
    const left = visit(node.left, false), right = visit(node.right, false);
    const measured = root ? PHYSICAL_UNIT.test(item.answer.parts[0]?.unit ?? "") :
      node.op === "÷" ? left && !right : node.op === "×" ? left !== right : left || right;
    if (measured && !isRealistic(bottom)) results.add(`${top}/${bottom}`);
    return measured;
  }
  for (const expression of exerciseExpressions(item)) {
    const tree = arithmeticTree(expression);
    if (tree) visit(tree, true);
  }
  if (results.size > 0) report("R5", "calculated-measurement-denominator",
    `Use realistic fractional measures for ${[...results].join(", ")}`, item.number);
}

const INFERRED_NOUNS = new Set(["amount", "answer", "difference", "fraction", "length", "middle", "number", "part",
  "remainder", "rest", "same", "sum", "total", "volume", "whole"]);
const DEFINITE_HEAD = /\b(?:the|this|that) (?:\d+(?:\.\d+)? (?:km|cm|m|mL|L|kg|g) )?(?:(?:first|second|third|last|next|starting|remaining|original|joined|extra|longer|shorter) )?([a-z]+)(?=\s+(?:is|are|was|were|does|did|has|have|holds?|contains?|of|now|left|remaining)\b|[.?!,]|$)/gi;
const fractionStoryTopics = new Set(["6-2","6-3","6-4","6-5","6-6","6-7","6-8","6-9","6-10","6-11","6-12","6-13","6-14","6-15","6-16","6-17","6-18","6-20"]);

export function checkStory(item: BookItem, topic: string, report: Report) {
  if (item.face.kind !== "story") return;
  const { text, setup, ask } = storyParts(item);
  const answer = magnitude(item.answer.parts[0]?.value ?? "");
  const label = item.answer.parts[0]?.unit;
  const counted = countedNoun(ask);
  if (label && counted && !sameNoun(counted, label)) {
    report("R5", "story-label-noun", `The question counts ${counted} and the answer is labelled ${label}`, item.number);
  }
  if (/\bHow many (?:[a-z]+ )?(?:portions|boxes|packs)\b/i.test(ask) && !Number.isInteger(answer) &&
      !/\b(?:including|part|fraction|mixed number|in all)\b/i.test(ask)) {
    report("R5", "ambiguous-fraction-of-container", "The question counts containers but the answer includes a partial container", item.number);
  }
  if (/(?:^|[.!] )(?:(?:keep|set aside|pour|put|save)\b)/i.test(setup) && /\b(?:has|starts with|receives)\b/i.test(setup)) {
    report("R5", "unassigned-story-action", "Name who carries out the next action", item.number);
  }
  if (/\b(?:checks|records) the amount\b/i.test(setup) && /\b(?:checks|records) the amount[.!]/i.test(setup)) {
    report("R5", "unused-story-action", "Remove the action that adds no quantity or relationship to the problem", item.number);
  }
  if (/\b(?:needs?|uses?) (?:\d+ +)?(?:\d+\/\d+|\d+\.\d+) (?:m|cm|met(?:re|er)s?) more\b(?! than)/i.test(setup)) {
    report("R5", "ambiguous-extra-measurement", "Say whether the measurement is an amount in its own right or a difference", item.number);
  }
  if (/\bwater\b/i.test(setup) && /\bmixture\b/i.test(ask) && !/\b(?:juice|paint|syrup|tea|stock|sand|soap|salt|powder)\b/i.test(setup)) {
    report("R5", "water-only-mixture", "The story combines water with water", item.number);
  }
  if (/\banother stall\b/i.test(setup) && /\bthe stall\b/i.test(ask)) {
    report("R5", "ambiguous-story-actor", "Identify which stall the question refers to", item.number);
  }
  if (/\bfrom (?:a|the) (?:large |small )?(?:pitcher|jug|tank)\b/i.test(setup) && /\b(?:all|each) (?:pitchers|jugs|tanks) hold\b/i.test(ask)) {
    report("R5", "unknown-container-capacity", "A poured amount does not give the capacity of its original container", item.number);
  }
  if (/\bmeasures? (?:\d+ +)?\d+\/\d+ (?:m|cm|met(?:re|er)s?) on the (?:shorter|longer) piece\b/i.test(setup)) {
    report("R5", "unclear-measured-length", "State the length of the piece directly", item.number);
  }
  if (/\badds [^.!?]+ juice\b/i.test(setup) && /\bhow much juice does \w+ use\b/i.test(ask)) {
    report("R5", "ambiguous-juice-total", "Say which juices the answer should include", item.number);
  }
  for (const [quantity, whole, top, bottom] of text.matchAll(/(?<!\d)(?:(\d+) )?(\d+)\/(\d+)(?!\d)/g)) {
    if (!whole && Number(top) >= Number(bottom)) report("R5", "improper-story-fraction", quantity, item.number);
  }
  for (const [, verb, amount] of text.matchAll(/\bThere (is|are) ((?:\d+ )?\d+\/\d+|\d+(?:\.\d+)?)/gi)) {
    if ((magnitude(amount) <= 1) === (verb.toLowerCase() === "are")) report("R5", "there-agreement", `There ${verb} ${amount}`, item.number);
  }
  for (const [phrase, amount, unit] of text.matchAll(quantityWithUnit)) {
    const denominator = writtenFraction(amount)?.fraction?.bottom;
    if (denominator && !MEASUREMENT_DENOMINATORS.has(denominator)) {
      report("R5", "measurement-denominator", `${phrase} uses /${denominator}, outside the measurement denominator list`, item.number);
    }
    const range = PROPOSED_MEASURE_RANGES.find(row => row.unit.test(unit) && row.context.test(text));
    if (range && (magnitude(amount) < range.minimum || magnitude(amount) > range.maximum)) {
      report("R5", "proposed-realism-range", `${phrase}; proposed ${range.label} range ${range.minimum}–${range.maximum}`, item.number);
    }
  }
  checkCalculatedMeasures(item, text, report);
  if (fractionStoryTopics.has(topic) && !fraction.test(text) || /^(?:Add|Combine) .*?\b(?:then (?:keep|take)|convert the decimal)\b/i.test(text) && !fraction.test(text.split(/then (?:keep|take)|convert the decimal/i)[0])) report("R5", "fraction-story-without-fraction", text, item.number);
  if (/\b(?:(?:write|give|show|what) (?:an? |the )?expression)\b/i.test(ask) &&
    item.answer.parts.every(part => part.kind !== "simplified-expression")) report("R5", "expression-in-number-box", ask, item.number);
  const references = new Map([...ask.matchAll(DEFINITE_HEAD)].flatMap(([reference, noun]) =>
    INFERRED_NOUNS.has(noun.toLowerCase()) ? [] : [[nounStem(noun), reference] as const]));
  for (const [reference, noun] of ask.matchAll(/\b(?:this|that|the|next|remaining) (?:next )?(job|order|delivery|batch|bottle|box|roll|ribbon|tank|jug|jar|bag|tray)\b/gi)) {
    references.set(nounStem(noun), reference);
  }
  const introduced = new Set((setup.match(/[a-z]+/gi) ?? []).map(nounStem));
  for (const [noun, reference] of references) {
    if (!introduced.has(noun)) report("R5", "unintroduced-reference", reference, item.number);
  }
  const subjectless = /(?:^|[.!] )For (?:another|a second|the next) job, use\b/i.test(text);
  if (subjectless) report("R5", "unintroduced-reference", "Second job switches to an unassigned imperative", item.number);
  if (/^After combining amounts\b/i.test(text)) {
    report("R5", "unintroduced-reference", "Opening refers to a combination it has not described", item.number);
  }
  if (/\bnext job\b/i.test(ask) && !/\bnext job\b/i.test(setup)) {
    report("R5", "unintroduced-reference", "Question switches to a next job the setup does not name", item.number);
  }
  if (/\b(?:is used|do they use)\b/i.test(ask) && /\b(?:sets? aside|keeps?)\b/i.test(setup) && !/\buse[sd]?\b/i.test(setup)) {
    report("R5", "unintroduced-reference", "Question asks about use after the story only sets a quantity aside", item.number);
  }
  if (/\bset aside\b/i.test(ask) && /\bkeeps?\b/i.test(setup) && !/\bset aside\b/i.test(setup)) {
    report("R5", "unintroduced-reference", "Question changes ‘keep’ to ‘set aside’", item.number);
  }
  if (/\b(?:is left|remains)\b/i.test(ask) && isRecord(item.question) && isRecord(item.question.solver) && item.question.solver.op === "×") {
    report("R5", "unintroduced-reference", "Question asks for the remainder but the stored operation gives a share", item.number);
  }
  if (/\b(?:deliveries of \w+ contain|parts of an order of|order of water|a supply has|boxes' worth|after combining amounts)\b/i.test(text)) {
    report("R5", "unclear-story-phrase", text, item.number);
  }
  if (/\s+,/.test(readableFace(item.face))) report("R5", "space-before-comma", text, item.number);
}
