import type { AnswerValue } from "@/lib/question-package";
import { writtenTimes } from "./clock-times";
import { writtenRemainders } from "./written-remainders";
import { reuseInUse, reuseRead } from "./read-reuse";

const WORD_VALUES = new Map<string, number>([
  ["zero", 0], ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9],
  ["ten", 10], ["eleven", 11], ["twelve", 12], ["thirteen", 13], ["fourteen", 14], ["fifteen", 15], ["sixteen", 16], ["seventeen", 17], ["eighteen", 18], ["nineteen", 19],
  ["twenty", 20], ["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90],
]);
const CHANGES = /^(?:halfs?|halves|thirds?|quarters?|fourths?|fifths?|sixths?|sevenths?|eighths?|ninths?|tenths?|hundredths?|thousandths?|millions?|billions?|trillions?|zillions?|gazillions?|lakhs?|crores?|dozens?|squared?|cubed?|roots?|sqrt|factorial|percent|power|twice|double|triple|decimal|dot|%|\^|[\u00B2\u00B3\u00B9\u2070-\u2079])$/;
const changes = (token: string) => CHANGES.test(token) || DENOMINATORS.has(token);
const LINK = /^(?:of|a|an|the|and)$/;
const PLACE = /^(?:ones|tens|hundreds|thousands)$/;
const bigPlaceAt = (tokens: string[], k: number) => (tokens[k] === "ten" || tokens[k] === "hundred") && tokens[k + 1] === "thousands";
const PLACED_MAX = 19;
const OPERATION = /^(?:plus|times|add|added|adding|subtract|subtracted|take|multiplied|divided|less|\+|×|\*|÷|x)$/;
const FILLER = /^(?:uh|um|umm|er|erm|hmm|like)$/;
const RESULT = /^(?:is|are|was|equals?|makes?|gives?|gets?|got|=)$/;

export type NumberWord = "unit" | "teen" | "ten" | "hundred" | "thousand";

const KINDS = new Map<string, NumberWord>([
  ...[...WORD_VALUES].map(([w, n]): [string, NumberWord] => [w, n < 10 ? "unit" : n < 20 ? "teen" : "ten"]),
  ["hundred", "hundred"],
  ["thousand", "thousand"],
]);
export const kindOf = (word: string): NumberWord | null => KINDS.get(word) ?? null;
export const wordValue = (word: string): number | null => WORD_VALUES.get(word) ?? null;
export const startsNewNumber = (last: NumberWord | null, kind: NumberWord) =>
  kind === "unit" ? last === "unit" || last === "teen" : (kind === "teen" || kind === "ten") && (last === "unit" || last === "teen" || last === "ten");

const TOKEN = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+|\/|-|[a-z]+|[+×*÷=%^\u00B2\u00B3\u00B9\u2070-\u2079]|[.!?;\n]|\u2064|\u2065/g;
const BOUNDARY = /^[.!?;\n]$/;
const ORDINAL = /\d(?:st|nd|rd|th)s?\b/i;
const MIXED = /(?<![\d.,/])(\d+) (\d+) ?\/ ?(\d+)(?!\d|\.\d|\s*\/)/g;
const MIX_MARK = "\u2064";
const CLOCK_MARK = "\u2065";
const UNREAD_MARK = "\u2063";

export const plainMinus = (text: string) => text.replace(/[\u2212\u2012\u2013\u2014\uFE63\uFF0D]/g, "-");

export interface NumbersRead {
  values: AnswerValue[];
  unreadable: boolean;
  lastInOperation: boolean;
  notAnswer: boolean[];
  operand: boolean[];
}

const TO_THE_PLACE = /^(?:ones?|tens?|hundreds?|thousands?|tenths?|hundredths?|thousandths?|top|bottom|left|right|next|column|columns|side|front|end|row|board|paper|page)$/;

export function readNumbers(text: string, options?: ReadOptions): NumbersRead {
  const reuse = reuseInUse();
  const key = reuse ? readKey(text, options) : null;
  return reuse && key !== null ? reuseRead(reuse.numbers, key, () => readNumbersNow(text, options), copyNumbers) : readNumbersNow(text, options);
}

function readNumbersNow(text: string, options?: ReadOptions): NumbersRead {
  text = prepared(text, options);
  if (text.includes(UNREAD_MARK)) return { values: [], unreadable: true, lastInOperation: false, notAnswer: [], operand: [] };
  const tokens = plainMinus(text).toLowerCase().replace(/\b(mm|cm|dm|km|m)²(?![a-z0-9])/g, "$1").replace(/\b(?:square|squared)\s+(?=(?:(?:milli|centi|deci|kilo)?met(?:re|er)s?|mm|cm|dm|km|m)\b)/g, "").replace(/([a-z])-(?=[a-z])/g, "$1 ").match(TOKEN) ?? [];
  const items: (number | "bar" | "rem" | "mix" | "clock")[] = [];
  const operands = new Map<number, boolean>();
  const placed = new Set<number>();
  const named = new Set<number>();
  let pointedAt = false;
  const POINTER = /^(?:the|this|that)$/;
  let inOperation = false;
  let total = 0;
  let current = 0;
  let last: NumberWord | null = null;
  let decimals = "";
  let negative = false;
  let afterNumber = false;
  const isNumber = (t = "") => /^\d/.test(t) || kindOf(t) !== null;
  const linked = (i: number) => [-1, 1].some((d) => {
    let k = i + d;
    while (LINK.test(tokens[k] ?? "") || changes(tokens[k] ?? "")) k += d;
    return isNumber(tokens[k]);
  });
  let unreadable = ORDINAL.test(text);
  const push = (n: number) => {
    operands.set(items.length, inOperation);
    if (pointedAt) named.add(items.length);
    pointedAt = false;
    items.push(negative ? -n : n);
    negative = false;
    inOperation = false;
    afterNumber = true;
  };
  const flush = () => {
    if (last === null && decimals === "") return;
    const whole = total + current;
    push(decimals ? Number(`${whole}.${decimals}`) : whole);
    total = current = 0;
    last = null;
    decimals = "";
  };
  const mark = (m: "bar" | "rem" | "mix" | "clock") => {
    flush();
    items.push(m);
    afterNumber = false;
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (BOUNDARY.test(token)) {
      flush();
      afterNumber = negative = inOperation = false;
      continue;
    }
    const next = tokens[i + 1] ?? "";
    const numberNext = isNumber(next);
    if (bigPlaceAt(tokens, i) && ((afterNumber && last === null) || (token === "ten" && (last === "unit" || last === "teen")))) {
      flush();
      const at = items.length - 1;
      const n = items[at];
      if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= PLACED_MAX) placed.add(at);
      else unreadable = true;
      i += 1;
      continue;
    }
    if (changes(token)) {
      if (linked(i)) unreadable = true;
      continue;
    }
    if (PLACE.test(token) && (afterNumber || last !== null)) {
      flush();
      const at = items.length - 1;
      const n = items[at];
      if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= PLACED_MAX) placed.add(at);
      else unreadable = true;
      continue;
    }
    if ((token === "in" || token === "for") && next === "the" && (PLACE.test(tokens[i + 2] ?? "") || bigPlaceAt(tokens, i + 2)) && (afterNumber || last !== null)) {
      flush();
      const at = items.length - 1;
      const n = items[at];
      if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= PLACED_MAX) placed.add(at);
      i += bigPlaceAt(tokens, i + 2) ? 3 : 2;
      continue;
    }
    if (token === "to" && next === "the" && (afterNumber || last !== null)) {
      if (bigPlaceAt(tokens, i + 2)) i += 3;
      else if (!TO_THE_PLACE.test(tokens[i + 2] ?? "")) unreadable = true;
      continue;
    }
    if (FILLER.test(token)) continue;
    if (RESULT.test(token)) {
      flush();
      afterNumber = negative = inOperation = false;
      continue;
    }
    if (OPERATION.test(token) && (afterNumber || last !== null)) {
      flush();
      afterNumber = false;
      inOperation = true;
      continue;
    }
    if (/^[\d.]/.test(token)) {
      flush();
      pointedAt = POINTER.test(tokens[i - 1] ?? "");
      push(Number(token.replace(/,/g, "")));
      continue;
    }
    if (token === "-" || token === "minus" || token === "dash" || token === "negative") {
      flush();
      negative = token === "negative" || !afterNumber;
      if (!negative) inOperation = true;
      afterNumber = false;
      continue;
    }
    if (token === "/" || token === "over") {
      mark("bar");
      continue;
    }
    if (token === MIX_MARK) {
      mark("mix");
      continue;
    }
    if (token === CLOCK_MARK) {
      mark("clock");
      continue;
    }
    if ((token === "r" || token === "remainder") && (afterNumber || last !== null)) {
      mark("rem");
      continue;
    }
    if (token === "point" && kindOf(next) === "unit") {
      last ??= "unit";
      while (kindOf(tokens[i + 1] ?? "") === "unit") decimals += String(wordValue(tokens[++i])!);
      if (/^\d/.test(tokens[i + 1] ?? "") || kindOf(tokens[i + 1] ?? "") !== null) unreadable = true;
      flush();
      continue;
    }
    if (token === "point" && (numberNext || afterNumber || last !== null)) {
      unreadable = true;
      continue;
    }
    if (token === "and" && (last === "hundred" || last === "thousand") && kindOf(tokens[i + 1] ?? "") !== null) continue;
    if (token === "and" && (afterNumber || last !== null)) {
      flush();
      afterNumber = false;
      inOperation = true;
      continue;
    }
    const kind = kindOf(token);
    if (kind === null) {
      flush();
      afterNumber = false;
      continue;
    }
    if (startsNewNumber(last, kind)) flush();
    if (last === null) pointedAt = POINTER.test(tokens[i - 1] ?? "") || (/^(?:an?|carry|carried)$/.test(tokens[i - 1] ?? "") && (token === "ten" || token === "one"));
    switch (kind) {
      case "unit":
      case "teen":
      case "ten":
        current += wordValue(token)!;
        break;
      case "hundred":
        current = (last === null ? 1 : current) * 100;
        break;
      case "thousand":
        total += (last === null ? 1 : current) * 1000;
        current = 0;
        break;
    }
    last = kind;
  }
  flush();

  const values: AnswerValue[] = [];
  let lastInOperation = false;
  const notAnswer: boolean[] = [];
  const operand: boolean[] = [];
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (typeof item !== "number") continue;
    const [between, after] = [items[i + 1], items[i + 2]];
    lastInOperation = operands.get(i) ?? false;
    notAnswer.push(placed.has(i) || named.has(i));
    operand.push(lastInOperation);
    const [n, bar, d] = [items[i + 2], items[i + 3], items[i + 4]];
    if (between === "mix" && whole(item) && item >= 1 && whole(n) && bar === "bar" && whole(d) && n >= 1 && n < d) {
      values.push({ type: "mixed", whole: item, numerator: n, denominator: d });
      i += 4;
    } else if (between === "bar" && whole(item) && whole(after) && after > 0) {
      values.push({ type: "fraction", numerator: item, denominator: after });
      i += 2;
    } else if (between === "rem" && whole(item) && whole(after) && item >= 0 && after >= 0) {
      values.push({ type: "remainder", quotient: item, remainder: after });
      i += 2;
    } else if (between === "clock" && whole(item) && whole(after) && item >= 1 && item <= 12 && after >= 0 && after <= 59) {
      values.push({ type: "time", hours: item, minutes: after, period: null });
      i += 2;
    } else {
      values.push({ type: "number", value: item });
    }
  }
  return { values, unreadable, lastInOperation, notAnswer, operand };
}

