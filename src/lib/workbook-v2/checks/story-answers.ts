import { answerLine, tokenText, type BookItem, type Ink, type Region } from "../contract";
import { exactDecimal, simplestOf, valueOf, type Exact } from "../shapes/fraction-read";
import { isRecord } from "../shapes/shape";
import { composedQuantityFormat, deriveComposedStory, readComposedStory } from "../themes/composed-story";
import { readLevel9Root } from "../level-9-roots";
import { readRootStory } from "../themes/root-story";
import type { Expr } from "../themes/solver";
import { readAffineStory } from "../themes/affine-story";
import { readBoundedStory } from "../themes/bounded-story";
import { rationalExpression, readRationalStory, readRationalCardinal, wholeOperandInCompound, type RationalStory } from "../themes/rational-story";

interface EvalValue { n: bigint; d: bigint; text: string }
const GLYPHS: Readonly<Record<string, string>> = { "1/2": "½", "1/4": "¼", "3/4": "¾" };

function evaluate(node: unknown, values: ReadonlyMap<string, number>, lines: string[], fractions: string[]): EvalValue | null {
  if (!isRecord(node)) return null;
  if (typeof node.slot === "string") {
    const value = values.get(node.slot);
    return value === undefined ? null : { n: BigInt(value), d: BigInt(1), text: String(value) };
  }
  if (typeof node.number === "number" && Number.isSafeInteger(node.number)) return { n: BigInt(node.number), d: BigInt(1), text: String(node.number) };
  if (Array.isArray(node.fraction) && node.fraction.length === 2 && node.fraction.every((n) => typeof n === "number" && Number.isSafeInteger(n))) {
    const key = `${node.fraction[0]}/${node.fraction[1]}`;
    const glyph = Object.hasOwn(GLYPHS, key) ? GLYPHS[key] : null;
    if (!glyph) return null;
    fractions.push(glyph);
    return { n: BigInt(node.fraction[0]), d: BigInt(node.fraction[1]), text: glyph };
  }
  if (Object.hasOwn(node, "squareRoot")) {
    const radicand = evaluate(node.squareRoot, values, lines, fractions);
    if (!radicand || radicand.d !== BigInt(1) || radicand.n < BigInt(0)) return null;
    let lo = BigInt(0), hi = radicand.n + BigInt(1);
    while (hi - lo > BigInt(1)) {
      const middle = (lo + hi) / BigInt(2);
      if (middle * middle <= radicand.n) lo = middle;
      else hi = middle;
    }
    if (lo * lo !== radicand.n) return null;
    lines.push(`sqrt(${radicand.text}) = ${lo}`);
    return { n: lo, d: BigInt(1), text: String(lo) };
  }
  const [a, b] = [evaluate(node.left, values, lines, fractions), evaluate(node.right, values, lines, fractions)];
  if (!a || !b) return null;
  if (node.op === "remainder" || node.op === "quotient") {
    if (a.d !== BigInt(1) || b.d !== BigInt(1) || a.n < BigInt(0) || b.n <= BigInt(0)) return null;
    const quotient = a.n / b.n;
    const remainder = a.n - quotient * b.n;
    lines.push(`${a.text} ÷ ${b.text} = ${quotient} R${remainder}`);
    const value = node.op === "quotient" ? quotient : remainder;
    return { n: value, d: BigInt(1), text: String(value) };
  }
  const result: Record<string, [bigint, bigint]> = { "+": [a.n * b.d + b.n * a.d, a.d * b.d], "-": [a.n * b.d - b.n * a.d, a.d * b.d], "×": [a.n * b.n, a.d * b.d], "÷": [a.n * b.d, a.d * b.n] };
  const op = typeof node.op === "string" && Object.hasOwn(result, node.op) ? result[node.op] : null;
  if (!op || op[1] === BigInt(0) || op[0] % op[1] !== BigInt(0) || op[0] / op[1] < BigInt(0)) return null;
  const value = op[0] / op[1];
  lines.push(`${a.text} ${node.op} ${b.text} = ${value}`);
  return { n: value, d: BigInt(1), text: String(value) };
}

function slotsOf(question: unknown): { name: string; value: number }[] | null {
  if (!isRecord(question) || !Array.isArray(question.slots)) return null;
  const slots = question.slots.filter((s): s is { name: string; value: number } => isRecord(s) && typeof s.name === "string" && typeof s.value === "number" && Number.isSafeInteger(s.value) && s.value >= 0);
  return slots.length === question.slots.length ? slots : null;
}

