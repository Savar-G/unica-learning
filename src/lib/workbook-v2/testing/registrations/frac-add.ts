import fc from "fast-check";
import { evaluate, expressionIn, fractionAnswer, line as printedLine, isLowest, lowest, said, simplest } from "../fraction-facts";
import { choiceLimit, hasFeatures, oftenWide, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const line = (expression: string) => printedLine(expression.replaceAll("/", "⁄"));
const range = (min: number, max: number) => ({ min, max });
const WIDE = {
  bottom: range(2, 20), whole: range(1, 12), common: range(2, 380),
  left: "any", right: "any", relation: "any", regroup: "any", reduction: "any", pairs: "any",
};
const inList = (rule: LimitRule): LimitRule => ({
  ...rule,
  allows: (feature, limit) => Array.isArray(feature) && feature.every(value => rule.allows(value, limit)),
});
const inChoices = (words: readonly string[]): LimitRule => inList(choiceLimit(words, "any"));
const choice = (words: readonly string[]) => oftenWide(choiceLimit(words, "any"), "any");
const operand = (): LimitRule => {
  const rule = choice(["whole", "fraction", "mixed", "fraction-or-mixed"]);
  return { ...rule, allows: (value, limit) => rule.allows(value, limit) ||
    (limit === "fraction-or-mixed" && (value === "fraction" || value === "mixed")) };
};
const withinRange = (name: "bottom" | "whole" | "common") =>
  oftenWide(rangeLimit(WIDE[name].min, WIDE[name].max), WIDE[name]);

const rules = {
  bottom: inList(withinRange("bottom")), whole: inList(withinRange("whole")), common: withinRange("common"),
  left: operand(), right: operand(),
  relation: {
    ...oftenWide(inChoices(["equal", "double", "multiple", "shared", "coprime", "unlike"]), "any"),
    allows: (actual: unknown, limit: unknown) => limit === "any" || (Array.isArray(actual) && actual.includes(limit)),
  },
  regroup: {
    ...choice(["below", "exact", "above", "at-least-one"]),
    allows: (value: unknown, limit: unknown) => limit === "any" || limit === value ||
      (limit === "at-least-one" && (value === "exact" || value === "above")),
  },
  pairs: {
    values: fc.constantFrom<string>('"any"', '[[2,3]]', '[[4,6],[5,10]]')
      .map((value): unknown => JSON.parse(value), value => JSON.stringify(value)),
    allows: (value: unknown, limit: unknown) => limit === "any" || (Array.isArray(limit) &&
      limit.some(pair => Array.isArray(value) && pair[0] === value[0] && pair[1] === value[1])),
    widen: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) ? a : "any",
    bad: [undefined, null, [], [2, 3], [[3, 2]], [[2, 3], [2, 3]], [[2, 21]], [[3, 4], [2, 3]]],
  },
  reduction: choice(["required", "none"]),
};

function literal(text: string) {
  const m = /^(?:([1-9]\d*) )?([1-9]\d*)\/([1-9]\d*)$/.exec(text);
  if (m) {
    const [whole, top, bottom] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])];
    return whole <= 12 && top < bottom && bottom <= 20 && isLowest(top, bottom) ? { whole, top, bottom } : null;
  }
  return /^[1-9]\d*$/.test(text) && Number(text) <= 12 ? { whole: Number(text), top: 0, bottom: 1 } : null;
}
type NumberPart = NonNullable<ReturnType<typeof literal>>;
const kindOf = ({ whole, top }: NumberPart) => whole === 0 ? "fraction" : top === 0 ? "whole" : "mixed";
const textOf = ({ whole, top, bottom }: NumberPart) => !top ? String(whole) : `${whole ? `${whole} ` : ""}${top}/${bottom}`;
const promptWidth = ({ whole, top, bottom }: NumberPart) =>
  (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);