export const valuesIn = (text: string, options?: ReadOptions): AnswerValue[] => readNumbers(prepared(text, options)).values;

export interface ReadOptions {
  fractions?: boolean;
  known?: number[];
  operands?: boolean;
  carries?: number[];
  saidBefore?: number[];
  stepForms?: number[];
  times?: boolean;
  multiples?: number[];
  remainders?: boolean;
}

const prepared = (text: string, options?: ReadOptions) => {
  const timed = options?.times ? writtenTimes(text, CLOCK_MARK) : options?.remainders ? writtenRemainders(text) : text;
  return options?.fractions ? writtenFractions(timed.replace(POINTING_ONE, "$1").replace(WHOLES_AND, " and "), options).replace(MIXED, `$1${MIX_MARK}$2/$3`) : timed;
};
const POINTING_ONE = /\b(that|this)\s+one\b(?=\s*(?:[.,;:!?\n]|$))/gi;
const WHOLES_AND = /(?<=[a-z\d]) wholes?,? and (?=(?:(?:a|an|[a-z]+|[a-z]+[ -][a-z]+|\d+) (?:hal(?:f|ves)|quarters?|[a-z]+(?:th|rd)s?)|\d+ ?\/ ?\d+)\b)/gi;

type AnswerParts = { read: AnswerRead; sureApart: boolean };
const FLAG_OPTIONS = ["fractions", "operands", "times", "remainders"] as const;
const LIST_OPTIONS = ["known", "carries", "saidBefore", "multiples", "stepForms"] as const;
const OPTION_NAMES = new Set<string>([...FLAG_OPTIONS, ...LIST_OPTIONS]);
function readKey(text: unknown, options: unknown): string | null {
  if (typeof text !== "string") return null;
  if (options === undefined) return `${text}\u0000`;
  if (options === null || typeof options !== "object" || Object.getPrototypeOf(options) !== Object.prototype) return null;
  for (const name of Reflect.ownKeys(options)) {
    if (typeof name !== "string" || !OPTION_NAMES.has(name) || !("value" in Object.getOwnPropertyDescriptor(options, name)!)) return null;
  }
  const o = options as Record<string, unknown>;
  let key = `${text}\u0000`;
  for (const name of FLAG_OPTIONS) {
    const v = o[name];
    if (v === undefined) key += "\u0001u";
    else if (typeof v === "boolean") key += v ? "\u0001t" : "\u0001f";
    else return null;
  }
  for (const name of LIST_OPTIONS) {
    const v = o[name];
    if (v === undefined) { key += "\u0002u"; continue; }
    if (!Array.isArray(v)) return null;
    key += "\u0002l";
    for (let i = 0; i < v.length; i++) {
      if (!(i in v) || typeof v[i] !== "number") return null;
      key += `${Object.is(v[i], -0) ? "-0" : String(v[i])},`;
    }
  }
  return key;
}
const copyValue = (v: AnswerValue): AnswerValue => (v.type === "compound" ? { ...v, parts: v.parts.map((p) => ({ ...p })) } : { ...v });
const copyNumbers = (r: NumbersRead): NumbersRead =>
  ({ values: r.values.map(copyValue), unreadable: r.unreadable, lastInOperation: r.lastInOperation, notAnswer: [...r.notAnswer], operand: [...r.operand] });
function copyAnswerParts(p: AnswerParts): AnswerParts {
  const kept = p.read.kept.map(copyValue);
  const outside = p.read.outside === p.read.kept ? kept : p.read.outside.map(copyValue);
  return { read: { kept, final: p.read.final === null ? null : copyValue(p.read.final), choice: p.read.choice, sure: p.read.sure, outside }, sureApart: p.sureApart };
}

const DENOMINATORS = new Map<string, { value: number; plural: boolean }>();
for (const [one, many, value] of [
  ["half", "halves", 2], ["third", "thirds", 3], ["quarter", "quarters", 4], ["fourth", "fourths", 4], ["fifth", "fifths", 5],
  ["sixth", "sixths", 6], ["seventh", "sevenths", 7], ["eighth", "eighths", 8], ["ninth", "ninths", 9], ["tenth", "tenths", 10],
  ["eleventh", "elevenths", 11], ["twelfth", "twelfths", 12], ["thirteenth", "thirteenths", 13], ["fourteenth", "fourteenths", 14],
  ["fifteenth", "fifteenths", 15], ["sixteenth", "sixteenths", 16], ["seventeenth", "seventeenths", 17], ["eighteenth", "eighteenths", 18],
  ["nineteenth", "nineteenths", 19], ["twentieth", "twentieths", 20], ["thirtieth", "thirtieths", 30], ["fortieth", "fortieths", 40],
  ["fiftieth", "fiftieths", 50], ["sixtieth", "sixtieths", 60], ["seventieth", "seventieths", 70], ["eightieth", "eightieths", 80],
  ["ninetieth", "ninetieths", 90], ["hundredth", "hundredths", 100],
] as const) {
  DENOMINATORS.set(one, { value, plural: false });
  DENOMINATORS.set(many, { value, plural: true });
}
const AFTER_ONE = /^(?:[.,!?;:\n+=×÷-]|of|and|or|is|plus|minus|so|equals|then|right)$/;

const stepForm = (options: ReadOptions | undefined, ...form: number[]) =>
  (options?.stepForms ?? []).some((_, i, all) => i % 3 === 0 && form.every((n, k) => all[i + k] === n));

