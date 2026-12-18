import { OPERATOR_PATTERN, RELATION_PATTERN, operatorOf, relationOf } from "./math-words";
import { standardNumber, unreadNumberRuns } from "./say-check";

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const DENOMINATORS: Record<string, number> = {
  half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4, fifth: 5, fifths: 5, sixth: 6, sixths: 6,
  seventh: 7, sevenths: 7, eighth: 8, eighths: 8, ninth: 9, ninths: 9, tenth: 10, tenths: 10, twelfth: 12, twelfths: 12, hundredth: 100, hundredths: 100,
};

const alternatives = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length).join("|");
const W99 = String.raw`(?:(?:${alternatives(TENS)})(?:[- ](?:${alternatives(SMALL.slice(1, 10))}))?|(?:${alternatives(SMALL)}))\b`;
const UNIT = String.raw`(?:hundred thousands?|ten thousands?|ones?|tens?|hundreds?|thousands?)\b`;
const DENOMINATOR = String.raw`(?:${alternatives(Object.keys(DENOMINATORS))})\b`;
const HUNDREDS = String.raw`(?:(?:${W99}|an?)\s+hundred\b(?:\s+(?:and\s+)?${W99})?)`;
const COMPOUND = String.raw`(?:(?:${HUNDREDS}|${W99}|an?)\s+thousand\b\s+(?:and\s+)?(?:${HUNDREDS}|${W99})|(?:${W99}|an?)\s+hundred\b\s+(?:and\s+)?${W99})(?![-\w])(?!\s+(?:${UNIT}|${DENOMINATOR}))`;
const NUM = String.raw`(?:\d+(?:\.\d+)?(?!\.?\d)|${W99})`;
const FRACTION = String.raw`(?:\d+|${W99}|an?)[\s-]+${DENOMINATOR}`;
const QUANTITY = String.raw`(?:(?:${NUM}|an?)\s+${UNIT})(?:\s+(?:and\s+)?(?:${NUM}|an?)\s+${UNIT})*`;
const OP = OPERATOR_PATTERN;
const REL = RELATION_PATTERN;
const TOKEN = new RegExp(String.raw`(${FRACTION})|(${COMPOUND})|(${QUANTITY})|(${NUM})(?!\s+${UNIT})|(${OP})(?=\s|\d|\(|$)|(${REL})(?=\s|\d|\(|$)|([()])|([a-z']+|[^\sa-z0-9])`, "gi");

export const NUMBER_SAID = String.raw`(?:\d+(?:\.\d+)?|(?:${W99}|hundred\b|thousand\b)(?:[\s-]+(?:and\s+)?(?:${W99}|hundred\b|thousand\b))*)`;

type Item =
  | { kind: "term"; value: number; unit: boolean; place?: number; word?: true; fraction?: true; ambiguous?: true; joined?: true }
  | { kind: "op"; op: "+" | "-" | "*" | "/" }
  | { kind: "rel"; negated: boolean; eq: boolean; now: boolean }
  | { kind: "open" }
  | { kind: "close" }
  | { kind: "other"; word?: string };

export function numberOf(word: string): number | null {
  const w = word.toLowerCase().trim();
  if (/^\d+(?:\.\d+)?$/.test(w)) return Number(w);
  if (w === "a" || w === "an") return 1;
  return standardNumber(w);
}

function fractionOf(text: string): number | null {
  const m = /^(.*?)[\s-]+([a-z]+)$/i.exec(text.trim());
  if (!m) return null;
  const n = numberOf(m[1]);
  const d = DENOMINATORS[m[2].toLowerCase()];
  return n === null || !d ? null : n / d;
}

const PLACE: Record<string, number> = { one: 1, ten: 10, hundred: 100, thousand: 1000, "ten thousand": 10000, "hundred thousand": 100000 };

function quantityParts(text: string): { n: number; place: number }[] | null {
  const parts: { n: number; place: number }[] = [];
  const re = new RegExp(String.raw`(${NUM}|an?)\s+(hundred thousand|ten thousand|one|ten|hundred|thousand)s?\b`, "gi");
  for (const m of text.toLowerCase().replace(/\band\b/g, " ").matchAll(re)) {
    const n = numberOf(m[1]);
    if (n === null) return null;
    parts.push({ n, place: PLACE[m[2]] });
  }
  return parts.length ? parts : null;
}

const unsafeValue = (v: number) => !Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER;

export type ArithOp = "+" | "-" | "*" | "/";

