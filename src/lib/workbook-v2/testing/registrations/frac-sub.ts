import { evaluate, expressionIn, fractionAnswer, line as printedLine, isLowest, lowest, said, simplest } from "../fraction-facts";
import { choiceLimit, oftenWide, onlyLimit, rangeLimit, type LimitRule, type Limits, type Rows, type ShapeRegistration } from "../shape-registration";

const line = (expression: string): Rows => printedLine(expression.replaceAll("/", "⁄").replace(" - ", " − "));
const range = (min: number, max: number) => ({ min, max });
const WIDE = {
  bottom: range(2, 20), whole: range(1, 12), common: range(2, 380),
  left: "any", right: "any", relation: "any", borrow: "allowed", reduces: "allowed", equalWholes: "allowed", zero: "allowed",
};
const choice = (words: readonly string[]) => oftenWide(choiceLimit(words, "any"), "any");
const cap = (name: "bottom" | "whole" | "common") =>
  oftenWide(rangeLimit(WIDE[name].min, WIDE[name].max), WIDE[name]);
const inList = (rule: LimitRule): LimitRule => ({
  ...rule, allows: (feature, limit) => Array.isArray(feature) && feature.every(value => rule.allows(value, limit)),
});
const operand = () => {
  const rule = choice(["fraction", "mixed", "whole", "fraction-or-mixed"]);
  return { ...rule, allows: (value: unknown, limit: unknown) => rule.allows(value, limit) ||
    (limit === "fraction-or-mixed" && (value === "fraction" || value === "mixed")) };
};
const flag = () => oftenWide(onlyLimit(), "allowed");
const rules = {
  bottom: inList(cap("bottom")), whole: inList(cap("whole")), common: cap("common"),
  left: operand(), right: operand(),
  relation: {
    ...choice(["equal", "multiple", "coprime", "unlike"]),
    allows: (actual: unknown, limit: unknown) => limit === "any" || (Array.isArray(actual) && actual.includes(limit)),
  },
  borrow: flag(), reduces: flag(), equalWholes: flag(), zero: flag(),
};
interface Part { whole: number; top: number; bottom: number }
const kind = (x: Part) => x.top === 0 ? "whole" : x.whole === 0 ? "fraction" : "mixed";
const text = ({ whole, top, bottom }: Part) => top === 0 ? String(whole) : `${whole ? `${whole} ` : ""}${top}/${bottom}`;
const width = ({ whole, top, bottom }: Part) => (whole ? String(whole).length + 1 : 0) + (top ? String(bottom).length + 1 : 0);

function operandFrom(text: string): Part | null {
  const match = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(text);
  if (!match) return /^[1-9]\d*$/.test(text) && Number(text) <= 12 ? { whole: Number(text), top: 0, bottom: 1 } : null;
  const [whole, top, bottom] = [Number(match[1] ?? 0), Number(match[2]), Number(match[3])];
  return top > 0 && top < bottom && bottom <= 20 && whole <= 12 && isLowest(top, bottom) ? { whole, top, bottom } : null;
}

function details(left: Part, right: Part) {
  const a = Math.min(left.bottom, right.bottom), b = Math.max(left.bottom, right.bottom);
  let common = b;
  while (common % a) common += b;
  const first = left.top * common / left.bottom, second = right.top * common / right.bottom;
  const delta = first - second;
  const relations = a === 1 ? [] : a === b ? ["equal"] : ["unlike"];
  if (a > 1 && a < b && b % a === 0) relations.push("multiple");
  if (a > 1 && common === a * b) relations.push("coprime");
  const rest = Math.abs(delta);
  return { common, first, second, delta, relation: relations, borrow: delta < 0,
    reduces: rest !== 0 && lowest([BigInt(rest), BigInt(common)])[1] !== BigInt(common) };
}

