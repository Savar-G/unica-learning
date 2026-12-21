import type { SnapshotSheet } from "../bank/snapshot";
import { faceTokenText, MIXED_REVIEW_TEMPLATES, MIXED_REWRITE_TEMPLATE, isMixedReview, type BookItem, type Side } from "../contract";
import { fractionalStoryExpression } from "../checks/story-exercise-key";
import { MIXED_REWRITE_ROWS } from "../layout/mixed-rewrite-review";
import { gcd, lcm } from "../shapes/fraction";
import { STORY_SHAPE_ID, type StoryQuestion } from "../shapes/story";
import type { Expr } from "../themes/solver";

interface Operand { whole: number; top: number; bottom: number }
type Key = readonly number[];

const LARGEST_LAST = new Set(["5-6", "5-7", "5-8", "5-9", "5-11", "5-13", "5-14"]);
const largestLast = ({ topic, firstPage }: SnapshotSheet, side: Side): boolean => side === "front" && LARGEST_LAST.has(topic.code) && firstPage % 20 === 17;

const operand = (text: string): Operand | null => {
  const match = /^(?:(\d+) )?(\d+)\/(\d+)$|^(\d+)$/.exec(text.trim());
  if (!match) return null;
  return match[4] ? { whole: Number(match[4]), top: 0, bottom: 1 } : { whole: Number(match[1] ?? 0), top: Number(match[2]), bottom: Number(match[3]) };
};

function printed({ face }: Pick<BookItem, "face">): string | null {
  if (face.kind === "bracket") return `${face.inside} ÷ ${face.outside}`;
  if (face.kind !== "equation") return null;
  return face.tokens.map(token => "blank" in token ? "□" : faceTokenText(token)).join(" ")
    .replace(/⁄/g, "/").replace(/[-–]/g, "−").replace(/\s*\/\s*/g, "/").replace(/\s*([+−×÷=])\s*/g, " $1 ").replace(/\s+/g, " ").trim();
}

const lines = (text: string) => ({ asked: text.split(" = ")[0], guided: (text.match(/ = /g) ?? []).length > 1 });
const signsOf = (text: string): string[] => text.match(/[+−×÷]/g) ?? [];

function kindOf(item: BookItem): string {
  const text = printed(item);
  if (text === null || item.face.kind === "bracket" || item.shape === "frac.rewrite") return item.shape;
  const { asked, guided } = lines(text), signs = new Set(signsOf(asked));
  return !guided && signs.size === 1 ? [...signs][0] : item.shape;
}

const flag = (yes: boolean) => yes ? 1 : 0;
const mixed = ({ whole, top }: Operand) => flag(whole > 0 && top > 0);
const digits = (n: number) => String(n).length;

function sumKey(terms: readonly Operand[], signs: readonly string[], bottomFirst: boolean): Key {
  const common = terms.reduce((all, { bottom }) => lcm(all, bottom), 1);
  const tops = terms.map(({ top, bottom }) => top * (common / bottom));
  const total = tops.slice(1).reduce((sum, top, i) => signs[i] === "+" ? sum + top : sum - top, tops[0]);
  const renames = flag(total < 0 || total >= common), left = ((total % common) + common) % common;
  const reduces = flag(left > 0 && gcd(left, common) > 1), wholes = terms.reduce((sum, { whole }) => sum + whole, 0);
  const steps = [renames + reduces, terms.reduce((sum, term) => sum + mixed(term), 0), renames];
  return bottomFirst ? [terms.length, common, ...steps, wholes, Math.max(...tops)] : [terms.length, ...steps, common, wholes, Math.max(...tops)];
}

function productKey(terms: readonly Operand[], signs: readonly string[], bottomFirst: boolean): Key {
  const [top, bottom] = terms.reduce(([t, b], term, i) => {
    const improper = [term.whole * term.bottom + term.top, term.bottom];
    const [x, y] = i > 0 && signs[i - 1] === "÷" ? improper.reverse() : improper;
    return [t * x, b * y];
  }, [1, 1]);
  const steps = flag(gcd(top, bottom) > 1 && top % bottom !== 0) + flag(top >= bottom);
  const size = Math.max(...terms.map(term => term.bottom)), changed = terms.reduce((sum, term) => sum + mixed(term), 0);
  return bottomFirst ? [terms.length, size, changed, steps, bottom, top] : [terms.length, changed, steps, bottom, top];
}

function wholeKey([a, b]: readonly Operand[], sign: string): Key {
  if (sign === "÷") return [digits(a.whole), b.whole, a.whole];
  const [long, short] = a.whole >= b.whole ? [a.whole, b.whole] : [b.whole, a.whole];
  let carries = 0, carry = 0;
  for (const digit of [...String(long)].reverse()) { carry = Math.floor((Number(digit) * short + carry) / 10); carries += flag(carry > 0); }
  return [digits(long) + digits(short), carries, long * short];
}