export function exactValue(values: readonly number[], ops: readonly ArithOp[]): number | null {
  if (values.length === 0 || values.length !== ops.length + 1) return null;
  if (ops.length === 0) return unsafeValue(values[0]) ? null : values[0];
  if (!values.every((v) => Number.isSafeInteger(v))) return null;
  let total = 0;
  let term = values[0];
  let sign = 1;
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    const next = values[k + 1];
    if (op === "*") term *= next;
    else if (op === "/") { if (next === 0 || term % next !== 0) return null; term /= next; }
    else { total += sign * term; sign = op === "+" ? 1 : -1; term = next; }
    if (!Number.isSafeInteger(term) || !Number.isSafeInteger(total)) return null;
  }
  const value = total + sign * term;
  return Number.isSafeInteger(value) ? value : null;
}

export function placeDigitsSaid(sentence: string): { n: number; place: number }[][] {
  const text = sentence.replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const groups: { n: number; place: number }[][] = [];
  const into = new RegExp(String.raw`(${NUM})\s+(?:in|into|for|at|on)\s+(?:the\s+)?(hundred thousand|ten thousand|one|ten|hundred|thousand)s?\b`, "gi");
  const rest = text.replace(into, (_m, n: string, place: string) => {
    const v = numberOf(n);
    if (v !== null) groups.push([{ n: v, place: PLACE[place.toLowerCase()] }]);
    return " ; ";
  });
  for (const m of rest.matchAll(new RegExp(QUANTITY, "gi"))) {
    const parts = quantityParts(m[0]);
    if (parts) groups.push(parts);
  }
  return groups;
}