function read(rows: Rows) {
  const expression = expressionIn(rows)?.replaceAll("⁄", "/").replaceAll("−", "-").trim() ?? "";
  const terms = expression.split(/ *- */);
  if (terms.length !== 2) return null;
  const left = operandFrom(terms[0]), right = operandFrom(terms[1]);
  const value = evaluate(expression);
  if (!left || !right || !value || value[0] < BigInt(0) || !(left.top || right.top)) return null;
  const answer = simplest(value);
  if (answer === null) return null;
  const { common, first, second, delta, relation, borrow, reduces } = details(left, right);
  const convert = (x: Part, top: number) => text(top ? { ...x, top, bottom: common } : x);
  const start = `${terms[0]} - ${terms[1]}`;
  const shared = `${convert(left, first)} - ${convert(right, second)}`;
  const originalWhole = borrow ? left.whole - 1 : left.whole;
  const raw = text({ whole: originalWhole - right.whole, top: borrow ? common + delta : delta, bottom: common });
  const lines = start === shared ? [] : [`${start} = ${shared}`];
  if (borrow) {
    const adjusted = `(${originalWhole} - ${right.whole}) + (${first + common}/${common} - ${second}/${common})`;
    lines.push(`${shared} = ${adjusted}`, `${adjusted} = ${raw}`);
  } else {
    lines.push(`${shared} = ${raw}`);
  }
  if (raw !== answer) lines.push(`${raw} = ${answer}`);
  lines.push(answer);
  return {
    features: { common, relation, borrow, reduces, zero: value[0] === BigInt(0), equalWholes: left.whole === right.whole,
      left: kind(left), right: kind(right), bottom: [left.bottom, right.bottom].filter(n => n !== 1),
      whole: [left.whole, right.whole].filter(Boolean) },
    widths: { size: answer.length * 100 + width(left) + width(right) },
    answer: fractionAnswer("fraction", answer), steps: lines.map(said),
  };
}

function templates(min: number, max: number, minWhole: number) {
  const list: Part[] = [];
  if (minWhole) list.push({ whole: minWhole, top: 0, bottom: 1 });
  for (let d = min; d <= max; d++) for (let n = 1; n < d; n++) {
    if (!isLowest(n, d)) continue;
    list.push({ whole: 0, top: n, bottom: d }, { whole: minWhole, top: n, bottom: d });
  }
  return list;
}
type Counts = { count: number; least: [number, number]; greatest: [number, number]; widest: [number, number] };
const noWhole = range(0, 0);

function countWholes(left: Part, right: Part, sign: number, bounds: ReturnType<typeof range>, limits: Limits): Counts | undefined {
  const a = left.whole ? bounds : noWhole, b = right.whole ? bounds : noWhole;
  let result: Counts | undefined;
  for (let x = a.min; x <= a.max; x++) for (let y = b.min; y <= b.max; y++) {
    if (x < y || (sign < 0 && x === y)) continue;
    if (!rules.equalWholes.allows(x === y, limits.equalWholes) || !rules.zero.allows(x === y && sign === 0, limits.zero)) continue;
    const pair: [number, number] = [x, y];
    result ??= { count: 0, least: pair, greatest: pair, widest: pair };
    result.count++;
    if (x + y < result.least[0] + result.least[1]) result.least = pair;
    if (x + y > result.greatest[0] + result.greatest[1]) result.greatest = pair;
    if (x - y >= result.widest[0] - result.widest[1]) result.widest = pair;
  }
  return result;
}

const printed = (a: Part, b: Part, [left, right]: [number, number]) => line(`${text({ ...a, whole: left })} - ${text({ ...b, whole: right })}`);
const measured = new WeakMap<Limits, ReturnType<typeof measure>>();
const memo = new Map<number, ReturnType<typeof details>>();
function cachedDetails(a: Part, b: Part) {
  const key = ((a.bottom * 20 + a.top) * 21 + b.bottom) * 20 + b.top;
  const found = memo.get(key);
  if (found) return found;
  const made = details(a, b);
  memo.set(key, made);
  return made;
}

function measure(limits: Limits) {
  const { min, max } = limits.bottom as typeof WIDE.bottom;
  const whole = limits.whole as typeof WIDE.whole;
  const all = templates(min, max, whole.min);
  const left = all.filter(x => rules.left.allows(kind(x), limits.left));
  const right = all.filter(x => rules.right.allows(kind(x), limits.right));
  const byKind = new Map<string, Counts | null>();
  let count = 0, easy = Infinity, hard = -1, wide = -1;
  let easiest: Rows = [], hardest: Rows = [], widest: Rows = [];
  for (const a of left) for (const b of right) {
    if (!(a.top || b.top)) continue;
    const { common, delta, relation, borrow, reduces } = cachedDetails(a, b);
    if (!rules.common.allows(common, limits.common) || !rules.relation.allows(relation, limits.relation) ||
      !rules.borrow.allows(borrow, limits.borrow) || !rules.reduces.allows(reduces, limits.reduces)) continue;
    const sign = Math.sign(delta);
    const group = `${kind(a)} ${kind(b)} ${sign}`;
    if (!byKind.has(group)) byKind.set(group, countWholes(a, b, sign, whole, limits) ?? null);
    const matches = byKind.get(group);
    if (!matches) continue;
    count += matches.count;
    const rank = (x: number, y: number) => (borrow ? 200_000 : 0) + (x + y) * 5000 + common * 10 + (reduces ? 1 : 0);
    const low = rank(...matches.least), high = rank(...matches.greatest);
    if (low < easy) { easy = low; easiest = printed(a, b, matches.least); }
    if (high > hard) { hard = high; hardest = printed(a, b, matches.greatest); }
    for (const [x, y] of [matches.widest, matches.greatest]) {
      const key = simplest([BigInt((x - y) * common + delta), BigInt(common)]);
      const size = (key?.length ?? 0) * 100 + width({ ...a, whole: x }) + width({ ...b, whole: y });
      if (size > wide) { wide = size; widest = printed(a, b, [x, y]); }
    }
  }
  return { count, easiest, hardest, widest };
}
function space(limits: Limits) {
  const found = measured.get(limits);
  if (found) return found;
  const facts = measure(limits);
  measured.set(limits, facts);
  return facts;
}

