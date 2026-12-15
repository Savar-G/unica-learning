// What a child's turn says in the checked multiplication lesson (#1154): the group counts and sizes it claims, a swap,
// an added instead of multiplied answer, an off-by-one group, and the measure unit of the product. multiply-lesson.ts reads them.
import type { MultiplyFacts } from "./checked-multiply";
import { committedText, saysGuess, wholeTurn, withoutExplanations } from "./numbers";

export const MULTIPLY_HELP = /^(?:i need help|can you help me|i (?:don't|do not) know how to start)[.?!]*$/i;
export const MULTIPLY_START = /^(?:i (?:still )?(?:don'?t|do not) (?:know(?: how to (?:start|multiply|make groups|do this))?|get it|understand(?: multiplication)?)|i(?:'m| am) (?:still )?(?:stuck|confused|new to multiplication)|i(?:'ve| have) never (?:multiplied|done multiplication|done this before)|(?:can you )?(?:teach me|explain) how to multiply)[.?!]*$/i;

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

function smallNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (s in NUMBER_WORDS) return NUMBER_WORDS[s];
  if (/^(?:one |a )?hundred$/.test(s)) return 100;
  const parts = s.split(/[\s-]+/);
  if (parts.length === 2 && parts[0] in NUMBER_WORDS && parts[1] in NUMBER_WORDS && NUMBER_WORDS[parts[0]] >= 20 && NUMBER_WORDS[parts[1]] < 10) {
    return NUMBER_WORDS[parts[0]] + NUMBER_WORDS[parts[1]];
  }
  return null;
}

const NUM_PAT = String.raw`(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)`;
/** A whole number up to 100, in digits or words ("twenty-four", "one hundred"). */
const NUMBER_PHRASE = String.raw`(?:\d+|(?:one |a )?hundred|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)`;
const NEGATION = /\b(?:not|no|never|isn't|aren't|wasn't|weren't|don't|doesn't|didn't|can't|cannot|won't)\b/;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface QuantityClaims {
  counts: number[];
  sizes: number[];
}

/** The group counts and group sizes the child states ("4 bags of 3", "each bag has 3 apples", "3 in each bag"). */
function quantityClaims(text: string, facts: MultiplyFacts): QuantityClaims {
  const lower = text.toLowerCase().replace(/[’']/g, "'").trim();
  const { context, product } = facts;
  const gPat = `(?:groups?|rows?|${escapeRe(context.groupNoun)}|${escapeRe(context.groupSingular)})`;
  const counts: number[] = [];
  const sizes: number[] = [];
  const read = (re: string, count: number | null, size: number | null) => {
    for (const m of lower.matchAll(new RegExp(re, "g"))) {
      if (count !== null) { const n = smallNumber(m[count]); if (n !== null) counts.push(n); }
      if (size !== null) { const n = smallNumber(m[size]); if (n !== null) sizes.push(n); }
    }
  };
  read(String.raw`\b(${NUM_PAT})\s+${gPat}\s+(?:of|with)\s+(${NUM_PAT})\b`, 1, 2);
  read(String.raw`\b(${NUM_PAT})\s+${gPat}[,\s]+(?:and\s+)?(${NUM_PAT})\s+(?:[a-z]+\s+){0,2}(?:in|on|per)\s+each\b`, 1, 2);
  read(String.raw`\b(${NUM_PAT})\s+(?:[a-z]+\s+){0,2}(?:in|on|per)\s+(?:each\s+|every\s+|a\s+|one\s+)?${gPat}\b`, null, 1);
  read(String.raw`\b(?:each|every|a|one)\s+${gPat}\s+(?:has|holds|gets|contains|carries|had)\s+(${NUM_PAT})\b`, null, 1);
  for (const m of lower.matchAll(new RegExp(String.raw`\b(${NUM_PAT})\s+${gPat}\b(?!\s+(?:of|with)\b)`, "g"))) {
    const n = smallNumber(m[1]);
    if (n !== null && n !== product) counts.push(n);
  }
  return { counts, sizes };
}

/**
 * Whether the child's stated groups contradict the question: "swapped" when the group count and group size trade
 * places in a story, "wrong" when a stated count or size is another number, null when nothing contradicts it.
 */
export function multiplyClaimConflict(text: string, facts: MultiplyFacts): "swapped" | "wrong" | null {
  const { groups, size, context } = facts;
  const { counts, sizes } = quantityClaims(text, facts);
  if (!context.contextual) {
    const either = (n: number) => n === groups || n === size;
    return counts.every(either) && sizes.every(either) ? null : "wrong";
  }
  const wrongCounts = counts.filter((n) => n !== groups);
  const wrongSizes = sizes.filter((n) => n !== size);
  if (wrongCounts.length === 0 && wrongSizes.length === 0) return null;
  return groups !== size && wrongCounts.every((n) => n === size) && wrongSizes.every((n) => n === groups) ? "swapped" : "wrong";
}

/** Detects whether the child swapped group count and group size in a contextual word problem. */
export function multiplySwappedContext(text: string, facts: MultiplyFacts): boolean {
  return multiplyClaimConflict(text, facts) === "swapped";
}

/** Detects whether the child identified the right group count and group size. */
export function multiplyIdentifiesGroups(text: string, facts: MultiplyFacts): boolean {
  const lower = text.toLowerCase().replace(/[’']/g, "'").trim();
  if (NEGATION.test(lower) || /\?$/.test(lower) || multiplyClaimConflict(text, facts)) return false;
  const { groups, size, context } = facts;
  const gPat = `(?:groups?|rows?|${escapeRe(context.groupNoun)}|${escapeRe(context.groupSingular)})`;
  const pairRe = new RegExp(String.raw`\b(${NUM_PAT})\s+${gPat}\s+(?:of|with)\s+(${NUM_PAT})\b`, "g");
  for (const m of lower.matchAll(pairRe)) {
    const g = smallNumber(m[1]);
    const s = smallNumber(m[2]);
    if (g === groups && s === size) return true;
    if (!context.contextual && g === size && s === groups) return true;
  }
  const andEach = new RegExp(String.raw`\b(${NUM_PAT})\s+${gPat}[,\s]+(?:and\s+)?(${NUM_PAT})\s+(?:[a-z]+\s+){0,2}(?:in|on|per)\s+each\b`, "g");
  for (const m of lower.matchAll(andEach)) {
    const g = smallNumber(m[1]);
    const s = smallNumber(m[2]);
    if (g === groups && s === size) return true;
    if (!context.contextual && g === size && s === groups) return true;
  }
  return false;
}

/** Detects whether the child explained repeated addition, skip counting, or multiplication for the groups. */
export function multiplyExplainsMeaning(text: string, facts: MultiplyFacts): boolean {
  const lower = text.toLowerCase().replace(/[’']/g, "'").trim();
  if (
    MULTIPLY_START.test(lower) ||
    MULTIPLY_HELP.test(lower) ||
    /\?$/.test(lower) ||
    NEGATION.test(lower) ||
    /\b(?:do not|not sure|no idea|confused|stuck|help|how do|what does|teach me|explain)\b/.test(lower)
  ) {
    return false;
  }
  const { groups, size } = facts;
  const countBy = new RegExp(String.raw`\b(?:skip[- ]?count(?:ing)?|count(?:ing)?)\s+(?:by|in)\s+(${NUM_PAT})(?:s|'s)?\b`).exec(lower);
  if (countBy) {
    const by = smallNumber(countBy[1]);
    return by === size || (!facts.context.contextual && by === groups);
  }
  const skipSequence = /\bskip[- ]?count(?:ing)?\s+(.*)/.exec(lower);
  if (skipSequence) {
    const counts = [...skipSequence[1].matchAll(new RegExp(String.raw`\b${NUMBER_PHRASE}\b`, "g"))].map((m) => smallNumber(m[0]));
    const follows = (by: number, steps: number) =>
      counts.length >= 2 && counts.length <= steps && counts.every((value, i) => value === (i + 1) * by);
    return follows(size, groups) || (!facts.context.contextual && follows(groups, size));
  }
  if (/\b(?:repeated addition|add equal groups)\b/.test(lower) &&
    !new RegExp(String.raw`\b${NUMBER_PHRASE}\b`).test(lower)) return true;
  const mulPair = new RegExp(
    String.raw`\bmultiply\s+(?:(${NUM_PAT})\s+(?:by|and|times)\s+(${NUM_PAT})|(?:the\s+)?(?:groups?|rows?|numbers?|them|both))\b`,
  ).exec(lower);
  if (mulPair) {
    if (!mulPair[1]) return true;
    const a = smallNumber(mulPair[1]);
    const b = smallNumber(mulPair[2]);
    if ((a === groups && b === size) || (a === size && b === groups)) return true;
  }
  const addTimes = new RegExp(String.raw`\badd\s+(${NUM_PAT})\s+(${NUM_PAT})\s+times\b`).exec(lower);
  if (addTimes) {
    const a = smallNumber(addTimes[1]);
    const b = smallNumber(addTimes[2]);
    if ((a === size && b === groups) || (!facts.context.contextual && a === groups && b === size)) return true;
  }
  const plusParts = lower.match(new RegExp(String.raw`\b${NUM_PAT}\b(?=\s*(?:\+|plus)\s*${NUM_PAT}\b)|(?<=(?:\+|plus)\s*)\b${NUM_PAT}\b`, "g"));
  if (plusParts && plusParts.length === groups && plusParts.every((p) => smallNumber(p) === size)) return true;
  if (!facts.context.contextual && plusParts && plusParts.length === size && plusParts.every((p) => smallNumber(p) === groups)) return true;
  return false;
}

/** Detects adding factors instead of multiplying (e.g. "3 plus 4 is 7" or bare "7" for 3 x 4). */
export function multiplyAdditiveError(text: string, groups: number, size: number, committedNumber: number | null): boolean {
  const product = groups * size;
  const sum = groups + size;
  if (sum === product) return false;
  const lower = text.toLowerCase();
  if (new RegExp(String.raw`\badd\s+${NUM_PAT}\s+${NUM_PAT}\s+times\b`).test(lower)) return false;
  const plusRe = new RegExp(String.raw`\b(${NUM_PAT})\s*(?:\+|plus)\s*(${NUM_PAT})\b`, "g");
  for (const m of lower.matchAll(plusRe)) {
    const x = smallNumber(m[1]);
    const y = smallNumber(m[2]);
    if ((x === groups && y === size) || (x === size && y === groups)) return true;
  }
  const addJoinRe = new RegExp(String.raw`\badd(?:ed|ing)?\s+(${NUM_PAT})\s+(?:and|to|with)\s+(${NUM_PAT})\b`, "g");
  for (const m of lower.matchAll(addJoinRe)) {
    const x = smallNumber(m[1]);
    const y = smallNumber(m[2]);
    if ((x === groups && y === size) || (x === size && y === groups)) return true;
  }
  return committedNumber !== null && committedNumber === sum;
}

export function multiplyOffByOne(committedNumber: number | null, groups: number, size: number): boolean {
  if (committedNumber === null) return false;
  const product = groups * size;
  if (committedNumber === product || committedNumber === groups + size) return false;
  return committedNumber === (groups - 1) * size || committedNumber === (groups + 1) * size ||
    committedNumber === groups * (size - 1) || committedNumber === groups * (size + 1);
}

/** Every written form of each measure unit, area forms before linear ones so "cm2" never reads as "cm". */
const UNIT_FORMS: readonly [string, string][] = [
  ["mm²", String.raw`mm²|mm2|sq\.?\s*mm|square\s+millimet(?:re|er)s?`],
  ["cm²", String.raw`cm²|cm2|sq\.?\s*cm|square\s+centimet(?:re|er)s?`],
  ["km²", String.raw`km²|km2|sq\.?\s*km|square\s+kilomet(?:re|er)s?`],
  ["m²", String.raw`m²|m2|sq\.?\s*m|square\s+met(?:re|er)s?`],
  ["mm", String.raw`mm|millimet(?:re|er)s?`],
  ["cm", String.raw`cm|centimet(?:re|er)s?`],
  ["km", String.raw`km|kilomet(?:re|er)s?`],
  ["kg", String.raw`kg|kilograms?`],
  ["mL", String.raw`ml|millilit(?:re|er)s?`],
  ["m", String.raw`m|met(?:re|er)s?`],
  ["g", String.raw`g|grams?`],
  ["L", String.raw`l|lit(?:re|er)s?`],
];
const MEASURE_RE = new RegExp(String.raw`^(?:my (?:final )?answer is\s+|i (?:already )?got\s+|it(?:'s| is)\s+)?(${NUMBER_PHRASE})\s*(${UNIT_FORMS.map(([, form]) => form).join("|")})$`, "i");
const MEASURE_UNITS = new Set(UNIT_FORMS.map(([unit]) => unit));

/** The number and unit the child kept, after explanations and corrections are applied. */
function committedMeasure(text: string): { value: number; unit: string } | null {
  if (text.includes("?") || saysGuess(text)) return null;
  const body = wholeTurn(committedText(withoutExplanations(text)).trim().replace(/,$/, ""));
  const match = body && MEASURE_RE.exec(body);
  if (!match) return null;
  const value = smallNumber(match[1]);
  const unit = UNIT_FORMS.find(([, form]) => new RegExp(`^(?:${form})$`, "i").test(match[2]))?.[0];
  return value !== null && unit ? { value, unit } : null;
}

/**
 * Checks whether the child named the right product number with a WRONG unit
 * (e.g. "12 bags" for "How many apples?", or "12 cm" when the unit is "cm²").
 */
export function multiplyWrongUnit(text: string, facts: MultiplyFacts): boolean {
  const { product, context } = facts;
  const lower = text.toLowerCase();
  if (context.unit && MEASURE_UNITS.has(context.unit)) {
    const measure = committedMeasure(text);
    return measure?.value === product && measure.unit !== context.unit;
  }
  const prodRe = new RegExp(String.raw`(?<![\w.])(${NUMBER_PHRASE})(?![\w.])`, "gi");
  if (![...text.matchAll(prodRe)].some((m) => smallNumber(m[1]) === product)) return false;
  if (context.unit) {
    // Custom unit text (e.g. "apples"): the unit right after the product is the right unit.
    const unitStem = context.unit.toLowerCase().replace(/s$/, "");
    if (new RegExp(String.raw`(?<![\w.])(${NUMBER_PHRASE})\s+${escapeRe(unitStem)}s?\b`, "i").test(lower)) return false;
  }
  // Contextual story: saying "12 bags" / "12 rows" / "12 jars" instead of the counted items is a wrong unit.
  if (context.contextual && context.itemNoun) {
    const gRe = new RegExp(String.raw`(?<![\w.])(${NUMBER_PHRASE})\s+(?:${escapeRe(context.groupNoun)}|${escapeRe(context.groupSingular)}|groups?|rows?)\b`, "gi");
    if ([...lower.matchAll(gRe)].some((m) => smallNumber(m[1]) === product)) return true;
  }
  return false;
}

/** Whether the child stated the right product with the question's measure unit in any written form ("12 sq cm"). */
export function multiplyRightWithUnit(text: string, facts: MultiplyFacts): boolean {
  const { product, context } = facts;
  if (!context.unit || !MEASURE_UNITS.has(context.unit)) return false;
  const measure = committedMeasure(text);
  return measure?.value === product && measure.unit === context.unit;
}