const flowOf = (ink: readonly Ink[]) => ink.find((i): i is Extract<Ink, { kind: "flow" }> => i.kind === "flow");
const textsOf = (ink: readonly Ink[]) => ink.filter((i): i is Extract<Ink, { kind: "text" }> => i.kind === "text");

function printedAddend(text: string): EvalValue | null {
  const match = /^(?:([1-9]\d*) )?([1-9]\d*)\/([1-9]\d?)$/.exec(text);
  if (!match) return null;
  const bottom = BigInt(match[3]);
  const top = BigInt(match[2]);
  const whole = BigInt(match[1] ?? 0);
  return top < bottom && whole * bottom + top <= BigInt(9999)
    ? { n: whole * bottom + top, d: bottom, text } : null;
}

function shownFraction(top: bigint, bottom: bigint): string {
  const prefix = top < bottom ? "" : `${top / bottom} `;
  return top % bottom === BigInt(0) ? String(top / bottom) : `${prefix}${top % bottom}/${bottom}`;
}

function sumFromPrint(addends: readonly EvalValue[], lines: string[]): string {
  let total = addends[0];
  for (const next of addends.slice(1)) {
    let bottom = total.d;
    while (bottom % next.d !== BigInt(0)) bottom += total.d;
    const left = shownFraction(total.n * (bottom / total.d), bottom);
    const right = shownFraction(next.n * (bottom / next.d), bottom);
    if (total.text !== left) lines.push(`${total.text} = ${left}`);
    if (next.text !== right) lines.push(`${next.text} = ${right}`);
    const leftTop = total.n * (bottom / total.d);
    const rightTop = next.n * (bottom / next.d);
    const top = leftTop + rightTop;
    const unreduced = shownFraction(top, bottom);
    const combinedWholes = total.n / total.d + next.n / next.d;
    const combinedRemainder = top - combinedWholes * bottom;
    const wholePrefix = combinedWholes > BigInt(0) ? `${combinedWholes} ` : "";
    const beforeCarry = combinedRemainder < bottom ? unreduced : `${wholePrefix}${combinedRemainder}/${bottom}`;
    lines.push(`${left} + ${right} = ${beforeCarry}`);
    if (beforeCarry !== unreduced) lines.push(`${beforeCarry} = ${unreduced}`);
    let factor = bottom;
    let remainder = top % bottom;
    while (remainder !== BigInt(0)) [factor, remainder] = [remainder, factor % remainder];
    const reduced = shownFraction(top / factor, bottom / factor);
    if (unreduced !== reduced) lines.push(`${unreduced} = ${reduced}`);
    total = { n: top / factor, d: bottom / factor, text: reduced };
  }
  return total.text;
}

function fractionStoryProblem(item: BookItem, flow: NonNullable<ReturnType<typeof flowOf>>, expected: unknown[]): string | null {
  const numbers = flow.tokens.filter(t => /[0-9½¼¾]/.test(tokenText(t)));
  if (numbers.some(t => t.kind !== "math")) return "each fractional addend must print in a math token";
  const addends = numbers.map(t => printedAddend(tokenText(t)));
  if ((expected.length !== 2 && expected.length !== 3) || addends.length !== expected.length
    || !addends.every(part => part !== null) || addends.some((part, i) => part.text !== expected[i])) {
    return "the fractional addends printed on the page do not match the formula in order";
  }
  const lines: string[] = [];
  const value = sumFromPrint(addends, lines);
  const key = item.answer.parts[0];
  if (value !== key?.value || key.fractionQuantity !== true || key.decimalQuantity !== undefined || key.decimalEquivalent !== undefined) return "the exact sum read from the printed story disagrees with the fractional quantity key";
  return workedProblem(item, lines);
}

