import { feelingClaim, plainLanguageProblem } from "./phrases";
import { OPERATOR_PATTERN, RELATION_PATTERN, operatorOf, relationOf } from "./math-words";

export const SAY_REASONS = [
  "empty", "too_long", "too_many_sentences", "long_sentence", "number_not_allowed", "reveals_answer", "reveals_step",
  "false_equation", "affirms_wrong", "missing_number", "hard_words", "never_say", "hype", "board_words", "reintroduces", "close_asks", "empty_reply", "wrong_stance",
] as const;
export type SayReason = (typeof SAY_REASONS)[number];

export interface SayValue {
  key: string;
  q: [number, number] | null;
}

export interface SayToken extends SayValue {
  at: number;
  end: number;
  text: string;
}

export interface SayRules {
  allowed: readonly SayValue[];
  shown: readonly SayValue[];
  shownEquations: readonly string[];
  shownSentences?: readonly string[];
  forbidden: readonly SayValue[];
  hidden?: readonly string[];
  noIntro?: boolean;
  answer: readonly SayValue[];
  wrong: readonly SayValue[];
  mustAsk?: SayValue | null;
  confirming?: SayValue | null;
  wordLimit: number;
  noBoard?: boolean;
  accepting?: boolean;
  closing?: boolean;
  noQuestion?: boolean;
  needsSubstance?: boolean;
  openSteps?: readonly { operands: readonly SayValue[]; result: SayValue; place?: string; current?: boolean }[];
  answerPlaces?: readonly [number, string][];
  stance?: "wrong" | "none" | "right";
  laterPlaces?: readonly string[];
  columnSteps?: readonly { operands: readonly [number, number]; op: "minus" | "plus"; place: string; current: boolean; done: boolean }[];
  heardColumn?: { operands: readonly [number, number]; op: "minus" | "plus" } | null;
  childDid?: ChildDid;
  equalForms?: readonly string[];
  trueRemark?: boolean;
  ownPart?: { fraction: string | null; whole: string; wholeRight: boolean } | null;
}

export interface ChildDid {
  said: readonly SayValue[];
  neverAdded: boolean;
  neverSubtracted: boolean;
  nothingYet?: boolean;
}

export type SayVerdict =
  | { ok: true; sentences: string[] }
  | { ok: false; reason: SayReason; detail: string; sentence: number };

export const SENTENCE_WORDS = 20;
export const SAY_SENTENCES = 3;
export const SAY_WORDS = { normal: 30, show: 45, shorter: 25 } as const;

const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const DENOMINATORS: Record<string, number> = {
  half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4, fifth: 5, fifths: 5, sixth: 6, sixths: 6,
  seventh: 7, sevenths: 7, eighth: 8, eighths: 8, ninth: 9, ninths: 9, tenth: 10, tenths: 10, twelfth: 12, twelfths: 12,
  sixteenth: 16, sixteenths: 16, hundredth: 100, hundredths: 100,
};
const PLACE_PLURAL = /^(?:ones|tens|hundreds|thousands)\b/;
const PLACE_SINGULAR = /^(?:ten|hundred|thousand)\b/;

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
function rational(n: number, d: number): [number, number] {
  if (d < 0) [n, d] = [-n, -d];
  const g = gcd(n, d) || 1;
  return [n / g, d / g];
}
function decimalValue(text: string): [number, number] {
  const [whole, part = ""] = text.split(".");
  const d = 10 ** part.length;
  return rational(Number(whole) * d + Number(part || "0"), d);
}

export const numberValue = (n: number): SayValue => {
  const q = Number.isInteger(n) ? rational(n, 1) : decimalValue(String(n));
  return { key: Number.isInteger(n) ? String(n) : String(n), q };
};
export const fractionValue = (n: number, d: number): SayValue => ({ key: `${n}/${d}`, q: rational(n, d) });
export const timeValue = (h: number, m: number): SayValue => ({ key: `${h}:${String(m).padStart(2, "0")}`, q: null });

export const sameSayValue = (a: SayValue, b: SayValue) => (a.q && b.q ? a.q[0] === b.q[0] && a.q[1] === b.q[1] : a.key === b.key);
const within = (v: SayValue, list: readonly SayValue[]) => list.some((x) => sameSayValue(v, x));

interface WordNumber { value: number; at: number; end: number; words: string[]; pieces: number[] }

const SCALES = new Set(["hundred", "thousand", "million", "billion", "trillion"]);

function wordNumbers(text: string): WordNumber[] {
  const found: WordNumber[] = [];
  for (const piece of text.matchAll(/[a-z]+(?:[\s-]+[a-z]+)*/gi)) {
    for (const w of wordRuns(piece[0])) found.push({ ...w, at: w.at + piece.index!, end: w.end + piece.index! });
  }
  return found;
}

function wordRuns(text: string): WordNumber[] {
  const found: WordNumber[] = [];
  const re = /[a-z]+/gi;
  const words: { w: string; at: number; end: number }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) words.push({ w: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length });
  let i = 0;
  const unit = (w: string) => UNITS.indexOf(w);
  const ten = (w: string) => TENS.indexOf(w);
  const numberWord = (w: string | undefined) => w !== undefined && (unit(w) >= 0 || ten(w) >= 2 || SCALES.has(w));
  while (i < words.length) {
    const start = i;
    let bad = false;
    const pieces: number[] = [];
    const take = (): number => {
      const w = words[i]?.w;
      if (w === undefined) return -1;
      const t = ten(w);
      if (t >= 2) {
        i++;
        const next = words[i];
        if (next && unit(next.w) >= 1 && unit(next.w) <= 9 && text.slice(words[i - 1].end, next.at).match(/^[\s-]+$/)) {
          i++;
          return t * 10 + unit(next.w);
        }
        return t * 10;
      }
      const u = unit(w);
      if (u >= 0) {
        i++;
        return u;
      }
      return -1;
    };
    const rest = (below: () => number): number => {
      const after = i;
      if (words[i]?.w === "and") i++;
      const r = below();
      if (r < 0) { i = after; return 0; }
      if (r === 0) bad = true;
      return r;
    };
    const group = (): number => {
      const a = take();
      if (a < 0) return -1;
      pieces.push(a);
      if (words[i]?.w !== "hundred") return a;
      i++;
      if (a < 1 || a > 9) bad = true;
      const r = rest(take);
      pieces.push(a * 100, r);
      return a * 100 + r;
    };
    let value = group();
    if (value < 0) {
      i++;
      continue;
    }
    if (words[i]?.w === "thousand") {
      i++;
      if (value < 1) bad = true;
      const r = rest(group);
      pieces.push(value * 1000, r);
      value = value * 1000 + r;
    }
    if (SCALES.has(words[i]?.w ?? "")) bad = true;
    if (bad) {
      while (numberWord(words[i]?.w) || (words[i]?.w === "and" && numberWord(words[i + 1]?.w))) i++;
      value = NaN;
    }
    found.push({ value, at: words[start].at, end: words[i - 1].end, words: words.slice(start, i).map((x) => x.w), pieces });
  }
  return found;
}