/** Derive the common denominator by looking for the first shared multiple. */
function features(a: NumberPart, b: NumberPart) {
  const d = a.bottom, e = b.bottom;
  let common = Math.max(d, e);
  while (common % d || common % e) common++;
  const top = (common / d) * a.top + (common / e) * b.top;
  const [low, high] = [Math.min(d, e), Math.max(d, e)];
  const relation = low === 1 ? [] : low === high ? ["equal"] :
    low * 2 === high ? ["unlike", "multiple", "double"] : high % low === 0 ? ["unlike", "multiple"] :
      common === d * e ? ["unlike", "coprime"] : ["unlike", "shared"];
  const rest = top % common;
  const reduced = lowest([BigInt(rest), BigInt(common)]);
  return { numerator: top, bottom: [d, e].filter(n => n > 1), whole: [a.whole, b.whole].filter(Boolean), common,
    left: kindOf(a), right: kindOf(b), relation, pairs: [low, high], regroup: top < common ? "below" : top === common ? "exact" : "above",
    reduction: rest !== 0 && reduced[1] < BigInt(common) ? "required" : "none" };
}

function read(rows: Rows) {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/").trim() ?? "";
  const terms = expression.split(/ *\+ */);
  if (terms.length !== 2) return null;
  const [left, right] = terms.map(literal);
  const value = evaluate(expression);
  if (!left || !right || !value || !(left.top || right.top)) return null;
  const { numerator, ...limits } = features(left, right);
  const bottom = limits.common;
  const answer = simplest(value);
  if (answer === null) return null;
  const commonText = (x: NumberPart) => x.top === 0 ? textOf(x) : textOf({ ...x, top: x.top * bottom / x.bottom, bottom });
  const shared = [commonText(left), commonText(right)].join(" + ");
  const original = terms.join(" + ");
  const whole = left.whole + right.whole;
  const remainder = `${numerator}/${bottom}`;
  const combined = whole ? `${whole}${numerator >= bottom ? " + " : " "}${remainder}` : remainder;
  const steps = [...(original === shared ? [] : [`${original} = ${shared}`]), `${shared} = ${combined}`];
  if (combined !== answer) steps.push(`${combined} = ${answer}`);
  steps.push(answer);
  return {
    features: limits, answer: fractionAnswer("fraction", answer), steps: steps.map(said),
    widths: { characters: answer.length * 100 + promptWidth(left) + promptWidth(right) },
  };
}

function* parts(min: number, max: number, whole: number) {
  if (whole) yield { whole, top: 0, bottom: 1 };
  for (let bottom = min; bottom <= max; bottom++) {
    for (let top = 1; top < bottom; top++) {
      if (isLowest(top, bottom)) yield { whole, top, bottom };
    }
  }
}
const sameRows = (a: NumberPart, b: NumberPart) => line(`${textOf(a)} + ${textOf(b)}`);
const ordinary = new WeakMap<Limits, ReturnType<typeof measure>>();
const focused = new WeakMap<Limits, ReturnType<typeof measure>>();

function needsWork(data: Readonly<Record<string, unknown>>): boolean {
  return data.regroup === "above" || data.reduction === "required";
}

function measure(limits: Limits, carryOrReduce: boolean) {
  const { min, max } = limits.bottom as typeof WIDE.bottom;
  const whole = limits.whole as typeof WIDE.whole;
  const all = [...parts(min, max, 0), ...parts(min, max, whole.min)];
  const left = all.filter(part => rules.left.allows(kindOf(part), limits.left));
  const right = all.filter(part => rules.right.allows(kindOf(part), limits.right));
  let count = 0;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  let easy = Infinity, hard = -1, wide = -1;
  for (const a of left) for (const b of right) {
    if (!(a.top || b.top)) continue;
    const data = features(a, b);
    if ((carryOrReduce && !needsWork(data)) || !hasFeatures(fracAddRegistration, data, limits)) continue;
    const maxA = { ...a, whole: a.whole ? whole.max : 0 };
    const maxB = { ...b, whole: b.whole ? whole.max : 0 };
    const wholeChoices = whole.max - whole.min + 1;
    count += (a.whole ? wholeChoices : 1) * (b.whole ? wholeChoices : 1);
    const extra = data.numerator >= data.common ? 2 : 0;
    const divisor = lowest([BigInt(data.numerator), BigInt(data.common)])[1] < BigInt(data.common) ? 1 : 0;
    const lowScore = (a.whole + b.whole) * 5000 + data.common * 10 + extra + divisor;
    const highScore = (maxA.whole + maxB.whole) * 5000 + data.common * 10 + extra + divisor;
    if (lowScore < easy) { easy = lowScore; easiest = sameRows(a, b); }
    if (highScore > hard) { hard = highScore; hardest = sameRows(maxA, maxB); }
    const key = simplest([BigInt((maxA.whole + maxB.whole) * data.common + data.numerator), BigInt(data.common)]);
    const width = (key?.length ?? 0) * 100 + promptWidth(maxA) + promptWidth(maxB);
    if (width > wide) { wide = width; widest = sameRows(maxA, maxB); }
  }
  return { count, easiest, hardest, widest };
}