export function writtenFractions(text: string, options?: ReadOptions): string {
  const low = plainMinus(text).toLowerCase().replace(/([a-z])-(?=[a-z])/g, "$1 ");
  if (low.length !== text.length) return UNREAD_MARK;
  const words = [...low.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+|[a-z]+|\S|\n/g)]
    .map((m) => ({ t: m[0], at: m.index, end: m.index + m[0].length }));
  type Span = { from: number; to: number; text: string; anchor: number };
  const spans: Span[] = [];
  const adjacent = (a: number, b: number) => a >= 0 && b < words.length && /^[ \t]*$/.test(low.slice(words[a].end, words[b].at));
  const numeric = (i: number) => i >= 0 && i < words.length && (/^(?:\d|\.\d)/.test(words[i].t) || kindOf(words[i].t) !== null);
  const integer = (at: number, direction: -1 | 1) => {
    if (at < 0 || at >= words.length) return null;
    let from = at;
    let to = at;
    if (kindOf(words[at].t) !== null) {
      while (direction < 0 && from > 0 && kindOf(words[from - 1].t) !== null && adjacent(from - 1, from)) from -= 1;
      while (direction > 0 && to + 1 < words.length && kindOf(words[to + 1].t) !== null && adjacent(to, to + 1)) to += 1;
    } else if (!/^\d+$/.test(words[at].t)) return null;
    const read = readNumbers(low.slice(words[from].at, words[to].end));
    const v = read.values[0];
    return !read.unreadable && read.values.length === 1 && v.type === "number" && Number.isSafeInteger(v.value) && v.value >= 0
      ? { from, to, value: v.value } : null;
  };
  const invalid = (at: number) => spans.push({ from: at, to: at, text: UNREAD_MARK, anchor: at });
  for (let k = 0; k < words.length; k++) {
    const token = words[k].t;
    const bar = token === "/" || token === "over";
    const den = DENOMINATORS.get(token);
    if (!bar && !den) continue;
    const article = den && !den.plural && /^(?:a|an)$/.test(words[k - 1]?.t ?? "");
    const n = article ? { from: k - 1, to: k - 1, value: 1 } : integer(k - 1, -1);
    const d = bar ? integer(k + 1, 1) : { from: k, to: k, value: den!.value };
    if (!bar && !n) {
      const method = den!.plural && /(?:^|[.!?;\n])\s*i\s+used\s+$/.test(low.slice(0, words[k].at)) &&
        /^\s*(?:[.!?;\n]|$)/.test(low.slice(words[k].end));
      if (method) spans.push({ from: k, to: k, text: "", anchor: k });
      else if (den!.plural) invalid(k);
      continue;
    }
    const following = k + 1 < words.length ? low.slice(words[k + 1].at) : "";
    const explanation = EXPLANATION.exec(following);
    const explains = explanation !== null && /^[’']?$/.test(following.slice(0, explanation.index));
    if (den && !den.plural && !(k + 1 >= words.length || AFTER_ONE.test(words[k + 1].t) || explains || (options?.operands && numeric(k + 1)))) continue;
    if (!n || !d || !adjacent(n.to, k) || (bar && !adjacent(k, d.from)) || d.value === 0 ||
        (den && (n.value === 1) === den.plural)) {
      invalid(k);
      continue;
    }
    let from = n.from;
    const to = d.to;
    let value = `${n.value}/${d.value}`;
    const and = words[from - 1]?.t === "and" && adjacent(from - 1, from);
    const typedMixed = bar && token === "/" && /^\d+$/.test(words[n.from].t) &&
      /^\d+$/.test(words[from - 1]?.t ?? "") && low.slice(words[from - 1].end, words[from].at) === " ";
    if (and || typedMixed) {
      const w = integer(from - (and ? 2 : 1), -1);
      if (!w || !adjacent(w.to, from - (and ? 1 : 0)) || w.value < 1 || n.value < 1 || (n.value >= d.value && !stepForm(options, w.value, n.value, d.value)) ||
          /^(?:hundred|thousand)$/.test(words[w.to].t)) {
        invalid(k);
        continue;
      }
      from = w.from;
      value = `${w.value}${n.value >= d.value ? "," : ""} ${value}`;
    }
    const joins = (i: number) => /^(?:and|point|minus|negative|dash|over|\/|[+\-])$/.test(words[i]?.t ?? "") || numeric(i);
    const before = from - 1;
    const after = to + 1;
    const attachedBefore = before >= 0 && adjacent(before, from) && joins(before) && !(options?.operands && /^[+\-]$/.test(words[before].t) && before > 0);
    const attachedAfter = after < words.length && adjacent(to, after) && ((numeric(after) && !options?.operands) || /^(?:and|over|\/)$/.test(words[after].t) || DENOMINATORS.has(words[after].t));
    if (attachedBefore || attachedAfter) invalid(k);
    else spans.push({ from, to, text: value, anchor: k });
  }
  const fractionStarts = new Set(spans.filter((span) => span.text && span.text !== UNREAD_MARK).map((span) => words[span.from].at));
  const corrections = correctionRuns(low, (at) => fractionStarts.has(at)).filter((run) => run.clean);
  const expressionBoundary = (at: number) => {
    const word = words[at];
    return (options?.operands && /^(?:minus|-)$/i.test(word.t)) || /^[.!?;:\n]$/.test(word.t) || RESULT.test(word.t) || OPERATION.test(word.t) || EXPLANATION.test(word.t) ||
      /^(?:so|then)$/.test(word.t) || corrections.some((run) => word.at >= run.index && word.end <= run.end);
  };
  const recognizedNumbers = new Set(spans.filter(span => span.text && span.text !== UNREAD_MARK).flatMap(span =>
    Array.from({ length: span.to - span.from + 1 }, (_, i) => span.from + i)));
  for (const span of spans) {
    if (!span.text || span.text === UNREAD_MARK) continue;
    let expressionFrom = span.from;
    let expressionTo = span.to;
    while (expressionFrom > 0 && !expressionBoundary(expressionFrom - 1)) expressionFrom -= 1;
    while (expressionTo + 1 < words.length && !expressionBoundary(expressionTo + 1)) expressionTo += 1;
    const unconsumedNumber = words.slice(expressionFrom, expressionTo + 1)
      .some((_word, i) => { const at = expressionFrom + i; return (at < span.from || at > span.to) && numeric(at) && !(options?.operands && recognizedNumbers.has(at)); });
    const expression = words.slice(expressionFrom, expressionTo + 1);
    const ofPhrase = expression.some((w) => w.t === "of");
    const signed = expression.some((w) => /^(?:minus|negative|dash|[+\-])$/.test(w.t));
    const operand = [expressionFrom - 1, expressionTo + 1]
      .some((at) => at >= 0 && at < words.length && OPERATION.test(words[at].t));
    const signAt = expressionFrom - 1;
    const unary = options?.operands && signAt >= 0 && /^(?:minus|[+\-])$/.test(words[signAt].t) &&
      readNumbers(low.slice(0, words[signAt].at)).values.length === 0;
    if (unconsumedNumber || ofPhrase || signed || unary || (!options?.operands && operand)) {
      span.from = span.to = span.anchor;
      span.text = UNREAD_MARK;
    }
  }
  spans.sort((a, b) => a.from - b.from);
  let out = "";
  let from = 0;
  for (const span of spans) {
    const start = words[span.from].at;
    if (start < from) { out += UNREAD_MARK; continue; }
    out += text.slice(from, start) + span.text;
    from = words[span.to].end;
  }
  return out + text.slice(from);
}