const tiny = { ...WIDE, left: "fraction", right: "fraction", bottom: range(2, 2) };
export const fracSubRegistration: ShapeRegistration = {
  id: "frac.sub", working: "fractions", limits: rules, read,
  space: {
    count: limits => space(limits).count, easiest: limits => space(limits).easiest,
    hardest: limits => space(limits).hardest, widest: limits => space(limits).widest,
  },
  cases: [
    { name: "subtract unlike fractions", limits: { ...WIDE, left: "fraction", right: "fraction", relation: "unlike", zero: "never" } },
    { name: "borrow from mixed numbers", limits: { ...WIDE, left: "mixed", right: "mixed", common: range(2, 36), borrow: "only" } },
  ],
  smallSpaces: [{ name: "equal halves", limits: tiny, questions: [line("1/2 - 1/2")] }],
  witnesses: [
    { limit: "bottom", limits: { ...WIDE, bottom: range(2, 4) }, inside: line("3/4 - 1/2"), outside: line("4/5 - 1/2") },
    { limit: "whole", limits: { ...WIDE, whole: range(1, 2) }, inside: line("2 3/4 - 1 1/4"), outside: line("3 3/4 - 1 1/4") },
    { limit: "common", limits: { ...WIDE, common: range(2, 7) }, inside: line("3/4 - 1/2"), outside: line("3/4 - 1/3") },
    { limit: "left", limits: { ...WIDE, left: "mixed" }, inside: line("2 3/4 - 1/4"), outside: line("3/4 - 1/4") },
    { limit: "right", limits: { ...WIDE, right: "mixed" }, inside: line("2 3/4 - 1 1/4"), outside: line("2 3/4 - 1/4") },
    { limit: "relation", limits: { ...WIDE, relation: "equal" }, inside: line("3/4 - 1/4"), outside: line("3/4 - 1/3") },
    { limit: "borrow", limits: { ...WIDE, borrow: "only" }, inside: line("4 1/3 - 2 5/6"), outside: line("4 2/3 - 2 1/6") },
    { limit: "reduces", limits: { ...WIDE, reduces: "only" }, inside: line("5/6 - 1/6"), outside: line("4/7 - 1/7") },
    { limit: "equalWholes", limits: { ...WIDE, equalWholes: "only" }, inside: line("2 3/4 - 2 1/4"), outside: line("3 3/4 - 2 1/4") },
    { limit: "zero", limits: { ...WIDE, zero: "only" }, inside: line("1/2 - 1/2"), outside: line("3/4 - 1/2") },
  ],
  harder: [{ name: "borrow across a whole", easier: line("4 2/3 - 2 1/6"), harder: line("4 1/3 - 2 5/6") }],
  examples: [
    { name: "borrow after rewriting", rows: line("4 1/3 - 2 5/6"), answer: fractionAnswer("fraction", "1 1/2"),
      steps: ["4 1/3 - 2 5/6 = 4 2/6 - 2 5/6", "4 2/6 - 2 5/6 = (3 - 2) + (8/6 - 5/6)", "(3 - 2) + (8/6 - 5/6) = 1 3/6", "1 3/6 = 1 1/2", "1 1/2"].map(said) },
    { name: "equal fractions", rows: line("1/2 - 1/2"), answer: fractionAnswer("fraction", "0"),
      steps: ["1/2 - 1/2 = 0", "0"].map(said) },
  ],
  refusedLimits: [{ name: "subtract a mixed number from a whole without borrowing",
    raw: { ...WIDE, left: "whole", right: "mixed", borrow: "never" }, problem: "no question meets these limits" }],
  refusedRows: [
    { name: "operand outside lowest terms", rows: line("1 4/8 - 1 4/9") },
    { name: "negative difference", rows: line("1/3 - 2/3") },
    { name: "whole numbers alone", rows: line("4 - 1") },
    { name: "adding", rows: printedLine("1⁄2 + 1⁄2") },
    { name: "improper operand", rows: line("7/4 - 1/4") },
  ],
};