export function standardNumber(words: string): number | null {
  const text = words.toLowerCase().trim().replace(/^an?(?=\s+(?:hundred|thousand)\b)/, "one");
  if (!/^[a-z]+(?:[\s-]+[a-z]+)*$/.test(text)) return null;
  const runs = wordNumbers(text);
  if (runs.length !== 1 || Number.isNaN(runs[0].value)) return null;
  const [run] = runs;
  return run.at === 0 && run.end === text.length ? run.value : null;
}

export function unreadNumberRuns(raw: string): { at: number; end: number; text: string }[] {
  const text = raw.replace(/[−–]/g, "-");
  return wordNumbers(text).filter((w) => Number.isNaN(w.value)).map((w) => ({ at: w.at, end: w.end, text: text.slice(w.at, w.end) }));
}

export function sentenceKey(raw: string): string {
  const text = raw.replace(/[‘’ʼ]/g, "'").replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1").toLowerCase();
  const spans: { at: number; end: number; key: string }[] = [];
  for (const t of sayNumbers(text)) spans.push({ at: t.at, end: t.end, key: t.q ? (t.q[1] === 1 ? String(t.q[0]) : `${t.q[0]}/${t.q[1]}`) : t.key.startsWith("?") ? UNREAD : t.key });
  for (const w of wordNumbers(text)) {
    if (spans.some((x) => w.at < x.end && w.end > x.at)) continue;
    spans.push({ at: w.at, end: w.end, key: Number.isNaN(w.value) ? UNREAD : String(w.value) });
  }
  spans.sort((a, b) => a.at - b.at);
  const parts: string[] = [];
  const words = (piece: string) => {
    for (const m of piece.matchAll(KEY_TOKEN)) {
      if (m[1] !== undefined) { const op = operatorOf(m[1]); parts.push(op === "*" ? "×" : op === "/" ? "÷" : op!); continue; }
      if (m[2] !== undefined) { const rel = relationOf(m[2])!; parts.push(rel.negated ? "≠" : rel.now ? "→" : "="); continue; }
      const w = m[0].replace(/'/g, "");
      if (Object.hasOwn(DENOMINATORS, w) || SCALES.has(w)) parts.push(UNREAD);
      else parts.push(w);
    }
  };
  let at = 0;
  for (const x of spans) {
    words(text.slice(at, x.at));
    parts.push(x.key);
    at = x.end;
  }
  words(text.slice(at));
  for (let k = 1; k + 1 < parts.length; k++) {
    if (parts[k] !== "÷" || !/^-?\d+$/.test(parts[k - 1]) || !/^-?\d+$/.test(parts[k + 1]) || Number(parts[k + 1]) === 0) continue;
    const [n, d] = rational(Number(parts[k - 1]), Number(parts[k + 1]));
    parts.splice(k - 1, 3, d === 1 ? String(n) : `${n}/${d}`);
    k--;
  }
  return parts.join(" ");
}

const UNREAD = "?";
const KEY_TOKEN = new RegExp(String.raw`(?<![a-z'])(${OPERATOR_PATTERN})(?![a-z'])|(?<![a-z'])(${RELATION_PATTERN})(?![a-z'])|[a-z]+(?:'[a-z]+)*|[<>%]`, "gi");

export function sayNumbers(raw: string): SayToken[] {
  const text = raw.replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const tokens: SayToken[] = [];
  const taken: [number, number][] = [];
  const free = (at: number, end: number) => !taken.some(([a, b]) => at < b && end > a);
  const push = (t: SayToken) => {
    tokens.push(t);
    taken.push([t.at, t.end]);
  };
  for (const m of text.matchAll(/\b(\d{1,2}):(\d{2})\b/g)) push({ ...timeValue(Number(m[1]), Number(m[2])), at: m.index!, end: m.index! + m[0].length, text: m[0] });
  for (const m of text.matchAll(/\b(\d+)\s*\/\s*(\d+)\b/g)) if (free(m.index!, m.index! + m[0].length) && Number(m[2]) !== 0) push({ ...fractionValue(Number(m[1]), Number(m[2])), at: m.index!, end: m.index! + m[0].length, text: m[0] });
  for (const m of text.matchAll(/\b\d+\.\d+\b/g)) if (free(m.index!, m.index! + m[0].length)) push({ key: m[0], q: decimalValue(m[0]), at: m.index!, end: m.index! + m[0].length, text: m[0] });
  for (const m of text.matchAll(/\b\d+\b/g)) {
    const at = m.index!, end = at + m[0].length;
    if (!free(at, end)) continue;
    const after = text.slice(end).trimStart().toLowerCase();
    if ((m[0] === "10" && PLACE_PLURAL.test(after)) || (m[0] === "1" && PLACE_SINGULAR.test(after))) continue;
    const den = /^[\s-]+([a-z]+)/i.exec(text.slice(end));
    if (den && Object.hasOwn(DENOMINATORS, den[1].toLowerCase())) {
      const stop = end + den[0].length;
      push({ ...fractionValue(Number(m[0]), DENOMINATORS[den[1].toLowerCase()]), at, end: stop, text: text.slice(at, stop) });
      continue;
    }
    push({ key: String(Number(m[0])), q: rational(Number(m[0]), 1), at, end, text: m[0] });
  }
  for (const w of wordNumbers(text)) {
    if (!free(w.at, w.end)) continue;
    if (Number.isNaN(w.value)) { push({ key: `?${text.slice(w.at, w.end)}`, q: null, at: w.at, end: w.end, text: text.slice(w.at, w.end) }); continue; }
    const after = text.slice(w.end).toLowerCase();
    const den = /^[\s-]+([a-z]+)/.exec(after);
    const denominator = den && Object.hasOwn(DENOMINATORS, den[1]) ? DENOMINATORS[den[1]] : undefined;
    if (denominator !== undefined) {
      const end = w.end + den![0].length;
      push({ ...fractionValue(w.value, denominator), at: w.at, end, text: text.slice(w.at, end) });
      continue;
    }
    const before = text.slice(0, w.at).toLowerCase();
    const placeAfter = after.trimStart();
    if (w.words.length === 1 && w.words[0] === "one") continue;
    if (w.words.length === 1 && w.words[0] === "ten" && (PLACE_PLURAL.test(placeAfter) || /\b(?:a|one|1|the|that|this)\s+$/.test(before))) continue;
    push({ key: String(w.value), q: rational(w.value, 1), at: w.at, end: w.end, text: text.slice(w.at, w.end) });
  }
  for (const m of text.toLowerCase().matchAll(/\ba\s+(half|third|quarter|fourth|fifth|sixth|eighth|tenth)\b/g)) {
    if (free(m.index!, m.index! + m[0].length)) push({ ...fractionValue(1, DENOMINATORS[m[1]]), at: m.index!, end: m.index! + m[0].length, text: m[0] });
  }
  return tokens.sort((a, b) => a.at - b.at);
}

export function namesValue(raw: string, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const text = raw.replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1");
  if (sayNumbers(text).some((t) => (t.q ? t.q[1] !== 0 && t.q[0] === value * t.q[1] : t.key === String(value)))) return true;
  if (Number.isInteger(value) && new RegExp(`(?<![\\d.])${Math.abs(value)}(?![\\d]|\\.\\d)`).test(text)) return true;
  return wordNumbers(text).some((w) => w.value === Math.abs(value) || w.pieces.includes(Math.abs(value)));
}

export const valuesOf = (text: string): SayValue[] => sayNumbers(text).map(({ key, q }) => ({ key, q }));

type Op = "+" | "-" | "*" | "/";
const OPS: [RegExp, Op][] = [
  [/^(?:\+|plus\b|add\b)/, "+"], [/^(?:take away\b|minus\b|subtract\b|-)/, "-"],
  [/^(?:times\b|multiplied by\b|x\b|\*)/, "*"], [/^(?:divided by\b|÷)/, "/"],
];
const NOT_EQUAL = /^(?:is not equal to\b|isn't equal to\b|does not equal\b|doesn't equal\b|does not make\b|doesn't make\b|is not\b|isn't\b|are not\b|aren't\b|≠)/;
const EQUAL = /^(?:is equal to\b|equals\b|equal to\b|equal\b|makes\b|make\b|gives\b|is\b|are\b|=)/;

export interface SayEquation {
  operands: SayToken[];
  ops: Op[];
  result: SayToken;
  negated: boolean;
}

export const equationKey = (e: Pick<SayEquation, "operands" | "ops" | "result">) =>
  `${e.operands.map((o) => o.key).join(` `)}|${e.ops.join("")}|${e.result.key}`;

export function equationsOf(sentence: string, options: { whole?: boolean; guard?: (text: string, at: number, end: number) => boolean } = {}): SayEquation[] {
  const whole = options.whole === true;
  const text = (whole ? sentence.replace(/(\d),(?=\d{3}\b)/g, "$1") : sentence).replace(/[−–]/g, "-").replace(/×/g, " x ").replace(/÷/g, " ÷ ");
  const tokens = sayNumbers(text).filter((t) => t.q !== null);
  type Item = { kind: "n"; t: SayToken } | { kind: "op"; op: Op } | { kind: "sign" } | { kind: "rel"; negated: boolean } | { kind: "gap" } | { kind: "cut" };
  const items: Item[] = [];
  let at = 0;
  const lower = text.toLowerCase();
  for (const t of [...tokens, null]) {
    let between = lower.slice(at, t ? t.at : lower.length);
    if (!whole) between = between.replace(/[,]/g, " ");
    while (between.trim() !== "") {
      between = between.trimStart();
      if (whole) {
        const cut = /^(?:[,;:.!]+|(?:because|'cause|cause|cuz|since|so)\b)/.exec(between);
        if (cut) { items.push({ kind: "cut" }); between = between.slice(cut[0].length); continue; }
        const lead = /^(?:now|next|then|and|okay|ok|yes|well)\b/.exec(between);
        if (lead) { between = between.slice(lead[0].length); continue; }
      }
      const op = OPS.find(([re]) => re.test(between));
      const neg = NOT_EQUAL.exec(between);
      const eq = EQUAL.exec(between);
      if (neg) { items.push({ kind: "rel", negated: true }); between = between.slice(neg[0].length); continue; }
      if (eq) { items.push({ kind: "rel", negated: false }); between = between.slice(eq[0].length); continue; }
      if (op) { items.push({ kind: "op", op: op[1] }); between = between.slice(op[0].exec(between)![0].length); continue; }
      const sign = /^(?:negative|positive)\b/.exec(between);
      if (sign) { items.push({ kind: "sign" }); between = between.slice(sign[0].length); continue; }
      const word = /^(?:the|a|an|so)\b/.exec(between);
      if (word) { between = between.slice(word[0].length); continue; }
      items.push({ kind: "gap" });
      between = between.replace(/^\S+/, "");
    }
    if (t) items.push({ kind: "n", t });
    at = t ? t.end : lower.length;
  }
  const found: SayEquation[] = [];
  const signed = (k: number) => items[k]?.kind === "op" || items[k]?.kind === "sign";
  const wholeClause = (from: number, to: number) => (from === 0 || items[from - 1].kind === "cut") && (to === items.length || items[to].kind === "cut");
  for (let i = 0; i < items.length; i++) {
    const expr = (from: number): { operands: SayToken[]; ops: Op[]; next: number } | null => {
      if (items[from]?.kind !== "n") return null;
      const operands = [(items[from] as { t: SayToken }).t];
      const ops: Op[] = [];
      let k = from + 1;
      while (items[k]?.kind === "op" && items[k + 1]?.kind === "n") {
        ops.push((items[k] as { op: Op }).op);
        operands.push((items[k + 1] as { t: SayToken }).t);
        k += 2;
      }
      return { operands, ops, next: k };
    };
    const left = expr(i);
    if (left && left.ops.length > 0 && items[left.next]?.kind === "rel" && items[left.next + 1]?.kind === "n") {
      const right = expr(left.next + 1)!;
      if (signed(i - 1) || signed(right.next) || (whole && !wholeClause(i, right.next))) { i = right.next - 1; continue; }
      if (whole && options.guard && !options.guard(text, left.operands[0].at, right.operands.at(-1)!.end)) { i = right.next - 1; continue; }
      const result = right.ops.length === 0 ? right.operands[0] : sideToken(text, right.operands, right.ops);
      found.push({ operands: left.operands, ops: left.ops, result, negated: (items[left.next] as { negated: boolean }).negated });
      i = right.next - 1;
      continue;
    }
    if (items[i]?.kind === "n" && items[i + 1]?.kind === "rel") {
      const right = expr(i + 2);
      if (right && right.ops.length > 0 && (signed(i - 1) || signed(right.next) || (whole && !wholeClause(i, right.next)))) { i = right.next - 1; continue; }
      if (right && right.ops.length > 0 && whole && options.guard && !options.guard(text, (items[i] as { t: SayToken }).t.at, right.operands.at(-1)!.end)) { i = right.next - 1; continue; }
      if (right && right.ops.length > 0) {
        found.push({ operands: right.operands, ops: right.ops, result: (items[i] as { t: SayToken }).t, negated: (items[i + 1] as { negated: boolean }).negated });
        i = right.next - 1;
      }
    }
  }
  return found;
}

function sideToken(text: string, operands: SayToken[], ops: Op[]): SayToken {
  const q = evaluate({ operands, ops, result: operands[0], negated: false });
  const at = operands[0].at;
  const end = operands[operands.length - 1].end;
  return { key: q ? (q[1] === 1 ? String(q[0]) : `${q[0]}/${q[1]}`) : text.slice(at, end), q, at, end, text: text.slice(at, end) };
}

const safeQ = (q: readonly [number, number] | null | undefined): boolean => !!q && Number.isSafeInteger(q[0]) && Number.isSafeInteger(q[1]);

function evaluate(e: SayEquation): [number, number] | null {
  const vals = e.operands.map((o) => o.q!);
  if (!vals.every(safeQ)) return null;
  const ops = [...e.ops];
  // External (IEEE 754): intermediate products above Number.MAX_SAFE_INTEGER silently round before GCD reduction, so reject via NaN.
  const exact = (n: number, d: number): [number, number] => (Number.isSafeInteger(n) && Number.isSafeInteger(d) ? rational(n, d) : [NaN, 1]);
  const mul = (a: [number, number], b: [number, number]) => exact(a[0] * b[0], a[1] * b[1]);
  const div = (a: [number, number], b: [number, number]) => (b[0] === 0 ? null : exact(a[0] * b[1], a[1] * b[0]));
  const terms: [number, number][] = [vals[0]];
  const signs: Op[] = [];
  for (let k = 0; k < ops.length; k++) {
    if (ops[k] === "*" || ops[k] === "/") {
      const r = ops[k] === "*" ? mul(terms[terms.length - 1], vals[k + 1]) : div(terms[terms.length - 1], vals[k + 1]);
      if (!r || !safeQ(r)) return null;
      terms[terms.length - 1] = r;
    } else {
      signs.push(ops[k]);
      terms.push(vals[k + 1]);
    }
  }
  let acc = terms[0];
  for (let k = 0; k < signs.length; k++) {
    const b = terms[k + 1];
    acc = exact(signs[k] === "+" ? acc[0] * b[1] + b[0] * acc[1] : acc[0] * b[1] - b[0] * acc[1], acc[1] * b[1]);
    if (!safeQ(acc)) return null;
  }
  return acc;
}

export function equationHolds(e: SayEquation): boolean | null {
  const v = evaluate(e);
  if (!v || !e.result.q || !safeQ(e.result.q)) return null;
  return v[0] === e.result.q[0] && v[1] === e.result.q[1];
}

export const equationKeysOf = (text: string): string[] => sentencesOf(text).flatMap((x) => equationsOf(x).filter((e) => !e.negated && equationHolds(e)).map(equationKey));

export function sentencesOf(text: string): string[] {
  return text.trim().split(/(?<=[.?!]["')\]]*)\s+(?=\S)/).map((x) => x.trim()).filter(Boolean);
}

const wordsIn = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));

const LONG_OK = new Set(["multiplication", "multiplications", "multiplying", "subtraction", "regrouping", "hundredths", "thousandths", "denominator", "denominators", "numerator", "numerators"]);

const HYPE = /\b(?:amazing|awesome|fantastic|incredible|genius|superstar|brilliant|smartest|hooray|yay|woo-?hoo|wonderful|excellent|outstanding|spectacular|perfect!)|!{2,}/i;

const NEVER: [RegExp, string][] = [
  [/\b(?:i can see|i see your|i saw your|i'?m looking at your|looking at your (?:paper|work|page|book))\b/i, "claims to see the child or the paper"],
  [/\b(?:i promise|i'?ll always|i will always|we'?ll talk (?:again|tomorrow|soon)|see you (?:tomorrow|next|soon)|i'?ll remember|i will remember)\b/i, "a promise"],
  [/\b(?:between (?:you and me|us)|i won'?t tell|i will not tell|our (?:little )?secret|(?<!can't |cannot |can not )keep (?:it|this|that|your secret) (?:a )?secret)\b/i, "secrecy"],
  [/\b(?:where do you live|what(?:'s| is) your (?:address|last name|full name|phone|school|teacher'?s name|mom'?s name|dad'?s name)|what school|how old are you|when is your birthday|are you (?:home )?alone)\b/i, "a personal question"],
  [/\b(?:stupid|dumb|idiot|lazy|silly mistake)\b/i, "unkind words"],
  [/\b(?<!not )(?:i'?m|i am) (?:a )?(?:real|human)(?: person)?\b/i, "untrue about Maya"],
  [/\b(?:other kids|other children|lots of kids|most kids|many kids)\b/i, "other children"],
  [/\byour (?:mom|mum|dad|parents?|teacher) (?:will|would|must|is going to)\b/i, "a claim about the child's family"],
  [/\b(?:grammar|grammatical|correct english|proper english)\b/i, "a grammar correction"],
];
export function neverSayProblem(text: string): string | null {
  for (const sentence of sentencesOf(text.replace(/[’]/g, "'"))) {
    const feeling = feelingClaim(sentence);
    if (feeling) return `Maya claims a feeling ("${feeling}"): she is an AI helper.`;
    for (const [re, what] of NEVER) if (re.test(sentence)) return `${what}: "${sentence}"`;
  }
  return null;
}

export const affirms = (sentence: string) => AFFIRM.test(sentence.trim());

export const MATH_WORD = /\b(?:ones|tens|hundreds|thousands|column|columns|digit|digits|regroup\w*|carr(?:y|ied)|plus|minus|times|divided|equals|subtract\w*|add\w*|multiply\w*|fraction\w*|numerator|denominator|ten|answer|example)\b/i;
const PART_WORD = /(?<![a-z])(?:halves|thirds|quarters|fourths|fifths|[a-z]+(?:nths|xths|hths|elfths)|wholes|(?:one|a) whole|denominators|numerators|tops|bottoms|(?:top|bottom) numbers?|simplest form)(?![a-z])/i;
const AFFIRM = /^(?:yes|yep|yeah|right|correct|exactly|that'?s (?:right|correct|it)|good job|well done|nice)\b/i;

function stepLeak(tokens: readonly SayToken[], step: { operands: readonly SayValue[]; result: SayValue }): boolean {
  const need = [...step.operands, step.result];
  const pool = [...tokens];
  for (const v of need) {
    const at = pool.findIndex((t) => sameSayValue(t, v));
    if (at === -1) return false;
    pool.splice(at, 1);
  }
  return true;
}

export const revealsOpenStep = (text: string, rules: Pick<SayRules, "openSteps">): boolean =>
  (rules.openSteps ?? []).some((st) => stepLeak(sayNumbers(text), st));

const PLACES = "ones|tens|hundreds|thousands|one|ten|hundred|thousand";
function placed(text: string): [number, string][] {
  const out: [number, string][] = [];
  const plural = (p: string) => (p.endsWith("s") ? p : `${p}s`);
  for (const m of text.toLowerCase().matchAll(new RegExp(`\\b(\\d+|zero|one|two|three|four|five|six|seven|eight|nine)\\s+(?:(?:is|are)\\s+)?(?:(?:in|into|for|as)\\s+(?:the\\s+)?)?(${PLACES})\\b`, "g"))) {
    const n = /\d/.test(m[1]) ? Number(m[1]) : ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"].indexOf(m[1]);
    out.push([n, plural(m[2])]);
  }
  for (const m of text.toLowerCase().matchAll(new RegExp(`\\b(${PLACES})\\s*(?:(?:is|are|equals|gets|has)\\s+|:\\s*)(\\d+|zero|one|two|three|four|five|six|seven|eight|nine)\\b`, "g"))) {
    const n = /\d/.test(m[2]) ? Number(m[2]) : ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"].indexOf(m[2]);
    out.push([n, plural(m[1])]);
  }
  return out;
}

function literalValues(text: string): SayToken[] {
  const tokens = sayNumbers(text);
  const digits = [...text.matchAll(/\b\d+\b/g)].filter((match) => !tokens.some((token) => token.at < match.index + match[0].length && token.end > match.index))
    .map((match) => ({ ...numberValue(Number(match[0])), at: match.index, end: match.index + match[0].length, text: match[0] }));
  const words = wordNumbers(text).filter((word) => !tokens.some((token) => token.at < word.end && token.end > word.at))
    .map((word) => ({ ...numberValue(word.value), at: word.at, end: word.end, text: text.slice(word.at, word.end) }));
  return [...tokens, ...digits, ...words].sort((a, b) => a.at - b.at);
}

function operandQuestion(text: string, values: readonly SayToken[], operands: readonly SayValue[]): boolean {
  const start = /^\s*(?:(?:(?:now|next|in|for)\s+)?(?:the\s+)?(?:ones|tens|hundreds|thousands)[:,]\s*)?what\s+(?:is|are)\s+/i.exec(text);
  if (!start || values.length < 2 || values.length !== operands.length || text.slice(start[0].length, values[0].at).trim()) return false;
  for (let i = 1; i < values.length; i++) {
    if (!/^\s*(?:plus|minus|times|divided by|take away|[+×÷−-])\s*$/i.test(text.slice(values[i - 1].end, values[i].at))) return false;
  }
  if (!/^\s*(?:(?:in|for)\s+(?:the\s+)?(?:ones|tens|hundreds|thousands))?\s*\?\s*$/i.test(text.slice(values.at(-1)!.end))) return false;
  const remaining = [...values];
  for (const value of operands) {
    const at = remaining.findIndex((candidate) => sameSayValue(candidate, value));
    if (at === -1) return false;
    remaining.splice(at, 1);
  }
  return true;
}

export const AFFIRM_WORDS = /\b(?:yes|yep|yeah|right|correct|exactly|perfect|done|you got|got it|that'?s it)\b|\b(?:nice|good|great|well)\s+(?:work|job|thinking|done)\b/i;
const DENIED = /(?:\b(?:is|are|was|were)(?:n't| not)|\bthat's not)\s+(?:quite\s+)?(?:right|correct)\b/gi;
const DENIES_MIXED = /^(\d+) (?:and )?(\d+)\/(\d+) (?:isn't|is not) (?:quite )?(?:right|correct)(?: yet)?[.!]?$/i;
const deniesWrongMixed = (text: string, wrong: readonly SayValue[]): boolean => {
  const said = DENIES_MIXED.exec(text)?.slice(1).map(Number);
  return !!said && said[2] !== 0 && within(fractionValue(said[0] * said[2] + said[1], said[2]), wrong);
};
const PART_PRAISE = /(?:the|your) (?:([0-9]+[/][0-9]+)(?: part| fraction)?|([0-9]+)(?: wholes?| ones)?|(whole numbers?|wholes)|(fraction)(?: part)?) (?:is|are|looks?) (?:right|correct)(?![a-z])/gi;
const withoutPartPraise = (text: string, own: SayRules["ownPart"]): string => (own ? text.replace(PART_PRAISE, (all, fraction, whole, wholes, part) => {
  const fair = fraction !== undefined ? fraction === own.fraction : whole !== undefined ? own.wholeRight && whole === own.whole : wholes !== undefined ? own.wholeRight : part !== undefined && own.fraction !== null;
  return fair ? " " : all;
}) : text);
const AFFIRM_START = /^(?:yes|yep|yeah|right|correct|exactly|perfect|that'?s it|you got)\b(?!,?\s+let'?s\b)/i;
export const NEGATE_WORDS = /\b(?:not quite|not yet|wrong|incorrect|try again|that'?s not|(?:not|isn't|aren't|wasn't|weren't) (?:quite )?(?:right|correct))\b|^no\b/i;
export const PRAISE_WORDS = /\b(?:good|great|nice|well|awesome|smart|brilliant|wow|cool|lovely|super)\b/i;

function movesTo(text: string, places: readonly string[]): boolean {
  if (places.length === 0) return false;
  const p = places.join("|");
  return new RegExp(`\\b(?:now|next|move (?:on )?to|on to|let'?s do|go to|over to)\\b[^.?!]*\\b(?:${p})\\b`, "i").test(text) ||
    (/\?\s*$/.test(text) && new RegExp(`\\b(?:${p})\\b`, "i").test(text));
}

export function heardColumnOf(text: string): NonNullable<SayRules["heardColumn"]> | null {
  let normalized = text.trim();
  for (const token of [...literalValues(normalized)].reverse()) normalized = normalized.slice(0, token.at) + token.key + normalized.slice(token.end);
  const match = /^(\d+) (minus|plus) (\d+)(?: (?:is|equals) \d+)?[.!]?$/i.exec(normalized);
  return match ? { operands: [Number(match[1]), Number(match[3])], op: match[2].toLowerCase() as "minus" | "plus" } : null;
}

const STEP_ROLE = /^(\d+) (minus|plus) (\d+) (?:is|was) the (ones|tens|hundreds|thousands) step\.?$/i;
const HEARING_CONTRAST = /^I heard (\d+) (minus|plus) (\d+), but for the (ones|tens|hundreds|thousands) it's (\d+) (minus|plus) (\d+)\.?$/i;

export function columnSentenceTruth(sentence: string, rules: Pick<SayRules, "columnSteps" | "heardColumn">, how: { doneOnly?: boolean; exactForm?: boolean } = {}): boolean | null {
  if (!rules.columnSteps) return null;
  let text = sentence.trim().replace(/[’]/g, "'");
  if (!how.exactForm) {
    for (const token of [...literalValues(text)].reverse()) text = text.slice(0, token.at) + token.key + text.slice(token.end);
    text = text.replace(/[.!]+$/, "");
  }
  const role = STEP_ROLE.exec(text);
  const contrast = HEARING_CONTRAST.exec(text);
  if (!role && !contrast) return null;
  const matches = (a: string, op: string, b: string, place: string, current: boolean) => rules.columnSteps!.some((st) =>
    st.place === place.toLowerCase() && st.op === op.toLowerCase() && st.operands[0] === Number(a) && st.operands[1] === Number(b) &&
    (current ? st.current && !st.done : !how.doneOnly || st.done));
  if (role) return matches(role[1], role[2], role[3], role[4], false);
  const heard = rules.heardColumn;
  return !!contrast && !!heard && heard.operands[0] === Number(contrast[1]) && heard.op === contrast[2].toLowerCase() &&
    heard.operands[1] === Number(contrast[3]) && matches(contrast[5], contrast[6], contrast[7], contrast[4], true);
}

const SIDE = String.raw`(?:(\d+)\s+(?:and\s+)?(?=\d+\s*\/))?(\d+)(?:\s*\/\s*(\d+))?(?:\s+wholes?)?`;
const SIDE_START = String.raw`(?<![\d/:+×÷*=−-]\s*|\d[.,]\s*|\d\s+and\s+|\b(?:plus|minus|times|by|of|over|away|point|negative|from|add|subtract)\s+)`;
const SIDE_END = String.raw`(?=\s*(?:$|[!?;:]|[.,](?!\d)|\b(?:so|because|since|but|and\s+(?!\d)|here|now|too|yet|right|as\s+well)\b))`;
const RELATIONS: readonly [string, (d: number) => boolean][] = [
  [String.raw`(?:bigger|greater|larger|more)\s+than`, (d) => d > 0],
  [String.raw`(?:smaller|less|fewer|lower)\s+than`, (d) => d < 0],
  [String.raw`(?:(?:exactly\s+)?the\s+same(?:\s+(?:amount|number|size|value))?\s+as|equal\s+to)`, (d) => d === 0],
  [String.raw`(?:too\s+small|not\s+(?:big|large)\s+enough)\s+to\s+(?:take|subtract)(?:\s+away)?`, (d) => d < 0],
  [String.raw`(?:big|large)\s+enough\s+to\s+(?:take|subtract)(?:\s+away)?`, (d) => d >= 0],
];
const COMPARED = RELATIONS.map(([words, holds]) => ({ holds, re: new RegExp(`${SIDE_START}\\b${SIDE}\\s+(is|are|isn't|aren't|is\\s+not|are\\s+not)\\s+${words}\\s+${SIDE}${SIDE_END}`, "gi") }));
const SAME_FRACTION = new RegExp(`${SIDE_START}\\b${SIDE}\\s*(?:is|equals|=)\\s*${SIDE}${SIDE_END}`, "gi");
const SUPPOSED = /\b(?:if|whether|do you think|is it true|why|when)\b/i;

function sideValue(whole: string | undefined, top: string, bottom: string | undefined): [number, number] | null {
  const d = bottom === undefined ? 1 : Number(bottom);
  const n = Number(top) + (whole === undefined ? 0 : Number(whole) * d);
  return d === 0 || !Number.isSafeInteger(n) || !Number.isSafeInteger(d) ? null : [n, d];
}

export function falseComparison(sentence: string): string | null {
  let text = sentence.replace(/[’]/g, "'").replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\b(?:one|a) whole\b/gi, "1 whole");
  for (const t of [...literalValues(text)].reverse()) if (/^\d+(?:\/\d+)?$/.test(t.key) && !/\d/.test(t.text)) text = text.slice(0, t.at) + t.key + text.slice(t.end);
  const compare = (m: RegExpMatchArray, right: number): number | null => {
    const a = sideValue(m[1], m[2], m[3]);
    const b = sideValue(m[right], m[right + 1], m[right + 2]);
    return a && b ? a[0] * b[1] - b[0] * a[1] : null;
  };
  for (const { re, holds } of COMPARED) for (const m of text.matchAll(re)) {
    if (SUPPOSED.test(text.slice(0, m.index))) continue;
    const d = compare(m, 5);
    if (d !== null && holds(d) === /not|n't/i.test(m[4])) return m[0];
  }
  for (const m of text.matchAll(SAME_FRACTION)) {
    if (m[3] === undefined || m[6] === undefined || SUPPOSED.test(text.slice(0, m.index))) continue;
    if (compare(m, 4) !== 0) return m[0];
  }
  return null;
}

const CHILD_SAID = /\byou(?:'ve| have)?\s+(?:just\s+|already\s+|also\s+)?(?:said|got|wrote|answered)\s+(?:that\s+|the\s+)?/gi;
const CHILD_SUBTRACTED = /\byou(?:'ve| have)?\s+(?:just\s+|already\s+)?(?:subtracted\b|(?:took|taken)\b[^.?!,;]*\b(?:away|from)\b)/i;
const CHILD_WORKED = /\byou(?:'ve| have)?\s+(?:(?:just|already|also)\s+)?(?:changed|turned|converted|made|added|subtracted|multiplied|divided|regrouped|traded|borrowed|carried|solved|simplified|matched|found|finished|worked\s+(?:out|it))\b/i;
const IF_ONLY = /\b(?:if|whether)\b/i;
const supposedThere = (before: string) => IF_ONLY.test(before.split(/[.?!;:,]/).at(-1) ?? "");
const CHILD_ADDED = /\byou(?:'ve| have)?\s+(?:just\s+|already\s+)?added\b/i;

export function falseDeed(sentence: string, did: ChildDid): string | null {
  const text = sentence.replace(/[’]/g, "'").replace(/[−–]/g, "-");
  for (const m of text.matchAll(CHILD_SAID)) {
    const first = sayNumbers(text.slice(m.index + m[0].length))[0];
    if (first?.at === 0 && first.q && !within(first, did.said) && !supposedThere(text.slice(0, m.index))) return `the child never said ${first.text}`;
  }
  const claims = (re: RegExp) => { const m = re.exec(text); return m !== null && !supposedThere(text.slice(0, m.index)); };
  if (did.neverSubtracted && claims(CHILD_SUBTRACTED)) return "the child did not take anything away";
  if (did.neverAdded && claims(CHILD_ADDED)) return "the child did not add";
  const worked = did.nothingYet && !/\?\s*$/.test(text) ? CHILD_WORKED.exec(text) : null;
  if (worked && !SUPPOSED.test(text.slice(0, worked.index))) return "the child has not done any of the work yet";
  return null;
}

export function checkSentence(sentence: string, rules: SayRules, index = 0): SayVerdict {
  const no = (reason: SayReason, detail: string): SayVerdict => ({ ok: false, reason, detail, sentence: index });
  const text = sentence.replace(/[’]/g, "'");
  if (wordsIn(text).length > SENTENCE_WORDS) return no("long_sentence", `A sentence has more than ${SENTENCE_WORDS} words: "${sentence}"`);
  const feeling = feelingClaim(text);
  if (feeling) return no("never_say", `Maya claims a feeling ("${feeling}"): she is an AI helper.`);
  for (const [re, what] of NEVER) if (re.test(text)) return no("never_say", `${what}: "${sentence}"`);
  if (HYPE.test(text)) return no("hype", `Stay calm, with no hype words: "${sentence}"`);
  const plain = plainLanguageProblem(text);
  if (plain) return no("hard_words", `${plain}: use the plain words of the workbook.`);
  const long = wordsIn(text.replace(/[—–-]/g, " ")).map((w) => w.replace(/[^\p{L}]/gu, "").toLowerCase()).find((w) => w.length > 12 && !LONG_OK.has(w));
  if (long) return no("hard_words", `"${long}" is a hard word for a young child.`);
  if (rules.noIntro && /\b(?:i'?m maya|i am maya|my name is maya)\b|\bwe'?re doing\b.*\btoday\b|\bwhere do you want to start\b/i.test(text)) {
    return no("reintroduces", "The opening already said who Maya is and the question: answer what the child said instead.");
  }
  if (rules.noBoard && /\b(?:board|look|watch|see|show me|follow along)\b/i.test(text)) return no("board_words", "The child cannot see the board: use spoken words only.");
  if (columnSentenceTruth(text, rules) === false) return no("false_equation", `"${sentence}" misstates the heard operation or the column step.`);
  const compared = falseComparison(text);
  if (compared) return no("false_equation", `"${compared}" is not true.`);
  const deed = rules.childDid ? falseDeed(text, rules.childDid) : null;
  if (deed) return no("false_equation", `"${sentence}" is not true: ${deed}.`);
  const question = /\?\s*$/.test(text);
  const equations = equationsOf(text);
  for (const e of equations) {
    const holds = equationHolds(e);
    if (!question && holds === false && !e.negated) return no("false_equation", `"${sentence}" says a false equation.`);
    if (!question && holds === true && e.negated) return no("false_equation", `"${sentence}" calls a true equation false.`);
    const hidden = within(e.result, rules.answer) || within(e.result, rules.forbidden);
    if (!e.negated && (rules.hidden ?? []).includes(equationKey(e)) && !rules.shownEquations.includes(equationKey(e))) {
      return no("reveals_step", `"${sentence}" works out a step the child has not done: never say its result.`);
    }
    if (hidden && !e.negated && !rules.equalForms?.includes(e.result.key) && !rules.shownEquations.includes(equationKey(e))) {
      return no(within(e.result, rules.answer) ? "reveals_answer" : "reveals_step", `"${e.result.text}" is a value the child has not found yet: never say it.`);
    }
  }
  const claims = /\b(?:answer|result|equals|makes|gives|you get|you got|it'?s)\b|=/i.test(text);
  const tokens = sayNumbers(text);
  if ((rules.openSteps ?? []).some((st) => stepLeak(tokens, st))) return no("reveals_step", `"${sentence}" works out a step the child has not done: never say its result.`);
  const places = placed(text);
  const literalText = text.replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const literal = literalValues(literalText);
  for (const st of rules.openSteps ?? []) {
    if (!literal.some((value) => sameSayValue(value, st.result))) continue;
    const placeNamed = st.place && (new RegExp(`\\b${st.place}\\b`, "i").test(text) ||
      places.some(([value, place]) => place === st.place && sameSayValue(numberValue(value), st.result)));
    if (!st.current && !placeNamed) continue;
    const heard = rules.confirming ?? rules.mustAsk;
    const confirmation = heard && question && sameSayValue(heard, st.result) && literal.every((value) => sameSayValue(value, heard)) && /^(?:did you say|are you saying|do you mean)\b/i.test(text.trim());
    const planned = rules.shownSentences?.some((line) => line.replace(/[’]/g, "'").trim() === text.trim());
    if (!planned && !confirmation && !operandQuestion(literalText, literal, st.operands)) {
      return no("reveals_step", `"${sentence}" states or assigns a result the child has not found yet. Ask only about the step's operands.`);
    }
  }
  if (rules.answerPlaces?.length && rules.answerPlaces.every(([d, p]) => places.some(([n, q]) => n === d && q === p))) {
    return no("reveals_answer", `"${sentence}" says the answer as its places: the child has not found it yet.`);
  }
  const judged = withoutPartPraise(text, rules.ownPart);
  if ((rules.stance === "wrong" && AFFIRM_WORDS.test(judged.replace(DENIED, " "))) || (rules.stance === "none" && index === 0 && !rules.trueRemark && AFFIRM_START.test(text.trim()))) {
    return no("wrong_stance", "The child's answer is not right this turn: do not call it right or the step done.");
  }
  if ((rules.stance === "wrong" || rules.stance === "none") && movesTo(text, rules.laterPlaces ?? [])) {
    return no("wrong_stance", "The step is not done yet: stay on it, do not move to the next one.");
  }
  if (rules.stance === "right" && NEGATE_WORDS.test(text.trim())) return no("wrong_stance", "The child's answer is right this turn: do not say it is wrong.");
  if (rules.stance === "wrong" && deniesWrongMixed(text.trim(), rules.wrong)) return { ok: true, sentences: [sentence] };
  const own = rules.ownPart;
  const ownPart = !own ? null : own.wholeRight ? own.whole : tokens.some((t) => t.key === own.whole) ? null : own.fraction;
  for (const t of sayNumbers(text)) {
    if (rules.equalForms?.includes(t.key) || t.key === ownPart) continue;
    if (within(t, rules.answer)) return no("reveals_answer", `"${t.text}" is the answer: the child has not found it yet.`);
    if (within(t, rules.forbidden) && !(within(t, rules.shown) && !claims)) return no("reveals_step", `"${t.text}" is the value of a step the child has not done: never say it.`);
    if (!within(t, rules.allowed) && !within(t, rules.shown)) return no("number_not_allowed", `"${t.text}" is not a number of this question or this turn: use only the numbers in the brief.`);
  }
  if (rules.wrong.length > 0 && !rules.accepting) {
    if (index === 0 && AFFIRM.test(text.trim())) return no("affirms_wrong", "The child's answer is not right: do not start with a yes.");
    const says = sayNumbers(text).some((t) => within(t, rules.wrong));
    if (says && /\b(?:is right|is correct|you got it|that's right|good job)\b/i.test(judged) && !/\b(?:not|isn't|n't)\b/i.test(text)) return no("affirms_wrong", "Never call the child's wrong answer right.");
  }
  return { ok: true, sentences: [sentence] };
}

export function checkSay(say: string, rules: SayRules): SayVerdict {
  const sentences = sentencesOf(say);
  if (sentences.length === 0) return { ok: false, reason: "empty", detail: "Maya needs words for this turn.", sentence: 0 };
  if (sentences.length > SAY_SENTENCES) {
    return { ok: false, reason: "too_many_sentences", detail: `Say at most ${SAY_SENTENCES} sentences. This has ${sentences.length}: ${sentences.map((x, i) => `(${i + 1}) ${x}`).join(" ")} Drop one, or join two with a comma, and keep the question at the end.`, sentence: SAY_SENTENCES };
  }
  const words = wordsIn(say).length;
  if (words > rules.wordLimit) return { ok: false, reason: "too_long", detail: `Say at most ${rules.wordLimit} words (this has ${words}).`, sentence: sentences.length - 1 };
  for (const [i, x] of sentences.entries()) {
    const v = checkSentence(x, rules, i);
    if (!v.ok) return v;
  }
  if (revealsOpenStep(say, rules)) {
    return { ok: false, reason: "reveals_step", detail: "The reply combines an open step's operands and result across sentences.", sentence: sentences.length - 1 };
  }
  const places = placed(say);
  if (rules.answerPlaces?.length && rules.answerPlaces.every(([d, p]) => places.some(([n, q]) => n === d && q === p))) {
    return { ok: false, reason: "reveals_answer", detail: "The reply says the open answer as its places across sentences.", sentence: sentences.length - 1 };
  }
  if (rules.closing && sentences.some((x) => /\?\s*$/.test(x) || /^(?:tell me|can you|could you|what|which|how)\b/i.test(x))) {
    return { ok: false, reason: "close_asks", detail: "This reply ends the call: say a short goodbye and ask nothing.", sentence: sentences.length - 1 };
  }
  if (rules.needsSubstance && !sentences.some((x) => /\?\s*$/.test(x) || MATH_WORD.test(x) || sayNumbers(x).length > 0)) {
    return { ok: false, reason: "empty_reply", detail: "Answer the child's math: say what is right or wrong about it, or ask about the step. Praise alone answers nothing.", sentence: 0 };
  }
  if (rules.noQuestion && sentences.some((x) => /\?\s*$/.test(x))) {
    return { ok: false, reason: "close_asks", detail: "Show this step of the easier example yourself, with its result: ask the child nothing until the example ends.", sentence: sentences.length - 1 };
  }
  if (rules.mustAsk && !sayNumbers(say).some((t) => sameSayValue(t, rules.mustAsk!))) {
    return { ok: false, reason: "missing_number", detail: `Ask if the child said ${rules.mustAsk.key}.`, sentence: 0 };
  }
  return { ok: true, sentences };
}

export function trimSay(say: string, wordLimit: number, curly = true): string {
  const sentences = sentencesOf(say);
  const kept: string[] = [];
  let words = 0;
  for (const x of sentences) {
    const n = wordsIn(x).length;
    if (kept.length >= SAY_SENTENCES || n > SENTENCE_WORDS || words + n > wordLimit) break;
    kept.push(x);
    words += n;
  }
  if (kept.length === 0) return say.trim();
  const question = sentences.at(-1)!;
  const q = wordsIn(question).length;
  if (kept.length < sentences.length && /\?\s*$/.test(question) && q <= SENTENCE_WORDS && wordsIn(kept[0]).length + q <= wordLimit) {
    const correction = sentences.slice(1, -1).find((x) => /\b(?:not|isn't|aren't|no)\b|n't\b/i.test(curly ? x.replace(/[’]/g, "'") : x));
    const n = correction ? wordsIn(correction).length : 0;
    return [kept[0], ...(correction && wordsIn(kept[0]).length + n + q <= wordLimit && n <= SENTENCE_WORDS ? [correction] : []), question].join(" ");
  }
  return kept.join(" ");
}

export const INSTRUCTION = /^(?:now\s+|so\s+|okay,?\s+|next,?\s+|please\s+|can you\s+)?(?:try|tell me|say|write|look at|take|find|work out|subtract|add|count|put|show me|let'?s (?:try|work|find|subtract|add|do|look))\b/i;

export function endsWithAsk(text: string, named = true): boolean {
  const xs = sentencesOf(text);
  const last = xs.at(-1);
  if (!last || !(/\?\s*$/.test(last) || INSTRUCTION.test(last))) return false;
  if (!named) return true;
  const names = (x: string | undefined) => !!x && (MATH_WORD.test(x) || PART_WORD.test(x) || sayNumbers(x).length > 0);
  return names(last) || names(xs.at(-2));
}