const CORRECTION = /\b(?:no|wait|i mean|actually|oops)\b/gi;
const TAKE_BACK_FILLER = /^(?:[\s,.!?…:;-]|\b(?:no|wait|i mean|actually|oops|um+|uh+|it's|its|it is|it was|i got|i get|i think|i think it's|the answer is|it should be|that's|thats|that is)\b)*/i;

const NUMBER_LEAD = /^(?:point|minus|negative|a|an|one|half)$/i;

interface CorrectionRun { index: number; end: number; clean: boolean; numberNext?: boolean }

function correctionRuns(text: string, numberStartsAt?: (at: number) => boolean): CorrectionRun[] {
  const runs: CorrectionRun[] = [];
  for (const m of text.matchAll(CORRECTION)) {
    const index = m.index ?? 0;
    const end = index + m[0].length;
    const last = runs[runs.length - 1];
    if (last && /^[\s,.!?…:;-]*$/.test(text.slice(last.end, index))) {
      last.end = end;
      continue;
    }
    runs.push({ index, end, clean: false });
  }
  for (const r of runs) {
    const after = text.slice(r.end);
    const filler = (TAKE_BACK_FILLER.exec(after)?.[0] ?? "").length;
    const words = after.slice(filler).split(/\s+/);
    const lead = NUMBER_LEAD.test(words[0] ?? "") ? words.slice(0, 3).join(" ") : words[0] ?? "";
    const read = readNumbers(lead);
    const numberFollows = read.values.length > 0 || read.unreadable || numberStartsAt?.(r.end + filler) === true;
    const clauseStart = /(?:^|[,.!?…;:-])\s*(?:(?:oh|ah|oops|um+|uh+|hmm+|okay|ok)[\s,.!?…]*)?$/i.test(text.slice(0, r.index));
    const alone = /^\s*(?:[,.!?…;:-]|$)/.test(after);
    const bareNo = /^no$/i.test(text.slice(r.index, r.end).trim()) && !/^\s*[,.!?…;:-]/.test(after);
    r.clean = clauseStart && (alone || (numberFollows && !bareNo));
    r.numberNext = numberFollows;
  }
  return runs;
}

const takeBacks = (text: string) => correctionRuns(text);

const NEGATIVE = /\b(?:not|never|wrong|nope|nah|false|untrue|doubt|doubts|withdraw|withdrawn|retract|incorrect|mistake|mistaken|reject|rejected|ruled|scratch|forget|ignore|undo|cancel|dont|doesnt|didnt|isnt|wasnt|arent|werent|cant|wont|couldnt|shouldnt|aint)\b|\w+n['’]t\b|\b(?:take|taking|took|takes) (?:that|it|this|my answer|it all)? ?back\b|\b(?:erase|erased|delete|deleted|rub out|cross out|crossed out|start over|redo|different answer)\b|\b(?:change|changed|changing) (?:my|the) answer\b|\b(?:changed?|changing) my mind\b|\bnever ?mind\b/i;
const POINTS_BACK = /\b(?:wrong|nope|nah|false|untrue|doubts?|withdraw|withdrawn|retract|incorrect|mistake|mistaken|reject|rejected|ruled|scratch|forget|ignore|undo|cancel)\b|\b(?:take|taking|took|takes) (?:that|it|this|my answer|it all)? ?back\b|\b(?:erase|erased|delete|deleted|rub out|cross out|crossed out|start over|redo|different answer)\b|\b(?:change|changed|changing) (?:my|the) answer\b|\b(?:changed?|changing) my mind\b|\bnever ?mind\b|\b(?:that|it|this|those|these|mine|answer)(?:['’]?s| is| was| are| were)?\s+(?:not|never)\b|\b(?:that|it|this|those|these|mine|answer)\s+(?:isn['’]?t|wasn['’]?t|aren['’]?t|weren['’]?t)\b|\b(?:isn['’]?t|wasn['’]?t|aren['’]?t|not|never)\s+(?:right|correct|true|it|the answer|that|so)\b|\b(?:don['’]?t|do not|didn['’]?t|did not)\s+(?:think|believe|mean|want)\b|^[\s\W]*(?:not|never)(?:\s+(?:really|quite|at all))?[\s\W]*$/i;
const CLAUSE_END = /(?<=[.!?…])\s+|;|\bbut\b|,\s*so\b/i;

function withoutNegated(text: string): { text: string; taken: boolean } {
  if (!NEGATIVE.test(text)) return { text, taken: false };
  const kept: { line: number; clause: string }[] = [];
  let taken = false;
  let runsOn = false;
  const holds = (x: string) => { const r = readNumbers(x); return r.values.length > 0 || r.unreadable; };
  turnLines(text).forEach((line, n) => {
    const clauses = line.split(CLAUSE_END);
    clauses.forEach((clause, i) => {
      if (!NEGATIVE.test(clause) && !(i === 0 && runsOn)) {
        kept.push({ line: n, clause });
        return;
      }
      if (holds(clause)) {
        taken = true;
        const rejected = readNumbers(clause).values.map((v) => JSON.stringify(v));
        for (let k = kept.length - 1; k >= 0; k--) if (readNumbers(kept[k].clause).values.some((v) => rejected.includes(JSON.stringify(v)))) kept.splice(k, 1);
      }
      if (POINTS_BACK.test(clause.replace(/’/g, "'")) && kept.some((x) => holds(x.clause))) {
        taken = true;
        kept.length = 0;
      }
    });
    runsOn = !/[.!?…]\s*$/.test(line) && NEGATIVE.test(clauses[clauses.length - 1]);
  });
  const lines = new Map<number, string[]>();
  for (const k of kept) lines.set(k.line, [...(lines.get(k.line) ?? []), k.clause]);
  return { text: [...lines.values()].map((x) => x.join(" ; ")).join("\n"), taken };
}

const DOUBT = /\b(?:maybe|perhaps|probably|possibly|guess|guessing|unsure|or something|or so|ish|dunno|idk|kinda|sorta)\b|\?|(?:^|[.!;,])\s*is\s+it\s+/i;

const turnLines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");

const runsOn = (lines: string[], first: number) => (first > 0 && !/[.!?]\s*$/.test(lines[first - 1]) ? first - 1 : first);

const negativeNearAnswer = (text: string) => {
  const lines = turnLines(text);
  const first = lines.findIndex((line) => { const r = readNumbers(line); return r.values.length > 0 || r.unreadable; });
  return first >= 0 && lines.slice(runsOn(lines, first)).some((line) => NEGATIVE.test(line));
};

const doubtNearAnswer = (text: string) => {
  const lines = turnLines(text);
  const first = lines.findIndex((line) => { const r = readNumbers(line); return r.values.length > 0 || r.unreadable; });
  return first >= 0 && lines.slice(runsOn(lines, first)).some((line) => DOUBT.test(line));
};

const unclearCorrection = (text: string) => correctionRuns(text).some((r) => {
  if (r.clean) return false;
  if (r.numberNext) return true;
  const before = readNumbers(text.slice(0, r.index));
  return before.values.length > 0 || before.unreadable;
});

function splitTakeBacks(text: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (const t of takeBacks(text)) {
    parts.push(text.slice(from, t.index));
    from = t.end;
  }
  parts.push(text.slice(from));
  return parts;
}

export function committedText(text: string): string {
  const parts = splitTakeBacks(text);
  return parts[parts.length - 1];
}

const CORRECTED_VALUE = new RegExp(`${TAKE_BACK_FILLER.source}(?:i (?:wrote|put)\\s+)?(\\d+)(?=\\s*(?:[,.;!]|$|(?:and|so|instead)\\b))`, "i");

export function correctedText(text: string): string | null {
  let corrected = false;
  const out = splitTakeBacks(text).reduce((said, part) => {
    const m = CORRECTED_VALUE.exec(part);
    corrected = m !== null && /\d/.test(said);
    return m && corrected ? said.replace(/\d+(?=\D*$)/, m[1]) + part.slice(m[0].length) : part;
  });
  return corrected ? out : null;
}

const EXPLANATION = /\b(?:because|since|cause|cuz|coz)\b/i;

export function withoutExplanations(text: string): string {
  return text.split("\n").map((line) => {
    let out = "";
    let rest = line;
    for (let m = EXPLANATION.exec(rest); m; m = EXPLANATION.exec(rest)) {
      out += rest.slice(0, m.index);
      rest = rest.slice(m.index + m[0].length);
      const correction = takeBacks(rest)[0];
      if (!correction) return out;
      rest = rest.slice(correction.index);
    }
    return out + rest;
  }).join("\n");
}

function isWorking(clause: string): boolean {
  const r = readNumbers(clause);
  if (r.unreadable || r.values.length < 2 || !r.operand.some(Boolean) || ANSWER_WORD.test(clause)) return false;
  if (r.values.some((v) => v.type !== "number")) return false;
  const xs = r.values.map((v) => (v as { value: number }).value);
  if (r.operand[xs.length - 1]) return true;
  const kinds = [WORK_ADD.test(clause), WORK_SUBTRACT.test(clause), WORK_MULTIPLY.test(clause)];
  if (kinds.filter(Boolean).length !== 1) return false;
  const before = xs.slice(0, -1);
  const last = xs[xs.length - 1];
  const result = kinds[0] ? before.reduce((a, b) => a + b, 0)
    : kinds[1] ? before.slice(1).reduce((a, b) => a - b, before[0])
    : before.reduce((a, b) => a * b, 1);
  return last === result;
}
const WORK_ADD = /\b(?:plus|and|add|added|adding|adds)\b|\+/i;
const WORK_SUBTRACT = /\b(?:minus|take away|takeaway|subtract|subtracted|subtracting)\b|[−-]\s*\d/i;
const WORK_MULTIPLY = /\b(?:times|multiplied|multiply)\b|[×*]/i;
const ANSWER_WORD = /\b(?:answer|final|got|get|gets|total|equals? to)\b/i;

function workingSplit(text: string): { kept: string; dropped: string[] } {
  const keep = answerClauses();
  const dropped: string[] = [];
  const kept = text.split("\n").map((line) => line.split(/(?<=[.!?…,;:])\s+/).filter((clause) => {
    if (!holdsAnswer(clause) || keep(clause)) return true;
    dropped.push(clause);
    return false;
  }).join(" ")).join("\n");
  return { kept, dropped };
}

function workingResult(clause: string): number | null {
  const r = readNumbers(clause);
  if (r.values.some((v) => v.type !== "number")) return null;
  const xs = r.values.map((v) => (v as { value: number }).value);
  const kinds = [WORK_ADD.test(clause), WORK_SUBTRACT.test(clause), WORK_MULTIPLY.test(clause)];
  if (kinds.filter(Boolean).length !== 1 || xs.length < 2) return null;
  if (!r.operand[xs.length - 1]) return xs[xs.length - 1];
  return kinds[0] ? xs.reduce((a, b) => a + b, 0) : kinds[1] ? xs.slice(1).reduce((a, b) => a - b, xs[0]) : xs.reduce((a, b) => a * b, 1);
}

function workingHidesAnswer(dropped: string[], final: AnswerValue | null, known: number[]): boolean {
  return dropped.some((clause) => {
    if (/\b(?:wrote|write|put)\b/i.test(clause)) return true;
    const r = readNumbers(clause);
    const plain = !r.unreadable && r.values.every((v) => v.type === "number" && ((Number.isInteger(v.value) && v.value >= 0 && v.value <= 9) || known.includes(v.value)));
    if (plain) return false;
    const made = workingResult(clause);
    return !(final?.type === "number" && made !== null && made === final.value);
  });
}

export function falseEquationResults(text: string, options?: ReadOptions): AnswerValue[] {
  const out: AnswerValue[] = [];
  const tokens = numberTokens(retainedText(text, options));
  tokens.forEach((t, i) => {
    if (t.kind !== "result") return;
    const after = tokens[i + 1];
    if (!after || after.kind !== "number") return;
    const chain: number[] = [];
    let op: "add" | "subtract" | "multiply" | null = null;
    let j = i - 1;
    while (j >= 0 && tokens[j].kind === "number") {
      chain.unshift((tokens[j] as { value: number }).value);
      const before = tokens[j - 1];
      if (!before || before.kind !== "op") break;
      if (op !== null && op !== before.op) return;
      op = before.op;
      j -= 2;
    }
    if (op === null || chain.length < 2) return;
    const truth = op === "add" ? chain.reduce((x, y) => x + y, 0) : op === "subtract" ? chain.slice(1).reduce((x, y) => x - y, chain[0]) : chain.reduce((x, y) => x * y, 1);
    if (after.value !== truth) out.push({ type: "number", value: after.value });
  });
  return out;
}

type NumberToken = { kind: "number"; value: number } | { kind: "op"; op: "add" | "subtract" | "multiply" } | { kind: "result" } | { kind: "word" };
const OP_WORDS: Record<string, "add" | "subtract" | "multiply"> = { plus: "add", "+": "add", and: "add", minus: "subtract", "−": "subtract", "-": "subtract", times: "multiply", "×": "multiply", x: "multiply" };
const RESULT_WORDS = new Set(["is", "are", "equals", "equal", "make", "makes", "gives", "give", "="]);

function numberTokens(text: string): NumberToken[] {
  const words = text.toLowerCase().replace(/[’]/g, "'")
    .replace(/\b(?:is|are)\s+equal\s+to\b|\bequals?\s+to\b/g, " equals ")
    .replace(/\badded\s+to\b/g, " plus ")
    .replace(/(\d)\s*([+=×−])\s*/g, "$1 $2 ").replace(/([+=×−])\s*(\d)/g, "$1 $2")
    .replace(/(?<=[a-z])-(?=[a-z])/g, " ").split(/[^a-z0-9+=×−'.-]+/).filter(Boolean).map((w) => w.replace(/[.']+$/, ""));
  const out: NumberToken[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^\d+$/.test(w)) { out.push({ kind: "number", value: Number(w) }); continue; }
    const v = wordValue(w);
    if (/^(?:ten|tens|one|ones|hundred|hundreds)$/.test(w) && out.at(-1)?.kind === "number") { out.push({ kind: "word" }); continue; }
    if (v !== null) {
      const next = words[i + 1] !== undefined ? wordValue(words[i + 1]) : null;
      if (kindOf(w) === "ten" && next !== null && next < 10) { out.push({ kind: "number", value: v + next }); i++; continue; }
      out.push({ kind: "number", value: v });
      continue;
    }
    if (w === "take" && words[i + 1] === "away") { out.push({ kind: "op", op: "subtract" }); i++; continue; }
    if (OP_WORDS[w]) { out.push({ kind: "op", op: OP_WORDS[w] }); continue; }
    if (RESULT_WORDS.has(w)) { out.push({ kind: "result" }); continue; }
    out.push({ kind: "word" });
  }
  return out;
}

const SENTENCE_END = /[.!?]+(?=\s|$)|[;\n]+/;

export function retainedText(said: string, options?: ReadOptions): string {
  return withoutNegated(committedText(prepared(said, options))).text;
}

export function numberSentences(said: string, options?: ReadOptions): string[] {
  return retainedText(said, options).split(SENTENCE_END).filter((x) => { const r = readNumbers(x); return r.values.length > 0 || r.unreadable; });
}

function answerClauses(): (clause: string) => boolean {
  let seen = false;
  return (clause) => {
    if (isWorking(clause)) return !seen;
    seen = true;
    return true;
  };
}

export interface AnswerRead {
  kept: AnswerValue[];
  final: AnswerValue | null;
  choice: boolean;
  outside: AnswerValue[];
  sure: boolean;
}

const ANSWER_WORDS = new Set([
  "i", "i'm", "im", "got", "get", "gets", "it", "it's", "its", "is", "was", "the", "answer", "my", "so", "then", "and",
  "that's", "thats", "that", "makes", "make", "equals", "equal", "to", "gives", "oh", "ok", "okay", "well", "yes", "yeah",
  "yep", "now", "think", "all", "together", "total", "in", "for", "final", "sum", "have", "has",
  "are", "there", "here", "wrote", "write", "down", "done", "a", "an", "of", "on", "one", "mean", "meant", "groups", "group",
  "rows", "row", "lots", "sets", "set", "each", "left", "over", "remainder", "r", "whole", "number", "altogether", "but",
  "said", "just", "really", "actually", "wait", "no", "point", "zero",
  "paper", "page", "board", "sheet", "notebook", "finished", "thanks", "yay", "hooray", "woohoo", "yippee", "maya",
  "sure", "already",
]);
const MATH_WORDS = new Set([
  "added", "carried", "carry", "counted", "count", "took", "borrowed", "regrouped", "regroup", "used", "did", "worked",
  "out", "first", "next", "last", "lined", "up", "put", "made", "split", "broke", "apart", "doubled", "halved", "subtracted",
  "multiplied", "divided", "shared", "grouped", "drew", "dots", "blocks", "fingers", "line", "head", "with", "from", "by",
  "me", "them", "they", "these", "those", "this", "column", "columns", "top", "bottom", "under", "above", "extra", "more",
  "less", "other", "both", "times", "again", "too", "also", "checked", "check", "know", "knew", "remember", "remembered",
  "away", "fine", "alright", "carrying", "adding", "regrouping", "borrowing", "counting", "subtracting", "multiplying", "dividing",
]);
const UNIT_WORD = /^(?:mm|cm|dm|m|km|g|kg|mg|ml|l|(?:milli|centi|deci|kilo)?(?:metre|meter|gram|litre|liter)s?|metres?|meters?|grams?|litres?|liters?|dollars?|cents?|seconds?|minutes?|hours?|days?|weeks?|months?|years?|o'clock|am|pm|a\.m\.|p\.m\.|degrees?|percent|\$|¢|%)$/i;

function plainClause(clause: string): boolean {
  const words = clause.toLowerCase().replace(/\bthank you\b/g, "thanks").replace(/[’]/g, "'").replace(/[^\w'$¢%.+×÷=\/-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  return words.every((w) => {
    const bare = w.replace(/^[.'-]+|[.'-]+$/g, "");
    if (!bare) return true;
    if (ANSWER_WORDS.has(bare) || MATH_WORDS.has(bare) || UNIT_WORD.test(bare) || PLACE.test(bare) || OPERATION.test(bare) || RESULT.test(bare) || FILLER.test(bare) || LINK.test(bare) || changes(bare)) return true;
    const read = readNumbers(bare);
    return read.values.length > 0 || read.unreadable;
  });
}

function committedFinal(text: string): boolean {
  const lines = turnLines(text);
  const keep = answerClauses();
  let at = -1;
  let inLine = -1;
  lines.forEach((line, n) => line.split(/[.!?]+/).forEach((sentence, i) => {
    for (const clause of sentence.split(/[,;:]+/)) if (holdsAnswer(clause) && keep(clause)) { at = n; inLine = i; }
  }));
  if (at < 0) return false;
  const before = at > 0 && !/[.!?]\s*$/.test(lines[at - 1]) ? `${lines[at - 1]}: ` : "";
  const sentences = `${before}${lines[at]}`.split(/[.!?]+/);
  const last = inLine + before.split(/[.!?]+/).length - 1;
  const later = lines.slice(at + 1).join(". ").split(/[.!?]+/);
  return [...sentences.slice(last), ...later].every((x) => x.split(/[,;:]+/).every(plainClause));
}

function plainExplanations(text: string): boolean {
  return turnLines(text).every((line) => {
    const m = EXPLANATION.exec(line);
    if (!m) return true;
    return line.slice(m.index + m[0].length).split(/[.!?,;:]+/).every((c) => plainClause(c.replace(EXPLANATION_ALL, " ")));
  });
}
const EXPLANATION_ALL = /\b(?:because|since|cause|cuz|coz)\b/gi;

export function readAnswer(said: string, options?: ReadOptions): AnswerRead {
  return readAnswerParts(said, options).read;
}

function readAnswerParts(said: string, options?: ReadOptions): AnswerParts {
  const reuse = reuseInUse();
  const key = reuse ? readKey(said, options) : null;
  return reuse && key !== null ? reuseRead(reuse.answers, key, () => readAnswerPartsNow(said, options), copyAnswerParts) : readAnswerPartsNow(said, options);
}

const COUNTING = new Set(["and", "then", "um", "uh", "umm", "hmm", "oh", "okay", "ok", "the", "multiples", "of", "are", "go", "goes", "it", "i", "have", "got", "counted", "by", "hundred"]);

export function countsMultiples(text: string, of: readonly number[] = []): boolean {
  if (of.length === 0 || text.includes("?")) return false;
  const words = text.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  if (!words.every((w) => /^\d/.test(w) || kindOf(w) !== null || COUNTING.has(w))) return false;
  const { values, unreadable } = readNumbers(text.replace(/ ?,? (?:and|then)(?: then)? /gi, ", "));
  const all = values.flatMap((v) => (v.type === "number" ? [v.value] : []));
  if (unreadable || all.length !== values.length) return false;
  const big = Math.max(...of);
  return of.some((n) => {
    const ns = /\bof\b|\bby\b/.test(text.toLowerCase()) && all[0] === n && all[1] === n ? all.slice(1) : all;
    if (ns.length < 2 || ns[0] % n !== 0 || !ns.every((v, i) => i === 0 || v === ns[i - 1] + n)) return false;
    return !(ns.at(-1) === 2 * big && of.some((m) => (2 * big) % m !== 0));
  });
}

function readAnswerPartsNow(said: string, options?: ReadOptions): AnswerParts {
  const text = prepared(withoutSource(said), options);
  const committed = committedText(text);
  if (offersChoice(committed)) return { read: { kept: [], final: null, choice: true, sure: false, outside: [] }, sureApart: false };
  const stated = withoutNegated(committed).text;
  const all = readNumbers(stated);
  const reasonless = withoutExplanations(stated);
  const answer = readNumbers(reasonless);
  const unclear = unclearCorrection(text);
  const working = workingSplit(reasonless);
  const final = unclear || answer.unreadable || countsMultiples(stated, options?.multiples) ? null : finalOf(readNumbers(working.kept));
  const kept = unclear ? [] : all.unreadable ? answer.values : all.values;
  const sureApart = !unclear && !workingHidesAnswer(working.dropped, final, options?.known ?? []) && !negativeNearAnswer(text) && (!options?.fractions || !answer.unreadable) && !doubtNearAnswer(text) && committedFinal(withoutExplanations(committed)) && plainExplanations(committed);
  const numeric = stated.split(SENTENCE_END).filter((x) => { const r = readNumbers(x); return r.values.length > 0 || r.unreadable; });
  const sure = sureApart && numeric.filter((x, i) => i === numeric.length - 1 || !(pointsBack(x, options) || methodSentence(x))).length === 1;
  return { read: { kept, final, choice: false, sure, outside: unclear ? [] : answer.values }, sureApart };
}

const SOURCE_SENTENCE = /^(?:i got (?:it|that|this) from (?:the|your) steps(?: (?:you showed me|you did|we did))?|i (?:did|followed|used) (?:the|your) steps(?: (?:you showed me|we did))?|(?:that's|that is) what i got)$/;
const SOURCE_REASON = /,?\s+because\s+(?:you showed me(?: the steps| how)?|of the steps(?: you showed me)?|i (?:did|followed|used) (?:the|your) steps(?: you showed me)?)([.!]?)$/;
const DECLARED_ANSWER = /^(?:(?:yes|yeah|yep)[,\s]+)?(?:(?:it's|it is|i said|i got|my answer is|the answer is)\s+)?(.+?)[.!]?$/;
function withoutSource(said: string): string {
  const t = said.trim().replace(/’/g, "'");
  if (t.includes("\n") || t.includes("?")) return said;
  const sentences = t.split(/(?<=[.!])\s+/).filter(Boolean).map((x) => x.toLowerCase());
  if (sentences.length === 0) return said;
  while (sentences.length > 1 && SOURCE_SENTENCE.test(sentences.at(-1)!.replace(/[.!]+$/, "").trim())) sentences.pop();
  const last = sentences.length - 1;
  sentences[last] = sentences[last].replace(SOURCE_REASON, "$1");
  const kept = sentences.join(" ");
  if (kept === t.toLowerCase()) return said;
  const declared = sentences.length === 1 ? DECLARED_ANSWER.exec(sentences[0].trim()) : null;
  return declared && plainNumber(declared[1]) !== null ? kept : said;
}

function pointsBack(sentence: string, options?: ReadOptions): boolean {
  const s = sentence.trim().replace(/’/g, "'").replace(/[.!]+$/, "").toLowerCase();
  const start = "^(?:(?:so|and|okay|ok|well)\\b[,\\s]*)*(?:i|we)\\s+";
  const carried = new RegExp(`${start}(?:carry|carried)\\s+(.+)$`).exec(s);
  if (carried) {
    if (/^the\s+(?:one|ten)$/.test(carried[1])) return true;
    const n = plainNumber(carried[1]);
    return n !== null && (options?.carries ?? []).includes(n);
  }
  const said = new RegExp(`${start}already\\s+(?:said|got|told\\s+you)\\s+(.+)$`).exec(s);
  if (!said) return false;
  const n = plainNumber(said[1]);
  return n !== null && (options?.saidBefore ?? []).includes(n);
}

const METHOD_ONLY = new Set(["i", "did", "added", "add", "made", "make", "changed", "change", "rounded", "round", "up", "used", "use", "took", "take",
  "away", "subtracted", "subtract", "minus", "plus", "and", "then", "so", "first", "it", "into", "to", "from", "the", "a", "more", "less", "back", "off"]);

function methodSentence(sentence: string): boolean {
  const words = sentence.toLowerCase().replace(/’/g, "'").replace(/[.!,;]+/g, " ").split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < words.length && ["so", "and", "first", "then"].includes(words[i])) i++;
  if (words[i] !== "i" || !["did", "added", "add", "made", "changed", "rounded", "used", "took", "subtracted"].includes(words[i + 1] ?? "")) return false;
  const numbers = words.filter((w) => plainNumber(w) !== null);
  return numbers.length > 0 && words.every((w) => METHOD_ONLY.has(w) || plainNumber(w) !== null);
}

export function plainNumber(text: string): number | null {
  const words = text.trim().toLowerCase().split(/[\s-]+/);
  if (!(words.length === 1 && /^\d+$/.test(words[0])) && !words.every((w) => kindOf(w) !== null)) return null;
  const r = readNumbers(text);
  const v = r.values[0];
  return !r.unreadable && r.values.length === 1 && v.type === "number" ? v.value : null;
}

export function wholeTurn(text: string): string | null {
  const t = text.trim().replace(/’/g, "'");
  if (t.includes("?") || t.includes("\n")) return null;
  return t.replace(/^(?:so|okay|ok|um|oh)\b[,.\s]*/i, "").replace(/[.!]$/, "").trim().toLowerCase() || null;
}

export function wholeValue(body: string): number | null {
  const m = /^(?:it's|i got|i already got)\s+(.+?)(?:,?\s+like i said)?$/.exec(body) ?? /^(?:it's|i got)\s+(.+)$/.exec(body);
  return plainNumber(m ? m[1] : body);
}

const SENTENCE_LEAD = /^(?:(?:so|okay|ok|um|uh|oh|and|then)\b[,\s]*)*/;

export function nextStepQuestion(sentence: string, carry: number): boolean {
  const s = sentence.trim().replace(/’/g, "'").toLowerCase().replace(/[?.!]+$/, "").trim().replace(SENTENCE_LEAD, "").replace(/\s+/g, " ");
  if (/^(?:(?:and |so |okay |ok )?then what)$/.test(sentence.trim().replace(/[?.!,]+/g, "").trim().toLowerCase())) return true;
  if (/^(?:what do i do (?:next|now)|what do we do (?:next|now)|now what|what's next|what is next|what about the tens(?: column)?|what do i do with the tens(?: column)?)$/.test(s)) return true;
  const ref = (phrase: string) => {
    if (phrase === "the carry") return carry > 0;
    const m = /^the (?:carried |carry )?(\w+)(?: i carried)?$/.exec(phrase);
    return !!m && carry > 0 && (m[1] === "ten" || plainNumber(m[1]) === carry);
  };
  const what = /^what do i do with (the .+)$/.exec(s);
  if (what) return ref(what[1]);
  const where = /^where (?:does|do) (the .+?) go$/.exec(s);
  if (where) return ref(where[1]);
  const carried = /^is (the .+?) (?:the|a) carry$/.exec(s);
  if (carried) return ref(carried[1]);
  const put = /^do i (?:write|put|carry) (the (?:carried |carry )?\w+)(?: (?:in|at|on|to|into|over) the (?:top(?: of the tens(?: column)?)?|tens(?: column| place)?))?$/.exec(s);
  return !!put && ref(put[1]);
}

export function stepTurnBody(text: string, carry: number): string | null {
  const t = text.trim().replace(/’/g, "'");
  if (t.includes("\n")) return null;
  const parts = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (!parts.some((p) => nextStepQuestion(p, carry))) return wholeTurn(t);
  const rest = parts.filter((p) => !nextStepQuestion(p, carry) && !/^(?:so|okay|ok|um|uh|oh)[.!]?$/i.test(p.trim()));
  return rest.length === 1 ? wholeTurn(rest[0]) : null;
}

export function withoutNextStepQuestions(text: string, carry: number): string {
  const parts = text.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.some((p) => nextStepQuestion(p, carry)) ? parts.filter((p) => !nextStepQuestion(p, carry)).join(" ") : text;
}

export function onlyNextStepQuestions(text: string, carry: number): boolean {
  const t = text.trim().replace(/’/g, "'");
  if (t.includes("\n")) return false;
  const parts = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  return parts.some((p) => nextStepQuestion(p, carry)) && parts.every((p) => nextStepQuestion(p, carry) || /^(?:so|okay|ok|um|uh|oh)[.!]?$/i.test(p.trim()));
}

export function echoedClaim(body: string): { said: number | null; claim: string } | null {
  const m = /^(?:you said\s+(.+?),?\s+so|like you said,?)\s+(i\s.+)$/.exec(body);
  if (!m) return null;
  if (m[1] === undefined) return { said: null, claim: m[2] };
  const said = plainNumber(m[1]);
  return said === null ? null : { said, claim: m[2] };
}

export function echoesShown(body: string, total: number): boolean {
  if (/^(?:(?:oh|okay|ok)[,\s]+)?(?:i see|got it|i get it(?: now)?|i understand(?: now)?)$/.test(body)) return true;
  const m = /^(?:you said\s+(.+?)(?:,?\s+so\s+(?:it's|it is)\s+(.+))?|like you said,?\s+(?:it's\s+|it is\s+)?(.+))$/.exec(body);
  if (!m) return false;
  return [m[1], m[2], m[3]].filter((x) => x !== undefined).every((x) => plainNumber(x!) === total);
}

export function wholeYes(body: string): { value: number | null } | null {
  const m = /^(?:yes|yeah|yep)(?:[,\s]+(?:it's\s+)?(.+))?$/.exec(body);
  if (!m) return null;
  if (m[1] === undefined) return { value: null };
  const value = plainNumber(m[1]);
  return value === null ? null : { value };
}

const CONFIRM_ONLY = new Set(["is", "it", "it's", "its", "i", "got", "get", "think", "maybe", "guess", "so", "okay", "ok", "oh", "um", "uh", "hmm"]);

export const confirmWordsOnly = (text: string) =>
  text.toLowerCase().replace(/’/g, "'").split(/[\s,.?!]+/).filter(Boolean).every((w) => CONFIRM_ONLY.has(w) || plainNumber(w) !== null);

export function wholeSum(body: string): { operands: number[]; sum: number } | null {
  const m = /^(.+?)\s*(?:\s(?:is|equals|makes|make)\s|=)\s*(.+)$/.exec(body);
  if (!m) return null;
  const operands = m[1].split(/\s*\+\s*|\s+(?:plus|and)\s+/).map(plainNumber);
  const sum = plainNumber(m[2]);
  return sum !== null && operands.length >= 2 && operands.every((n) => n !== null) ? { operands: operands as number[], sum } : null;
}

const CLAIM_ONLY = new Set(["i", "write", "wrote", "written", "writing", "put", "putting", "have", "am", "it", "as", "down", "the", "a", "digit", "number", "and", "then",
  "carry", "carried", "carrying", "in", "into", "under", "at", "on", "for", "to", "from", "ones", "tens", "hundreds", "thousands", "tenths", "hundredths", "thousandths"]);

export const claimWordsOnly = (body: string) => body.split(/[\s,]+/).filter(Boolean).every((w) => CLAIM_ONLY.has(w) || plainNumber(w) !== null);

export const showsDoubt = (said: string, options?: ReadOptions) =>
  doubtNearAnswer(prepared(said, options)) || /\b(?:not (?:so |really |very )?sure|no (?:idea|clue)|don'?t know if)\b/i.test(said.replace(/’/g, "'"));

function finalOf(read: NumbersRead): AnswerValue | null {
  const at = read.notAnswer.lastIndexOf(false);
  return at < 0 || read.operand[at] ? null : read.values[at];
}

function holdsAnswer(text: string): boolean {
  const r = readNumbers(text);
  return r.unreadable || r.notAnswer.includes(false);
}

export const unreadableAnswer = (text: string, options?: ReadOptions) => readNumbers(withoutExplanations(prepared(text, options))).unreadable;

export function takenBack(said: string, options?: ReadOptions): { kept: AnswerValue | null } | null {
  const text = prepared(said, options);
  const withdrawal = /\b(?:withdraw|withdrawn|retract|wrong|incorrect|mistake|mistaken|reject|rejected|scratch|forget|undo|cancel)\b|\b(?:take|taking|took|takes) (?:that|it|this|my answer|it all)? ?back\b|\b(?:change|changed|changing) (?:my|the) answer\b|\b(?:changed?|changing) my mind\b|\bnever ?mind\b/i;
  const plain = text.replace(/’/g, "'");
  const target = "(?:(?:my|the|this|that) answer|that|this|it)";
  const erased = new RegExp(`\\b(?:eras(?:e|ed)|delet(?:e|ed)|cross(?:ed)?|rub(?:bed)?|rul(?:e|ed))\\s+(?:out\\s+)?${target}(?:\\s+out)?\\b`, "i");
  const denied = new RegExp(`\\b${target}(?:'s| is| was)?\\s+(?:not|never)\\s+(?:right|correct|true)\\b|\\b(?:don't|do not|dont)\\s+(?:think|believe)\\s+${target}(?:'s| is)?\\s+(?:right|correct|true)\\b`, "i");
  const erasure = erased.exec(plain);
  const beforeErasure = erasure ? plain.slice(0, erasure.index).split(/[,.!?;\n]|\bbut\b/i).at(-1) ?? "" : "";
  const erasedAnswer = erasure !== null && !NEGATIVE.test(beforeErasure);
  if (withdrawal.test(plain) || erasedAnswer || denied.test(plain) || withoutNegated(text).taken) return { kept: null };
  const parts = splitTakeBacks(text);
  if (parts.length === 1) return null;
  const last = parts[parts.length - 1];
  const after = readNumbers(last);
  const before = parts.slice(0, -1).some((p) => {
    const read = readNumbers(p);
    return read.values.length > 0 || read.unreadable;
  });
  if (!before && after.values.length === 0 && !after.unreadable) return null;
  const { read, sureApart } = readAnswerParts(last, options);
  return { kept: unclearCorrection(text) || negativeNearAnswer(text) || !sureApart ? null : read.final };
}

const YES_WORD = "(?:yes|yeah|yea|yep|yup|uh[- ]huh|mm[- ]?hmm|mhm|right|correct|exactly|that['’]?s (?:right|it|what i said)|it is|i did|i said (?:that|it))";
const YES_TURN = new RegExp(`^[\\s,.!]*(?:(?:um+|uh+|oh|okay|ok|well)[\\s,.!]+)*${YES_WORD}(?:[\\s,.!]+${YES_WORD})*[\\s,.!]*$`, "i");

export const saysYes = (text: string) => YES_TURN.test(text);

export function saysWritten(text: string): boolean {
  const plain = text.replace(/’/g, "'");
  if (NEGATIVE.test(plain)) return false;
  if (/\b(?:done|finished)\s+writing\b/i.test(plain)) return true;
  if (/\b(?:i'?m|am|are|still|keep|will|gonna|going to|need to|have to|let me|can i|should i|i'?ll)\b[^.!?\n]*\b(?:writ|put|circl)/i.test(plain)) return false;
  return /\b(?:wrote|written|circled)\b|\bput (?:it|that|\w+) (?:down|on)\b|\b(?:is|it's|its|that's) (?:on|in) my (?:paper|page|sheet|notebook)\b/i.test(plain);
}

const STUCK_SENTENCE = /^(?:(?:um+|uh+|oh|well|hmm+|okay|ok)[\s,]+)*(?:i (?:still )?(?:don'?t|do not) (?:know|get it|understand(?: it)?)(?: (about|how|what|where|why)((?: [a-z']+){1,6}))?|i(?:'m| am) (?:still )?stuck|i (?:still )?have no idea|i(?:'m| am) (?:still |really |so )?confused)$/;
const NEGATIVE_WORD = /\b(?:not|no|never|nothing)\b|n't\b/;

export function saysStuck(text: string): boolean {
  if (text.includes("?") || readAnswer(text).final !== null) return false;
  const sentences = text.toLowerCase().replace(/[’]/g, "'").split(/[.!\n]+/).map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean);
  let stuck = false;
  for (const sentence of sentences) {
    const m = STUCK_SENTENCE.exec(sentence);
    if (m) {
      if (m[2] && NEGATIVE_WORD.test(m[2])) return false;
      stuck = true;
      continue;
    }
    if (NEGATIVE.test(sentence) || readNumbers(sentence).values.length > 0 || readNumbers(sentence).unreadable) return false;
  }
  return stuck;
}

const SETUP_LEAD = new Set(["oh", "so", "um", "uh", "okay", "ok", "then", "now", "i", "add", "yes", "yeah", "is", "it"]);
export function additionSetup(sentence: string): number[] | null {
  const tokens = sentence.toLowerCase().replace(/[’]/g, "'").replace(/[?,]/g, " ").replace(/\+/g, " plus ").split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && SETUP_LEAD.has(tokens[i])) i++;
  const operands: number[] = [];
  for (;;) {
    if (tokens[i] === "the") i++;
    const t = tokens[i];
    const value = t === undefined ? null : /^\d$/.test(t) ? Number(t) : wordValue(t);
    if (value === null || value > 9) return null;
    operands.push(value);
    i++;
    if (i === tokens.length) break;
    if (tokens[i] !== "plus" && tokens[i] !== "and") return null;
    i++;
  }
  return operands.length >= 2 ? operands : null;
}

const DONE_SENTENCE = /^(?:(?:okay|ok|yay|yes|yeah|um+|so|and|well|alright|all right|hooray|woohoo)[\s,!]+)*(?:(?:i'?m|i am|we'?re|we are) )?(?:all )?(?:done|finished)(?: (?:now|with (?:it|this|that|this one|that one|the question|my question|the problem)))?$/;
export function saysDone(text: string, options?: ReadOptions, answer?: AnswerValue): boolean {
  if (text.includes("?") || NEGATIVE.test(text)) return false;
  const sentences = text.toLowerCase().replace(/[’]/g, "'").split(/[.!,\n]+/).map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean);
  let done = false;
  for (const sentence of sentences) {
    if (DONE_SENTENCE.test(sentence)) {
      done = true;
      continue;
    }
    const r = readNumbers(prepared(sentence, options));
    if (r.unreadable || r.values.some((v) => !answer || JSON.stringify(v) !== JSON.stringify(answer))) return false;
  }
  return done;
}

const GUESS_SENTENCE = /\b(?:i|i've|i have|i'm|i am)\s+(?:just\s+|only\s+|kind of\s+|kinda\s+)?(?:guessed|guessing)\b|\b(?:it was|that was|just)\s+a\s+(?:lucky\s+)?guess\b/;
export function saysGuess(text: string): boolean {
  return text.toLowerCase().replace(/[’]/g, "'").split(/[.!?\n]+/).some((x) => GUESS_SENTENCE.test(x) && !NEGATIVE.test(x));
}

export const offersChoice = (text: string) => text.split(/\bor\b/i).filter((p) => valuesIn(p).length > 0).length > 1;

export function completeExpression(said: string): { operation: "add" | "subtract" | "multiply" | "divide"; operands: AnswerValue[] } | null {
  if (readAnswer(said, { fractions: true }).choice) return null;
  let text = plainMinus(said).toLowerCase().trim().replace(/[.!?]+$/, "");
  text = text.replace(/^(?:what is|what's|how much is|calculate|solve|explain|can you (?:explain|solve|calculate)|help me (?:with|solve))\s+/, "");
  const verb = /^(add|subtract|multiply|divide)\s+/.exec(text);
  if (verb) text = text.slice(verb[0].length);
  const result = /,?\s+\b(?:is it|is|equals?|makes?)\b|=/.exec(text);
  if (result) text = text.slice(0, result.index).trim();
  text = prepared(text.replace(/multiplied by/g, "times").replace(/divided by/g, "÷").replace(/take away/g, "minus"), { fractions: true, operands: true });
  const matches = [...text.matchAll(TOKEN)];
  const operators = new Map<string, "add" | "subtract" | "multiply" | "divide">(Object.entries({
    "+": "add", plus: "add", "-": "subtract", minus: "subtract", less: "subtract",
    "×": "multiply", "*": "multiply", x: "multiply", times: "multiply", "÷": "divide",
  } as const));
  const ops = new Set<string>(verb ? [verb[1]] : []);
  let end = 0, previous = "", operationCount = 0;
  for (const m of matches) {
    if (!/^[\s,]*$/.test(text.slice(end, m.index))) return null;
    const token = m[0];
    const op = operators.get(token);
    if (op && (!["-", "minus", "+"].includes(token) || (previous && !operators.has(previous)))) {
      ops.add(op); operationCount++;
    }
    if (!op && !/^[\d.]/.test(token) && kindOf(token) === null && !["and", "point", "negative", "/", MIX_MARK].includes(token)) return null;
    previous = token; end = m.index! + token.length;
  }
  if (!/^[\s,]*$/.test(text.slice(end)) || ops.size !== 1 || operators.has(previous) ||
      ["and", "point", "negative", "/", MIX_MARK].includes(previous)) return null;
  const read = readNumbers(text);
  if (read.unreadable || read.values.length < 2 || (!verb &&
      (operationCount !== read.values.length - 1 || !read.operand.slice(1).every(Boolean)))) return null;
  return { operation: [...ops][0] as "add" | "subtract" | "multiply" | "divide", operands: read.values };
}