function keyOf(item: BookItem, bottomFirst: boolean, sharedFirst: boolean): Key {
  const text = printed(item);
  if (text === null) return [item.difficulty];
  if (item.shape === "frac.rewrite") {
    const terms = [...text.matchAll(/(\d+)\/(\d+) = □\/(\d+)/g)].map(([, top, bottom, target]) => ({ top: Number(top), bottom: Number(bottom), target: Number(target) }));
    return terms.length ? [terms[0].target, Math.max(...terms.map(({ bottom, target }) => target / bottom)), Math.max(...terms.map(({ top, bottom, target }) => top * target / bottom))] : [item.difficulty];
  }
  const { asked } = lines(text), multiple = /^LCM\(([\d, ]+)\)$/.exec(asked);
  if (multiple) {
    const numbers = multiple[1].split(",").map(Number), answer = numbers.reduce(lcm, 1);
    return [answer, answer / Math.max(...numbers), Math.max(...numbers)];
  }
  const signs = signsOf(asked), terms = asked.split(/ [+−×÷] /).map(operand);
  if (!terms.every(term => term !== null)) return [item.difficulty];
  if (sharedFirst && item.shape === "frac.add" && terms.length === 2 && signs[0] === "+") {
    const [left, right] = terms.map(term => term.bottom);
    if (left !== right && gcd(left, right) > 1) return [flag(left % right === 0 || right % left === 0)];
  }
  if (item.shape === "frac.to-improper") return [terms[0].whole * terms[0].bottom + terms[0].top, terms[0].bottom];
  if (!signs.length) return [item.difficulty];
  if (signs.every(sign => sign === "+" || sign === "−")) return sumKey(terms, signs, bottomFirst);
  if (!signs.every(sign => sign === "×" || sign === "÷")) return [item.difficulty];
  return terms.length === 2 && terms.every(({ top }) => top === 0) ? wholeKey(terms, signs[0]) : productKey(terms, signs, bottomFirst);
}

const compare = (a: Key, b: Key): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};
const sorted = <T>(list: readonly T[], key: (one: T) => Key): T[] =>
  list.map((one, i) => ({ one, i, key: key(one) })).sort((a, b) => compare(a.key, b.key) || a.i - b.i).map(({ one }) => one);

function hasFractionOperand(expr: Expr): boolean {
  return "fraction" in expr || ("op" in expr && (hasFractionOperand(expr.left) || hasFractionOperand(expr.right)));
}

function storyOrder(items: readonly BookItem[]): BookItem[] {
  const fractions = items.flatMap(item => {
    const solver = (item.question as Partial<StoryQuestion> | null | undefined)?.solver;
    if (item.face.kind !== "story" || !solver) return [];
    const expression = fractionalStoryExpression(item.question);
    if (expression === undefined && !("op" in solver && hasFractionOperand(solver))) return [];
    const text = expression?.replace(/[-–]/g, "−").replace(/\s*([+−×÷])\s*/g, " $1 ");
    const multiple = "rational" in solver
      ? (solver.rational.formula.match(/[+×÷−-]/g)?.length ?? 0) > 1
      : "fractionSum" in solver ? solver.fractionSum.length > 2
        : "op" in solver && ("op" in solver.left || "op" in solver.right);
    return [{ item, text, multiple }];
  });
  if (!fractions.length) return [...items];
  const key = ({ text }: typeof fractions[number]): Key => {
    if (!text) return [0];
    const signs = signsOf(text), terms = text.split(/ [+−×÷] /).map(operand);
    if (!signs.length || !terms.every(term => term !== null)) return [0];
    return signs.every(sign => sign === "+" || sign === "−") ? sumKey(terms, signs, false) : productKey(terms, signs, false);
  };
  const sortedFractions = [...sorted(fractions.filter(({ multiple }) => !multiple), key), ...fractions.filter(({ multiple }) => multiple)];
  const fractionalItems = new Set(fractions.map(({ item }) => item));
  let i = 0;
  return items.map(item => fractionalItems.has(item) ? sortedFractions[i++].item : item);
}

function reviewRows(sheet: SnapshotSheet, side: Side): ReadonlySet<string> {
  const { rows } = sheet[side];
  if (side === "front" || rows.length < 2) return new Set();
  const named = rows.filter(({ id }) => /review/.test(id)).map(({ id }) => id);
  return new Set(named.length ? named : [rows[0].id]);
}

export function easyToHard(sheet: SnapshotSheet, side: Side, items: readonly BookItem[]): BookItem[] {
  const { rows, template } = sheet[side];
  const ordered = new Set(rows.filter(({ shape, limits, items: count }) => shape.orderedRuns?.(limits, count)).map(({ id }) => id));
  const bottomFirst = largestLast(sheet, side);
  const sharedFirst = sheet.topic.code === "5-6";
  const key = (item: BookItem) => keyOf(item, bottomFirst, sharedFirst);
  if (template.id === MIXED_REWRITE_TEMPLATE) {
    const pairs = MIXED_REWRITE_ROWS[0].count, order = sorted([...Array(pairs).keys()], i => key(items[i]));
    return [...order.map(i => items[i]), ...order.map(i => items[pairs + i]), ...sorted(items.slice(2 * pairs), key)];
  }
  const review = reviewRows(sheet, side);
  const bands = isMixedReview(template.id) ? MIXED_REVIEW_TEMPLATES[template.id].bands.map(([kind]) => kind) : [];
  const byRow = new Set(bands).size < bands.length;
  return [items.filter(({ rowId }) => review.has(rowId)), items.filter(({ rowId }) => !review.has(rowId))].flatMap(part => {
    if (part.every(({ shape }) => shape === STORY_SHAPE_ID)) return storyOrder(part);
    const runs = new Map<string, BookItem[]>();
    for (const item of part) {
      const kind = ordered.has(item.rowId) ? `row ${item.rowId}` : byRow ? `${kindOf(item)} ${item.rowId}` : kindOf(item);
      runs.set(kind, [...runs.get(kind) ?? [], item]);
    }
    return [...runs].flatMap(([kind, run]) => kind.startsWith("row ") ? run : sorted(run, key));
  });
}