function itemsOf(sentence: string, cuts?: Set<number>, where?: { text: string; spans: [number, number][] }): Item[] {
  const said = sentence.replace(/[−–]/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/,(?=\s*(?:ones?|tens?|hundreds?|thousands?)\b)/gi, " ¦ ");
  const commas = [...said.matchAll(/,/g)].map((m) => m.index!);
  let text = said.replace(/,/g, " ");
  for (const run of unreadNumberRuns(text)) text = `${text.slice(0, run.at)}¤${" ".repeat(run.end - run.at - 1)}${text.slice(run.end)}`;
  const items: Item[] = [];
  let end = 0;
  if (where) where.text = said;
  let span: [number, number] = [0, 0];
  const place = () => { if (where) while (where.spans.length < items.length) where.spans.push(span); };
  for (const m of text.matchAll(TOKEN)) {
    place();
    span = [m.index!, m.index! + m[0].length];
    while (cuts && commas.length && commas[0] < m.index!) if (commas.shift()! >= end) cuts.add(items.length);
    end = m.index! + m[0].length;
    if (m[1]) {
      const v = fractionOf(m[1]);
      items.push(v === null ? { kind: "other", word: m[1].toLowerCase() } : { kind: "term", value: v, unit: false, fraction: true });
    } else if (m[2]) {
      const v = numberOf(m[2]);
      items.push(v === null ? { kind: "other" } : { kind: "term", value: v, unit: false, word: true });
    } else if (m[3]) {
      const parts = quantityParts(m[3]);
      const places = [...new Set((parts ?? []).map((x) => x.place))];
      const ambiguous = /\b(?:hundred|thousand)s?\s+and\s+[a-z]/i.test(m[3]) && !/^\d/.test(m[3].trim());
      items.push(parts === null ? { kind: "other" } : { kind: "term", value: parts.reduce((t, x) => t + x.n * x.place, 0), unit: true, ...(places.length === 1 && parts.length === 1 ? { place: places[0] } : {}), ...(ambiguous ? { ambiguous: true as const } : {}), ...(parts.length > 1 && /\band\b/i.test(m[3]) ? { joined: true as const } : {}) });
    } else if (m[4]) {
      const v = numberOf(m[4]);
      const prev = items.at(-1);
      const pronoun = m[4].toLowerCase() === "one" && prev?.kind === "other" && !!prev.word && DETERMINERS.has(prev.word);
      items.push(v === null || pronoun ? { kind: "other", word: m[4].toLowerCase() } : { kind: "term", value: v, unit: false, ...(/^\d/.test(m[4]) ? {} : { word: true as const }) });
    } else if (m[5]) {
      const w = m[5].toLowerCase();
      if (w === "x" && items.at(-1)?.kind !== "term" && items.at(-1)?.kind !== "close") { items.push({ kind: "other", word: "x" }); continue; }
      if (/^groups? of$/.test(w) && items.at(-1)?.kind !== "term") { items.push({ kind: "other", word: "groups" }); continue; }
      items.push({ kind: "op", op: operatorOf(w) ?? "-" });
    } else if (m[6]) {
      const r = m[6].toLowerCase();
      const said = relationOf(r) ?? { negated: /not|n't/.test(r), now: /\bnow\b|becom|became|turn/.test(r) };
      items.push({ kind: "rel", negated: said.negated, eq: r === "=", now: said.now });
    } else if (m[7]) {
      items.push({ kind: m[7] === "(" ? "open" : "close" });
    } else {
      const word = m[8]?.toLowerCase();
      if (word === "¦") continue;
      if (word === "¤") { items.push({ kind: "term", value: NaN, unit: false, word: true }); continue; }
      if (word === "the" && items.at(-1)?.kind === "op") continue;
      items.push({ kind: "other", word });
    }
  }
  place();
  return items;
}

export const REMAINDER_SAID = String.raw`\b(${NUMBER_SAID})\s*(?:÷|\/|divided by)\s*(${NUMBER_SAID})\s*(?:=|is|equals|makes)\s*(${NUMBER_SAID})\s*(?:with a remainder of|with remainder|remainder|R|r)\s*(${NUMBER_SAID})(?![\w.]*\d)`;

const DETERMINERS = new Set(["this", "that", "each", "every", "which", "another", "next", "last", "first", "other", "any", "no", "new", "same", "easier", "harder", "tricky", "hard", "easy"]);

const COUNT_WORDS = new Set(["more", "less", "fewer", "bigger", "smaller", "greater", "larger", "away", "apart", "times", "counts", "numbers"]);
const OBJECT_WORDS = new Set(["steps", "step", "jumps", "jump", "fingers", "finger", "blocks", "block", "sticks", "stick", "bundles", "bundle", "rods", "rod", "cubes", "cube"]);
const COMPARE: Record<string, 1 | -1> = { more: 1, bigger: 1, greater: 1, larger: 1, higher: 1, less: -1, fewer: -1, smaller: -1, lower: -1 };
const compareSign = (word: string): 1 | -1 | 0 => (Object.hasOwn(COMPARE, word) ? COMPARE[word] : 0);

interface Side { at: number; value: number; units: boolean; place: number | null; next: number; ops: boolean; sums: boolean }

const wordAt = (items: readonly Item[], at: number): string => {
  const it = items[at];
  return it?.kind === "other" ? it.word ?? "" : "";
};

function sideReader(items: readonly Item[]) {
  const read = new Set<number>();
  const primary = (at: number): { value: number; units: boolean; place: number | null; next: number } | null => {
    const it = items[at];
    if (it?.kind === "term") return { value: it.value, units: it.unit, place: it.place ?? null, next: at + 1 };
    if (it?.kind === "open") {
      const inner = side(at + 1);
      if (!inner || items[inner.next]?.kind !== "close") return null;
      read.add(at).add(inner.next);
      return { value: inner.value, units: inner.units, place: null, next: inner.next + 1 };
    }
    return null;
  };
  const side = (at: number): Side | null => {
    const first = primary(at);
    if (!first) return null;
    const values = [first.value];
    const signs: ("+" | "-" | "*" | "/")[] = [];
    let units = first.units;
    let place = first.place;
    let next = first.next;
    let ops = items[at]?.kind === "open";
    let joined = items[at]?.kind === "term" && (items[at] as Extract<Item, { kind: "term" }>).joined === true;
    while (items[next]?.kind === "op") {
      const t = primary(next + 1);
      if (!t) break;
      ops = true;
      joined ||= items[next + 1]?.kind === "term" && (items[next + 1] as Extract<Item, { kind: "term" }>).joined === true;
      signs.push((items[next] as Extract<Item, { kind: "op" }>).op);
      values.push(t.value);
      units ||= t.units;
      place = null;
      next = t.next;
    }
    const value = joined && signs.length > 0 ? NaN : exactValue(values, signs) ?? NaN;
    return { at, value, units, place, next, ops, sums: signs.length > 0 && signs.every((x) => x === "+") && items[at]?.kind !== "open" };
  };
  const full = (at: number): Side | null => {
    const s = side(at);
    const fraction = items[at]?.kind === "term" && (items[at] as Extract<Item, { kind: "term" }>).fraction === true;
    if (s && !s.ops && fraction && wordAt(items, s.next) === "of") {
      const whole = side(s.next + 1);
      if (whole) { const v = s.value * whole.value; return { ...whole, at, value: Number.isInteger(v) && !unsafeValue(v) ? v : NaN, place: null, ops: true, sums: false }; }
    }
    if (!s || s.ops || !OBJECT_WORDS.has(wordAt(items, s.next)) || wordAt(items, s.next + 1) !== "of") return s;
    const unit = side(s.next + 2);
    if (!unit || unit.ops) return s;
    return { ...s, value: exactValue([s.value, unit.value], ["*"]) ?? NaN, units: true, place: null, next: unit.next };
  };
  return { side, full, read };
}

function digitValue(items: readonly Item[], s: Side): number | null | undefined {
  const it = items[s.at];
  if (s.ops || it?.kind !== "term" || it.unit || !Number.isInteger(it.value) || it.value > 9 || it.value < 0) return undefined;
  const before = wordAt(items, s.at - 1) === "the" ? s.at - 2 : s.at - 1;
  if (wordAt(items, before) !== "of" || !["value", "worth"].includes(wordAt(items, before - 1))) return undefined;
  const digit = String(it.value);
  const named = [...new Set(items.flatMap((x) => (x.kind === "term" && !x.unit && Number.isInteger(x.value) && x.value >= 10 ? [String(x.value)] : [])))];
  const holds = named.filter((n) => n.split(digit).length === 2);
  if (holds.length !== 1) return null;
  return it.value * 10 ** (holds[0].length - 1 - holds[0].indexOf(digit));
}

export function falseClaims(sentence: string, op?: "add" | "subtract", trades: readonly number[] = []): string[] {
  return readClaims(sentence, op, trades).problems;
}

const LINK_WORDS = new Set(["and", "so", "then", "now", "next", "first", "because", "in", "on", "at", "the", "we", "you", "it", "yes", "okay", "ok", "here", "also", "too", "from", "to", "for", "with", "is", "are", "what", "get", "gives", "make", "makes", "left", "if", "when", "after", "before", "this", "that's", "but"]);
export const ENCLOSING = /^(?:not|never|no|nor|neither|false|untrue|wrong|that|if|whether|unless|suppose|pretend|imagine|when|where|in|for|on|at|with|without|during|instead|rather|than|example|easier|maybe|might|could|would|should|wish|doubt)$/;
const NEW_CLAUSE = new Set(["so", "then", "because", "cause", "cuz", "before", "after", "and", "but", "when", "while", "since", "which", "until", "or", "as"]);

export interface KindRead { problem: string; text: string; at: number; end: number }

const NUMBER_WORDS = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|half|halves|third|thirds|quarter|quarters|fourth|fourths|fifth|fifths|sixth|sixths|eighth|eighths|tenth|tenths)$/;
const OPERATOR_WORD = /^(?:plus|minus|times|divided|multiplied|over|point|squared|cubed|percent|[+\-×x÷*/=<>^%])$/;
const numberish = (w: string) => /^(?:\d|@\d)/.test(w) || NUMBER_WORDS.test(w);