export function additionSpace(limits: Limits, carryOrReduce = false) {
  const measured = carryOrReduce ? focused : ordinary;
  const found = measured.get(limits);
  if (found) return found;
  const facts = measure(limits, carryOrReduce);
  measured.set(limits, facts);
  return facts;
}

export function readCarryOrReduce(rows: Rows) {
  const found = read(rows);
  return found && needsWork(found.features) ? found : null;
}

const tiny = { ...WIDE, left: "fraction", right: "fraction", bottom: range(2, 2) };
const demo = "2 3/4 + 1 2/3";

export const fracAddRegistration: ShapeRegistration = {
  id: "frac.add", working: "fractions", limits: rules, read,
  space: {
    count: limits => additionSpace(limits).count, easiest: limits => additionSpace(limits).easiest,
    hardest: limits => additionSpace(limits).hardest, widest: limits => additionSpace(limits).widest,
  },
  cases: [
    { name: "unlike denominators", limits: { ...WIDE, left: "fraction", right: "fraction", relation: "unlike", bottom: range(2, 10) } },
    { name: "mixed numbers with regrouping", limits: { ...WIDE, left: "mixed", right: "mixed", bottom: range(3, 12), whole: range(1, 4), common: range(2, 36), regroup: "above" } },
  ],
  smallSpaces: [
    { name: "halves make one whole", limits: tiny, questions: [line("1/2 + 1/2")] },
    { name: "quarters in lowest terms", limits: { ...tiny, bottom: range(4, 4) },
      questions: ["1/4 + 1/4", "1/4 + 3/4", "3/4 + 1/4", "3/4 + 3/4"].map(line) },
  ],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 3) }, inside: line("1/2 + 1/3"), outside: line("1/2 + 1/4") },
    { limit: "whole", limits: { ...WIDE, whole: range(1, 2) }, inside: line("2 1/2 + 1/3"), outside: line("3 1/2 + 1/3") },
    { limit: "common", limits: { ...WIDE, common: range(2, 10) }, inside: line("1/2 + 1/3"), outside: line("1/3 + 1/4") },
    { limit: "left", limits: { ...WIDE, left: "fraction" }, inside: line("1/2 + 1/3"), outside: line("1 1/2 + 1/3") },
    { limit: "right", limits: { ...WIDE, right: "mixed" }, inside: line("1/2 + 1 1/3"), outside: line("1/2 + 1/3") },
    { limit: "relation", limits: { ...WIDE, relation: "double" }, inside: line("1/2 + 1/4"), outside: line("1/2 + 1/6") },
    { limit: "pairs", limits: { ...WIDE, pairs: [[2, 3]] }, inside: line("1/3 + 1/2"), outside: line("1/2 + 1/4") },
    { limit: "regroup", limits: { ...WIDE, regroup: "exact" }, inside: line("1/3 + 2/3"), outside: line("2/3 + 2/3") },
    { limit: "reduction", limits: { ...WIDE, reduction: "required" }, inside: line("1/6 + 1/6"), outside: line("1/4 + 1/2") },
  ],
  harder: [{ name: "add and regroup mixed numbers", easier: line("1/4 + 1/2"), harder: line(demo) }],
  examples: [{
    name: "unlike mixed terms with regrouping", rows: line(demo), answer: fractionAnswer("fraction", "4 5/12"),
    steps: [`${demo} = 2 9/12 + 1 8/12`, "2 9/12 + 1 8/12 = 3 + 17/12", "3 + 17/12 = 4 5/12", "4 5/12"].map(said),
  }],
  refusedLimits: [{ name: "unavailable below one at halves", raw: { ...tiny, regroup: "below" }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "operand outside lowest terms", rows: line("2/4 + 1 1/6") },
    { name: "whole numbers alone", rows: line("2 + 3") },
    { name: "subtraction", rows: line("1/2 - 1/3") },
    { name: "improper operand", rows: line("4/3 + 1/3") },
    { name: "three operands", rows: line("1/3 + 1/3 + 1/3") },
  ],
};

export { line as sumLine, WIDE as wideAdditionLimits };
