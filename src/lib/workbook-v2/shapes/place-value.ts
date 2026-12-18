import { pick } from "../hash";
import { answerLine, type Answer, type Step } from "../contract";
import { WORD, type Word } from "./column-count";
import { emptyProblem, readLimitFields, within, type Item, type Range, type Shape } from "./shape";

export interface PlaceValueLimits {
  digits: Range;
  number: Range;
  zeros: Range;
  zeroInOnes: Word;
  zeroInTens: Word;
  zeroInHundreds: Word;
}
export interface PlaceValueQuestion { number: number }

const RANGES = { digits: { min: 2, max: 4 }, number: { min: 10, max: 9999 }, zeros: { min: 0, max: 3 } };
const WORDS = { zeroInOnes: WORD, zeroInTens: WORD, zeroInHundreds: WORD };
const PLACES = ["ones", "tens", "hundreds", "thousands"] as const;
const UNIT = ["one", "ten", "hundred", "thousand"] as const;

const digitsOf = (n: number): number[] => [...String(n)].map(Number);

function scoreOf(n: number): number {
  const digits = digitsOf(n);
  const trailing = digits.length - 1 - digits.findLastIndex((d) => d !== 0);
  const inside = digits.filter((d) => d === 0).length - trailing;
  const zeros = inside > 0 ? 1 + inside : trailing > 0 ? 1 : 0;
  return digits.length * 100_000 + zeros * 10_000 + n;
}

function patternOf(n: number): number {
  const fromOnes = digitsOf(n).reverse();
  return 8 * fromOnes.filter((d) => d === 0).length + [0, 1, 2].reduce((bits, place) => (fromOnes[place] === 0 ? bits | (1 << place) : bits), 0);
}

const SIZE = RANGES.number.max + 1;
const PATTERNS = 8 * (RANGES.zeros.max + 1);
const PATTERN = Uint8Array.from({ length: SIZE }, (_, n) => (n < RANGES.number.min ? 0 : patternOf(n)));
const SCORE = Int32Array.from({ length: SIZE }, (_, n) => (n < RANGES.number.min ? 0 : scoreOf(n)));
const UP_TO = new Int32Array(PATTERNS * SIZE);
for (let n = RANGES.number.min; n < SIZE; n++) for (let p = 0; p < PATTERNS; p++) UP_TO[p * SIZE + n] = UP_TO[p * SIZE + n - 1] + (PATTERN[n] === p ? 1 : 0);

const allows = (word: Word, has: boolean): boolean => word === "allowed" || (word === "only") === has;

interface Span { patterns: number[]; low: number; high: number }
function spanOf(l: PlaceValueLimits): Span {
  const patterns = Array.from({ length: PATTERNS }, (_, p) => p).filter((p) => within(p >> 3, l.zeros) && allows(l.zeroInOnes, (p & 1) > 0) && allows(l.zeroInTens, (p & 2) > 0) && allows(l.zeroInHundreds, (p & 4) > 0));
  return { patterns, low: Math.max(l.number.min, 10 ** (l.digits.min - 1)), high: Math.min(l.number.max, 10 ** l.digits.max - 1) };
}
const upTo = ({ patterns, low }: Span, n: number): number => (n < low ? 0 : patterns.reduce((sum, p) => sum + UP_TO[p * SIZE + n] - UP_TO[p * SIZE + low - 1], 0));
function numberAt(span: Span, place: number): number {
  let [low, high] = [span.low, span.high];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (upTo(span, middle) > place) high = middle;
    else low = middle + 1;
  }
  return low;
}
function count(limits: PlaceValueLimits): number {
  const span = spanOf(limits);
  return upTo(span, span.high);
}
function each(limits: PlaceValueLimits, visit: (n: number) => void): void {
  const { patterns, low, high } = spanOf(limits);
  for (let n = low; n <= high; n++) if (patterns.includes(PATTERN[n])) visit(n);
}

const answer = ({ number }: PlaceValueQuestion): Answer => {
  const digits = digitsOf(number);
  return { parts: digits.map((d, i) => ({ name: PLACES[digits.length - 1 - i], kind: "digit", value: String(d) })) };
};
const item = (question: PlaceValueQuestion): Item<PlaceValueQuestion> => ({ question, answer: answer(question) });

function widest(limits: PlaceValueLimits): Item<PlaceValueQuestion>[] {
  const byDigits = new Map<number, number>();
  each(limits, (n) => byDigits.set(String(n).length, n));
  return [...byDigits.values()].map((number) => item({ number }));
}

function solveAgain(rows: readonly string[]): Item<PlaceValueQuestion> | null {
  const [prompt, ...more] = rows;
  if (!/^[1-9][0-9]{1,3}$/.test(prompt ?? "")) return null;
  const number = Number(prompt);
  let places = 0;
  for (let rest = number; rest > 0; rest = Math.floor(rest / 10)) places++;
  if (more.length !== places) return null;
  const parts: Answer["parts"] = [];
  for (let place = places - 1; place >= 0; place--) {
    const name = ["ones", "tens", "hundreds", "thousands"][place];
    if (more[places - 1 - place] !== `${name}□`) return null;
    parts.push({ name, kind: "digit", value: String(Math.floor(number / 10 ** place) % 10) });
  }
  return { question: { number }, answer: { parts } };
}

function steps(q: PlaceValueQuestion): Step[] {
  const digits = digitsOf(q.number);
  const values = digits.map((d, i) => d * 10 ** (digits.length - 1 - i));
  return [
    ...digits.map((d, i) => `${d} ${UNIT[digits.length - 1 - i]}${d === 1 ? "" : "s"} is ${values[i]}`),
    `${values.join(" + ")} = ${q.number}`,
    answerLine(answer(q)),
  ].map((text) => ({ text, marks: [] }));
}

function difficultyRange(limits: PlaceValueLimits): { easiest: number; hardest: number } {
  let [easiest, hardest] = [Infinity, -Infinity];
  each(limits, (n) => { [easiest, hardest] = [Math.min(easiest, SCORE[n]), Math.max(hardest, SCORE[n])]; });
  return { easiest, hardest };
}

export const placeValue: Shape<PlaceValueLimits, PlaceValueQuestion> = {
  id: "place.value",
  version: 1,
  answerKind: "digit",
  readLimits(raw) {
    const fields = readLimitFields(raw, RANGES, WORDS);
    if (typeof fields === "string") return { ok: false, problem: fields };
    const limits = fields as unknown as PlaceValueLimits;
    return count(limits) > 0 ? { ok: true, limits } : { ok: false, problem: emptyProblem(fields, RANGES, WORDS, (l) => count(l as unknown as PlaceValueLimits)) };
  },
  generate(limits, seed) {
    const span = spanOf(limits);
    return item({ number: numberAt(span, pick(seed, upTo(span, span.high))) });
  },
  space(limits) {
    const span = spanOf(limits);
    return { count: upTo(span, span.high), at: (place) => item({ number: numberAt(span, place) }) };
  },
  answer,
  solveAgain,
  steps,
  difficulty: ({ number }) => scoreOf(number),
  difficultyRange,
  worstCase(limits) {
    const most = widest(limits).at(-1);
    if (!most) throw new Error("no question meets these limits");
    return most;
  },
  forms: widest,
  count,
  face: (q) => ({ kind: "fields", prompt: String(q.number), rows: answer(q).parts.map(({ name }) => ({ label: name, blank: name })) }),
};