export function fullRead(text: string, at: number, end: number): boolean {
  const lower = text.toLowerCase().replace(/[’]/g, "'");
  const tokens = (piece: string) => piece.match(/@\d|\d+(?:\.\d+)?|[a-z']+|[^\s\da-z']/g) ?? [];
  const marks = [...lower.slice(0, at).matchAll(/[;:!?]|\.(?!\d)|,(?!\d{3})/g)].map((m) => m.index! + 1);
  if (/\d[.,]$/.test(lower.slice(0, at))) return false;
  const lead = tokens(lower.slice(marks.length ? Math.max(...marks) : 0, at));
  const last = lead.at(-1);
  if (last !== undefined && (numberish(last) || OPERATOR_WORD.test(last) || /^(?:negative|positive)$/.test(last))) return false;
  if (last !== undefined && (last === "of" || RELATION_WORDS.has(last))) return false;
  const claim = tokens(lower.slice(at, end));
  const first = claim[0];
  if (last !== undefined && first !== undefined && NUMBER_WORDS.test(first) && (last === "the" || !LINK_WORDS.has(last))) return false;
  const before = lower.slice(0, marks.length ? Math.max(...marks) : 0);
  if (lead.some((w) => w === "and") && claim.some((w) => /^(?:makes?|gives?)$/.test(w)) && tokens(before).some(numberish)) return false;
  if (lead.some((w) => (ENCLOSING.test(w) && w !== "that") || w === "not" || /n't$/.test(w) || w === "true" || w === "false")) return false;
  if (/^(?:\.\d|,\d)/.test(lower.slice(end))) return false;
  const rest = tokens(lower.slice(end));
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (/^[;:.!?]$/.test(w)) return true;
    if (w === "," || NEW_CLAUSE.has(w)) {
      let j = k + 1;
      while (rest[j] === "," || rest[j] === "a" || rest[j] === "an") j++;
      const next = rest[j];
      return next === undefined || !(numberish(next) || OPERATOR_WORD.test(next));
    }
    if (numberish(w) || OPERATOR_WORD.test(w)) return false;
  }
  return true;
}

export function guardedProblems(reads: readonly (string | KindRead)[]): string[] {
  return reads.flatMap((r) => (typeof r === "string" ? [r] : fullRead(r.text, r.at, r.end) ? [r.problem] : []));
}
const RELATION_WORDS = new Set(["greater", "less", "more", "fewer", "bigger", "smaller", "larger", "higher", "lower", "than", "same", "equal", "twice", "double", "half"]);

export interface ColumnSum { terms: readonly number[]; place: number }

export function unsafeNumberSaid(sentence: string): boolean {
  return [...sentence.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].some((m) => m[0].replace(".", "").replace(/^0+/, "").length > 15);
}


export function readClaims(sentence: string, op?: "add" | "subtract", trades: readonly number[] = [], columns: readonly ColumnSum[] = []): { problems: string[]; unread: string[] } {
  const joined = readClaimsOnce(sentence, op, trades, columns);
  if (!/,\s*(?:and|or|but)\b/i.test(sentence)) return joined;
  const split = readClaimsOnce(sentence.replace(/,(?=\s*(?:and|or|but)\b)/gi, ", ¦"), op, trades, columns);
  if (joined.problems.length && split.problems.length) return joined;
  const unread = [...new Set([...joined.unread, ...split.unread])];
  if (!joined.problems.length && !split.problems.length) return { problems: [], unread };
  return { problems: [], unread: [...unread, ...[...sentence.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]), "a clause after \", and\" that code reads two ways"] };
}