function rationalStoryProblem(item: BookItem, flow: NonNullable<ReturnType<typeof flowOf>>, solver: RationalStory): string | null {
  const { formula, operands, answer } = solver.rational;
  const order: unknown = isRecord(item.question) ? item.question.operandOrder : undefined;
  const printed = flow.tokens.filter(t => /[0-9½¼¾]/.test(tokenText(t)) ||
    (t.kind === "math" && readRationalCardinal(tokenText(t)) !== null));
  if (!Array.isArray(order) || order.length !== operands.length || new Set(order).size !== operands.length
    || printed.length !== operands.length) return "the rational story operands cannot be read";
  const read = Array<string>(operands.length);
  for (const [i, index] of order.entries()) {
    const token = printed[i];
    const printedText = tokenText(token);
    const text = token.kind === "math" ? readRationalCardinal(printedText) ?? printedText : wholeOperandInCompound(printedText);
    if (!Number.isInteger(index) || index < 0 || index >= operands.length || text !== operands[index]) return "the rational operands printed on the page disagree with the question";
    read[index] = text;
  }
  const expression = rationalExpression(formula, read);
  if (!expression) return "the rational story formula is malformed";
  const show = ({ top, bottom }: Exact) => top < BigInt(0) ? "-" + simplestOf({ top: -top, bottom }) : simplestOf({ top, bottom });
  const lines: string[] = [];
  const exact = valueOf(expression, false, (left, sign, right, value) => {
    lines.push(show(left) + " " + sign + " " + show(right) + " = " + show(value));
  });
  const simplest = exact && simplestOf(exact);
  const value = exact && (answer === "decimal" ? exactDecimal(exact) : simplest);
  const [part] = item.answer.parts;
  if (value === null || value !== part?.value || (part.fractionQuantity === true) !== (answer !== "decimal") ||
      (part.decimalEquivalent === true) !== (answer === "fraction-or-decimal") ||
      (part.decimalQuantity === true) !== (answer === "decimal")) return "the exact answer read from the rational story disagrees with the quantity key";
  if (simplest !== value) lines.push(simplest + " = " + value);
  return workedProblem(item, lines);
}

export function storyAnswerProblem(item: BookItem, regions: readonly Region[]): string | null {
  const question = regions.find((r) => r.role === "question");
  const flow = question && flowOf(question.ink);
  const slots = slotsOf(item.question);
  if (!question || !flow || !slots) return "the printed question cannot be read as a story";
  const [part] = item.answer.parts;
  const units = textsOf(question.ink).map((t) => t.text);
  const equationWithoutUnit = part?.quantityFormat === "affine-rule" && units.length === 0;
  if (!equationWithoutUnit && (units.length !== 1 || units[0] !== part?.unit)) return `the unit beside the answer area is ${units.map((u) => `"${u}"`).join(", ") || "missing"} and the answer is in ${JSON.stringify(part?.unit)}`;
  const solver = isRecord(item.question) ? item.question.solver : undefined;
  if (isRecord(solver) && Object.hasOwn(solver, "rational")) {
    const rational = readRationalStory(solver);
    return rational && slots.length === 0 ? rationalStoryProblem(item, flow, rational) : "the rational story formula or slots are malformed";
  }
  if (isRecord(solver) && Object.hasOwn(solver, "fractionSum")) {
    if (Object.keys(solver).length !== 1 || !Array.isArray(solver.fractionSum)) return "the fractional story formula is malformed";
    return slots.length === 0 ? fractionStoryProblem(item, flow, solver.fractionSum) : "a fixed fractional story has unexpected slots";
  }
  if (part?.fractionQuantity !== undefined) return "a whole-number story must not set fractionQuantity";
  if (part?.decimalEquivalent !== undefined) return "a whole-number story must not set decimalEquivalent";
  if (part?.decimalQuantity !== undefined) return "a whole-number story must not set decimalQuantity";
  const printed = flow.tokens.map(tokenText).join(" ").match(/\d+/g) ?? [];
  const held = slots.map((s) => String(s.value));
  if (printed.join(", ") !== held.join(", ")) return `the text prints the numbers ${printed.join(", ") || "none"} and the question has ${held.join(", ") || "none"}`;
  if (flow.tokens.some((t) => t.kind === "word" && /[½¼¾]/.test(tokenText(t)))) return "the text prints a fraction as a word instead of math";
  const lines: string[] = [];
  const formulaFractions: string[] = [];
  const numbers = new Map(slots.map((slot, i) => [slot.name, Number(printed[i])]));
  const composed = readComposedStory(solver, [...numbers.keys()]);
  if (composed) {
    const computed = deriveComposedStory(composed, Object.fromEntries(numbers));
    if (!computed || computed.value !== part.value || part.quantityFormat !== composedQuantityFormat(composed.composed.type)) {
      return "the quantities read from the printed story disagree with their exact key";
    }
    return workedProblem(item, computed.lines);
  }
  const bounded = readBoundedStory(solver, [...numbers.keys()]);
  const affine = readAffineStory(solver, [...numbers.keys()]);
  const exactRoot = readRootStory(solver, [...numbers.keys()]);
  if (exactRoot) {
    const expression = printedRootExpression(exactRoot.exactRoot, numbers);
    const actual = expression === null ? null : readLevel9Root(expression);
    if (!actual || part.quantityFormat !== "finished-root" || part.value !== actual.value) return "the exact root result read from the story disagrees with its quantity key";
    return workedProblem(item, [`Simplify ${expression}.`]);
  }
  const format = affine && !affine.affine.at ? "affine-rule" : bounded?.bounded.answer;
  if (part.quantityFormat !== format) return "the printed quantity has a different response form from its story";
  const value = affine ? affineValue(affine.affine, numbers, lines, formulaFractions) :
    bounded ? boundedValue(bounded.bounded, numbers, lines, formulaFractions) :
    evaluateWhole(solver, numbers, lines, formulaFractions);
  if (value === null || value !== part.value) return `the answer is "${answerLine(item.answer)}" by one computation and "${value ?? "none"}" by another`;
  const printedFractions = flow.tokens.flatMap((t) => tokenText(t).match(/[½¼¾]/g) ?? []).sort();
  const wantedFractions = [...formulaFractions].sort();
  if (printedFractions.join(", ") !== wantedFractions.join(", ")) return `the text prints the fractions ${printedFractions.join(", ") || "none"} and the formula has ${wantedFractions.join(", ") || "none"}`;
  return workedProblem(item, lines);
}