function readClaimsOnce(sentence: string, op?: "add" | "subtract", trades: readonly number[] = [], columns: readonly ColumnSum[] = []): { problems: string[]; unread: string[] } {
  if (unsafeNumberSaid(sentence)) return { problems: [], unread: [...sentence.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]) };
  const problems: string[] = [];
  sentence = sentence.replace(new RegExp(REMAINDER_SAID, "gi"), (all, a: string, b: string, q: string, r: string) => {
    const [x, y, z, w] = [a, b, q, r].map(numberOf);
    if (x === null || y === null || z === null || w === null) problems.push(`it has a remainder code cannot read: "${all}"`);
    else if (!(y > 0 && x === y * z + w && w < y)) problems.push(`${x} divided by ${y} is not ${z} remainder ${w}`);
    return " ";
  });
  sentence = sentence.replace(/,\s*(?:and\s+)?(?:which|that)\s+(?:is|are)\b/gi, " is").replace(/,\s*(?:and\s+)?that['’]s\b/gi, " is");
  const cuts = new Set<number>();
  const where = { text: "", spans: [] as [number, number][] };
  const items = itemsOf(sentence, cuts, where);
  const { full, read } = sideReader(items);
  const sentenceWide = problems.length;
  const owner: { from: number; to: number }[] = [];
  let claimFrom = 0;
  const own = (to: number) => {
    owner.length = Math.min(owner.length, Math.max(0, problems.length - sentenceWide));
    while (owner.length < problems.length - sentenceWide) owner.push({ from: claimFrom, to });
  };
  const used = new Set<number>();
  const ends: number[] = [];
  const mark = (from: number, to: number) => { for (let k = from; k < to; k++) used.add(k); ends.push(to); };
  const unread: string[] = [];
  let i = 0;
  let eqSeen = 0;
  let eqRead = 0;
  for (const it of items) if (it.kind === "rel" && it.eq) eqSeen++;
  if (items.some((x) => x.kind === "term" && Number.isFinite(x.value) && !Number.isInteger(x.value) && x.fraction !== true) && items.some((x) => x.kind === "rel")) problems.push("it has a decimal code cannot read");
  const inPlace = (a: Side, b: Side): boolean =>
    (a.sums && !a.units && b.place !== null && a.value * b.place === b.value) || (b.sums && !b.units && a.place !== null && b.value * a.place === a.value);
  const termsOf = (x: Side) => items.slice(x.at, x.next).flatMap((t) => (t.kind === "term" ? [t.value] : [])).sort((p, q) => p - q).join();
  const ownColumn = (sum: Side, place: number) => columns.some((c) => c.place === place && [...c.terms].sort((p, q) => p - q).join() === termsOf(sum));
  const boundInPlace = (a: Side, b: Side): boolean =>
    (a.sums && !a.units && b.place !== null && a.value * b.place === b.value && ownColumn(a, b.place)) || (b.sums && !b.units && a.place !== null && b.value * a.place === a.value && ownColumn(b, a.place));
  const trade = (a: Side, b: Side): boolean => {
    if (!a.units && !b.units) return op === "add" ? b.value === a.value - 10 || b.value === a.value + 1 : b.value === a.value + 10 || b.value === a.value - 1;
    const place = a.place ?? b.place;
    if (place === null || (a.units && b.units && a.place !== b.place)) return false;
    const aValue = a.units ? a.value : a.value * place;
    const bValue = b.units ? b.value : b.value * place;
    const gainsTen = place === 1 ? op !== "add" : op === "add";
    const delta = place === 1 ? 10 : place;
    if (place > 1 && op !== "add" && aValue === 0 && (bValue === 10 * place || bValue === 9 * place)) return true;
    if (place > 1 && op !== "add" && trades.includes(bValue / place) && (bValue === aValue + 10 * place || bValue === aValue + 9 * place)) return true;
    return gainsTen ? bValue === aValue + delta : bValue === aValue - delta;
  };
  const valued = (s: Side): Side | null => {
    const v = digitValue(items, s);
    return v === undefined ? s : v === null ? null : { ...s, value: v, units: true, place: null };
  };
  const namedDigit = (s: Side): boolean => {
    const it = items[s.at];
    if (s.ops || it?.kind !== "term" || it.unit || it.fraction || !Number.isInteger(it.value) || it.value < 0 || it.value > 9) return false;
    if (digitValue(items, s) !== undefined) return false;
    for (let k = s.at - 1; k >= 0 && k >= s.at - 3; k--) {
      const w = items[k];
      if (w?.kind !== "other" || !w.word || /^[;:.!?]$/.test(w.word) || cuts.has(k + 1)) return false;
      if (w.word === "the") return true;
      if (LINK_WORDS.has(w.word)) return false;
    }
    return false;
  };
  const than = (at: number): Side | null => (wordAt(items, at) !== "than" ? null : full(wordAt(items, at + 1) === "the" ? at + 2 : at + 1));
  const near = (x: number, y: number) => Math.abs(x - y) < 1e-9;
  const isTerm = (k: number) => items[k]?.kind === "term";
  const isFraction = (k: number) => items[k]?.kind === "term" && (items[k] as Extract<Item, { kind: "term" }>).fraction === true;
  const signedAt = (k: number) => items[k]?.kind === "op" || (items[k]?.kind === "other" && /^(?:negative|positive)$/.test((items[k] as { word?: string }).word ?? "")) ||
    (isTerm(k) && (isTerm(k - 1) || isTerm(k + 1))) || (wordAt(items, k) === "and" && ((isTerm(k - 1) && isFraction(k + 1)) || (isFraction(k - 1) && isTerm(k + 1))));
  const skipClaim = (relAt: number) => { const r = items[relAt]; if (r?.kind === "rel" && r.eq) eqRead++; };
  const stops = (k: number) => cuts.has(k + 1) || (items[k]?.kind === "other" && /^[;:.!?]$/.test((items[k] as { word?: string }).word ?? ""));
  const scopedBefore = (from: number): boolean => {
    for (let k = from - 1; k >= 0 && !stops(k); k--) {
      const it = items[k];
      if (it.kind === "rel" && it.negated) return true;
      if (it.kind === "other" && (ENCLOSING.test(it.word ?? "") || /n't$/.test(it.word ?? ""))) return true;
    }
    return false;
  };
  const scopedAfter = (to: number): boolean => {
    for (let k = to; k < items.length && !cuts.has(k); k++) {
      const it = items[k];
      if (it.kind !== "other") return false;
      const w = it.word ?? "";
      if (/^[;:.!?]$/.test(w) || NEW_CLAUSE.has(w)) return false;
      if (!LINK_WORDS.has(w)) return true;
    }
    return false;
  };
  const unscope = (pb: number, eb: number, from: number, to: number) => {
    problems.splice(pb);
    ends.splice(eb);
    for (let k = from; k < to; k++) used.delete(k);
    unread.push("a claim inside a scope or a negation");
  };
  while (i < items.length) {
    own(i);
    claimFrom = i;
    const left = full(i);
    if (!left || items[left.next]?.kind !== "rel") { i++; continue; }
    if (signedAt(i - 1) || scopedBefore(i)) {
      let k = left.next;
      while (items[k]?.kind === "rel") { skipClaim(k); const r = full(k + 1); if (!r) break; k = r.next; }
      i = Math.max(k, left.next + 1);
      continue;
    }
    const chain = [left];
    const rels: Extract<Item, { kind: "rel" }>[] = [];
    let at = left.next;
    let cutOff = false;
    while (items[at]?.kind === "rel") {
      const article = wordAt(items, at + 1) === "the";
      const named = article && items[at + 2]?.kind === "term" && (items[at + 2] as Extract<Item, { kind: "term" }>).word === true && !(items[at + 2] as Extract<Item, { kind: "term" }>).unit && items[at + 3]?.kind !== "op";
      const right = named ? null : full(at + (article ? 2 : 1));
      if (!right) break;
      if (signedAt(right.next)) { cutOff = true; at = right.next; break; }
      rels.push(items[at] as Extract<Item, { kind: "rel" }>);
      chain.push(right);
      at = right.next;
    }
    if (cutOff) {
      for (let k = left.next; k < at; k++) skipClaim(k);
      i = at;
      continue;
    }
    if (chain.length < 2) {
      const rel = items[left.next] as Extract<Item, { kind: "rel" }>;
      const sign = compareSign(wordAt(items, left.next + 1));
      const base = sign && !rel.now ? than(left.next + 2) : null;
      if (sign && base && signedAt(base.next)) { skipClaim(left.next); i = base.next; continue; }
      if (sign && base) {
        const [a, b] = [valued(left), valued(base)];
        if (a && b && !unsafeValue(a.value) && !unsafeValue(b.value)) {
          const [pb, eb] = [problems.length, ends.length];
          const holds = sign > 0 ? a.value > b.value + 1e-9 : a.value < b.value - 1e-9;
          if (holds === rel.negated) problems.push(`it says ${a.value} is ${rel.negated ? "not " : ""}${sign > 0 ? "more" : "less"} than ${b.value}`);
          else mark(left.at, base.next);
          if (scopedAfter(base.next)) unscope(pb, eb, left.at, base.next);
          if (rel.eq) eqRead++;
        }
        i = base.next;
        continue;
      }
      i = left.next + 1;
      continue;
    }
    const word = wordAt(items, at);
    const sign = compareSign(word);
    const base = sign && chain.length === 2 && !rels[0].now ? than(at + 1) : null;
    if (sign && (!base || signedAt(base.next))) {
      for (let k = left.next; k < at; k++) skipClaim(k);
      i = at;
      continue;
    }
    if (sign && base) {
      const [a, b, c] = [valued(chain[0]), valued(chain[1]), valued(base)];
      if (a && b && c && ![a, b, c].some((x) => unsafeValue(x.value))) {
        const [pb, eb] = [problems.length, ends.length];
        const holds = near(a.value, c.value + sign * b.value);
        if (holds === rels[0].negated) problems.push(`it says ${a.value} is ${rels[0].negated ? "not " : ""}${b.value} ${sign > 0 ? "more" : "less"} than ${c.value}`);
        else mark(chain[0].at, base.next);
        if (scopedAfter(base.next)) unscope(pb, eb, chain[0].at, base.next);
        if (rels[0].eq) eqRead++;
      }
      i = base.next;
      continue;
    }
    const unitSide = chain.find((c) => c.units && c.place !== null);
    const objects = OBJECT_WORDS.has(word) && wordAt(items, at + 1) !== "of" && (!chain.some((c) => c.units) || (!!unitSide && chain.every((c) => c === unitSide || (!c.units && c.value * unitSide.place! === unitSide.value))));
    const runsOn = objects || (COUNT_WORDS.has(word) && wordAt(items, at + 1) !== "than" && !chain.some((c) => c.units));
    if (runsOn && !rels.some((r) => r.eq)) { i = at; continue; }
    if (OBJECT_WORDS.has(word) && wordAt(items, at + 1) === "of" && chain.some((c) => c.units)) problems.push(`it counts ${word} with a size code cannot read`);
    const sides = chain.map(valued).map((x) => (x && unsafeValue(x.value) ? null : x));
    const before = problems.length;
    let unbound = false;
    let literal = true;
    for (let k = 0; k < rels.length; k++) {
      const [a, b] = [sides[k], sides[k + 1]];
      if (rels[k].eq) eqRead++;
      if (!a || !b) continue;
      if (!rels[k].now && (namedDigit(chain[k]) || namedDigit(chain[k + 1]))) { literal = false; continue; }
      const same = near(a.value, b.value);
      const traded = rels[k].now && trade(a, b);
      if (!same && !traded && inPlace(a, b) && !boundInPlace(a, b)) unbound = true;
      const equal = same || inPlace(a, b) || traded;
      if (!same && !rels[k].negated) literal = false;
      if (!rels[k].negated && !equal) problems.push(`it says ${a.value} and ${b.value} are the same`);
      if (rels[k].negated && same) problems.push(`it says ${a.value} and ${b.value} are not the same`);
    }
    const eb = ends.length;
    if (problems.length === before && sides.every((x) => x !== null) && !unbound && literal) mark(chain[0].at, at);
    if (scopedAfter(at)) unscope(before, eb, chain[0].at, at);
    i = at;
  }
  own(i);
  const kept = problems.filter((_, k) => {
    const o = owner[k - sentenceWide];
    if (k < sentenceWide || !o || o.to <= o.from) return true;
    const [at] = where.spans[o.from] ?? [0, 0];
    const [, end] = where.spans[Math.min(o.to, items.length) - 1] ?? [0, where.text.length];
    return fullRead(where.text, at, end);
  });
  if (kept.length < problems.length) unread.push("a claim code did not read in full");
  problems.splice(0, problems.length, ...kept);
  if (eqRead < eqSeen) unread.push("=");
  for (const [k, it] of items.entries()) {
    if ((it.kind === "open" || it.kind === "close") && !read.has(k)) unread.push(it.kind === "open" ? "(" : ")");
  }
  for (const k of used) {
    if (items[k]?.kind !== "term") continue;
    for (const n of [k - 1, k + 1]) {
      const it = items[n];
      const w = it?.kind === "other" ? it.word ?? "" : "";
      if (w && !used.has(n) && !LINK_WORDS.has(w)) unread.push(w);
    }
  }
  for (const e of new Set(ends)) {
    for (let k = e; k < items.length && !cuts.has(k); k++) {
      const it = items[k];
      if (used.has(k)) continue;
      if (it.kind !== "other") break;
      const w = it.word ?? "";
      if (/^[:;.!?]$/.test(w)) break;
      if (w && !LINK_WORDS.has(w)) { unread.push(w); break; }
    }
  }
  let termSeen = false;
  for (const [k, it] of items.entries()) {
    const word = it.kind === "other" ? it.word ?? "" : "";
    const relates = it.kind === "term" || it.kind === "rel" || it.kind === "op" || RELATION_WORDS.has(word) || (word === "so" && termSeen);
    if (it.kind === "term") termSeen = true;
    if (relates && (!used.has(k) || (it.kind === "term" && it.ambiguous))) unread.push(it.kind === "term" ? String(Math.round(it.value * 1e6) / 1e6) : it.kind === "rel" ? (it.eq ? "=" : it.negated ? "is not" : "is") : it.kind === "op" ? it.op : word);
  }
  return { problems, unread };
}

function scoped(text: string, at: number): boolean {
  let lead = text.slice(0, at).split(/[!?]|\.(?!\d)/).at(-1)!.replace(/[\s,;:]+/g, " ").trim();
  for (let k = 0; k < 4; k++) lead = lead.replace(/^(?:\{name\}|(?:now|so|next|then)\b)[\s!.]*/i, "").trim();
  return lead !== "";
}

const ANSWER_FILLERS = new Set(["the", "just", "exactly", "still", "now", "really", "actually"]);

export function answerProblems(sentence: string, answer: number): string[] {
  return answerClaims(sentence, answer).problems;
}

export function answerClaims(sentence: string, answer: number): { problems: string[]; read: { index: number; length: number }[] } {
  const problems: string[] = [];
  const read: { index: number; length: number }[] = [];
  if (unsafeNumberSaid(sentence)) return { problems, read };
  const text = sentence.replace(/[’]/g, "'");
  const after = /\b(?:the|your|our)\s+(?:whole\s+|final\s+|right\s+)?answer\s+(is not|isn't|is|equals|=|would be|will be|should be|must be)\s+([^,;:!?]*?)(?=[,;:!?]|\.(?!\d)|$)/gi;
  for (const m of text.matchAll(after)) {
    if (scoped(text, m.index!)) continue;
    const negated = /not|n't/.test(m[1]);
    const items = itemsOf(m[2]);
    const { full } = sideReader(items);
    let at = 0;
    while (ANSWER_FILLERS.has(wordAt(items, at))) at++;
    const s = full(at);
    if (!s || !Number.isSafeInteger(s.value) || s.next !== items.length) continue;
    const same = s.value === answer;
    if (same === negated) problems.push(`${s.value} is ${negated ? "" : "not "}the answer to the question`);
    else read.push({ index: m.index!, length: m[0].length });
  }
  const before = new RegExp(String.raw`(?:^|[^\w.])(${NUMBER_SAID})\s+(is not|isn't|is)\s+(?:the|your|our)\s+(?:whole\s+|final\s+|right\s+)?answer\b`, "gi");
  for (const m of text.matchAll(before)) {
    const lead = text.slice(0, m.index! + m[0].indexOf(m[1])).trim().split(/\s+/).at(-1)?.toLowerCase() ?? "";
    if (DETERMINERS.has(lead)) continue;
    if (/^(?:minus|plus|times|by|away|over|x)$|[+\-−–×÷*/]$/i.test(lead)) continue;
    const start = m.index! + m[0].indexOf(m[1]);
    let subject = text.slice(0, start).split(/[,;:!?]|\.(?!\d)/).at(-1)!.trim();
    for (let k = 0; k < 4; k++) subject = subject.replace(/^(?:\{name\}|(?:now|so|next|then)\b)[\s!.]*/i, "").trim();
    if (subject !== "") continue;
    if (scoped(text, start) || !/^\s*(?:[,;:!?]|\.(?!\d)|$)/.test(text.slice(m.index! + m[0].length))) continue;
    const n = numberOf(m[1]);
    if (n === null || !Number.isSafeInteger(n)) continue;
    const negated = /not|n't/.test(m[2]);
    if ((n === answer) === negated) problems.push(`${n} is ${negated ? "" : "not "}the answer to the question`);
    else {
      read.push({ index: start, length: m.index! + m[0].length - start });
    }
  }
  return { problems, read };
}