function printedRootExpression(expression: Expr, values: ReadonlyMap<string, number>): string | null {
  if ("squareRoot" in expression) {
    const inside = evaluateWhole(expression.squareRoot, values, [], []);
    return inside === null ? null : `sqrt(${inside})`;
  }
  if ("op" in expression) {
    const left = printedRootExpression(expression.left, values), right = printedRootExpression(expression.right, values);
    const operation = expression.op === "÷" ? "/" : expression.op;
    return left === null || right === null ? null : `(${left}${operation}${right})`;
  }
  if ("slot" in expression) {
    const value = values.get(expression.slot);
    return value === undefined ? null : String(value);
  }
  return "number" in expression ? String(expression.number) : null;
}

function evaluateWhole(node: unknown, values: ReadonlyMap<string, number>, lines: string[], fractions: string[]): string | null {
  const result = evaluate(node, values, lines, fractions);
  return result && result.d === BigInt(1) ? String(result.n) : null;
}

function affineValue(
  { input, output, rate, starting, at }: NonNullable<ReturnType<typeof readAffineStory>>["affine"],
  values: ReadonlyMap<string, number>, lines: string[], fractions: string[],
): string | null {
  const m = evaluateWhole(rate, values, lines, fractions);
  const b = evaluateWhole(starting, values, lines, fractions);
  if (!m || m === "0" || b === null) return null;
  if (at) {
    const x = evaluateWhole(at, values, lines, fractions);
    if (x === null) return null;
    const value = BigInt(m) * BigInt(x) + BigInt(b);
    lines.push(`${m} × ${x} + ${b} = ${value}`);
    return String(value);
  }
  const coefficient = m === "1" ? "" : m;
  const initial = b === "0" ? "" : `+${b}`;
  return `${output}=${coefficient}${input}${initial}`;
}

function boundedValue(
  { variable, lower, upper, answer }: NonNullable<ReturnType<typeof readBoundedStory>>["bounded"],
  values: ReadonlyMap<string, number>, lines: string[], fractions: string[],
): string | null {
  const first = evaluateWhole(lower.expression, values, lines, fractions);
  const last = evaluateWhole(upper.expression, values, lines, fractions);
  if (first === null || last === null) return null;
  const lo = BigInt(first), hi = BigInt(last);
  if (answer === "whole-number-set") {
    if (hi - lo > BigInt(22)) return null;
    const list: string[] = [];
    for (let n = lo; n <= hi; n++) if ((lower.inclusive || n > lo) && (upper.inclusive || n < hi)) list.push(String(n));
    return list.length > 20 ? null : list.length === 0 ? "none" : list.join(", ");
  }
  if (lo > hi || (lo === hi && !(lower.inclusive && upper.inclusive))) return "empty set";
  if (lo === hi) return `${variable}=${lo}`;
  return `${lo}${lower.inclusive ? "<=" : "<"}${variable}${upper.inclusive ? "<=" : "<"}${hi}`;
}

function workedProblem(item: BookItem, lines: readonly string[]): string | null {
  const last = item.steps.at(-1);
  if (last?.text !== answerLine(item.answer)) return `the answer is "${answerLine(item.answer)}" by one computation and "${last?.text ?? ""}" by the worked steps`;
  if (last.marks.length !== 0) return "the last worked step is the answer and must draw nothing";
  const worked = item.steps.slice(0, -1);
  if (worked.length !== lines.length || worked.some((s, i) => s.text !== lines[i])) return `the worked steps are ${JSON.stringify(worked.map((s) => s.text))} and another computation gives ${JSON.stringify(lines)}`;
  return worked.some((s) => s.marks.length !== 0) ? "a worked step of a word problem must draw nothing" : null;
}
