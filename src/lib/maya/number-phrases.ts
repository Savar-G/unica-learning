// The child's numbers as words and phrases: number words read as digits, the numbers a turn binds to a place or another
// scope, and whether a final answer or a step value is said as one whole phrase. Pure readers of the child's text and
// the question package; session.ts runs them.
import type { OperationPackage } from "@/lib/question-package";
import { readOptionsFor } from "./fractions";
import { plainNumber, valuesIn } from "./numbers";

const NUMBER_WORD = "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million";
export const NUMBER_RUN = new RegExp(`\\b(?:${NUMBER_WORD})(?:[\\s-]+(?:${NUMBER_WORD}))*\\b`, "g");
export const MATH_NUMBER_RUN = new RegExp(`\\b(?:${NUMBER_WORD})(?:[\\s-]+(?:${NUMBER_WORD}|and))*\\b`, "g");
export const MATH_LITERALS: Readonly<Record<string, string>> = { one: "1", ten: "10", hundred: "100", thousand: "1000", million: "1000000" };
/** A pause in speech is no sentence end and no break in a sum. */
export const MATH_PAUSE = /\s*(?:\.{2,}|\u2026)\s*/g;
/** Only hundred, thousand or million can join a compound number with "and". */
export const compoundRun = (run: string) => (/\b(?!(?:hundred|thousand|million)\b)[a-z]+\s+and\b/.test(run) ? null : plainNumber(run.replace(/\band\b/g, " ")));
/** Join complete compounds before digitWords can split them; keep other words unchanged. */
export const joinCompounds = (words: string) => words.replace(MATH_NUMBER_RUN, run => (/\band\b/.test(run) ? String(compoundRun(run) ?? run) : run));
/** A place name the commit rule reads ("in the tens", "the ones are 6"). */
export const OWN_PLACES = "ten thousands|hundred thousands|ones|tens|hundreds|thousands|tenths|hundredths|thousandths";

/** The digit text with a place word after a number left out ("1 ten", "6 ones" are 1 and 6), to read the numbers alone. */
export const collapsed = (text: string) => text.replace(new RegExp(`(\\d)\\s+(?:${OWN_PLACES}|ten|one)\\b`, "g"), "$1");

/** Final check 8: the place a clause names ("for the tens", "in the ones", "the hundreds digit"). */
const SCOPE_PLACE = /\b(ten thousands|hundred thousands|ones|tens|hundreds|thousands|millions|tenths|hundredths|thousandths)\b|\b(one|ten|hundred|thousand)s?\s+(?:place|column|digit)\b/gi;
/** Final check 8: words that bind a number to a column, a step or another scope rather than the whole question. */
const SCOPE_WORD = /\b(?:columns?|places?|digits?|steps?|example|easier|parts?|rows?)\b/i;

/**
 * A number the child says, clause by clause: `bound` when its clause binds it to a place, column, step or scope; `place`:
 * the one place the clause names, else null.
 */
export interface BoundNumber { value: number; place: string | null; single: boolean; bound: boolean }

/**
 * Final check 8 (2026-11-15): the numbers the child binds to a place, a column, a step or another scope ("I got 24 for
 * the tens.", "My answer for the tens is 24.", "For the tens, I got 24.", "3 times 2 is 6 tens."). Read clause by clause
 * (a clause ends at "," ";" ":" or before so, because, since, then, but); a clause that names only a scope binds the next
 * one. Broad on purpose: a bound number is never final-answer credit (fail closed), and it is credited only against the
 * step of the one place its clause names. `single`: the clause holds this one number and names one place.
 */
export function boundNumbers(pkg: OperationPackage, text: string): BoundNumber[] {
  // Every number of the turn, each marked bound or free.
  const opts = readOptionsFor(pkg);
  const out: BoundNumber[] = [];
  for (const sentence of text.replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    const clauses = sentence.replace(/[.!?]+$/, "").split(/\s*[,;:]\s*|\s+(?:so|because|'cause|cause|cuz|since|then|but)\s+/i);
    let carried: string[] | null = null;
    for (const clause of clauses) {
      // A place binds a number when the clause puts the number in it: after a preposition ("for the tens", "in the
      // ones"), as a unit after a number ("6 tens"), or as a place noun ("the tens digit"). A place that is only the
      // subject of the narration ("and the tens make 66") binds nothing.
      const lower = clause.toLowerCase();
      const places = [...new Set([...lower.matchAll(SCOPE_PLACE)].filter((m) => !!m[2] || /(?:\b(?:for|in|on|at|into|under|of|to)\s+(?:the\s+|my\s+|that\s+|this\s+|your\s+)?|(?:\d|\b[a-z]+(?:teen|ty)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|zero))\s+)$/.test(lower.slice(0, m.index)) || /^\s+(?:place|column|digit)/.test(lower.slice(m.index! + m[0].length))).map((m) => (m[1] ?? `${m[2]}s`)))];
      const scoped = places.length > 0 || SCOPE_WORD.test(clause);
      const digits = digitWords(clause.toLowerCase());
      const values = [...new Set([...valuesIn(collapsed(digits), opts), ...valuesIn(digits, opts)].flatMap((v) => (v.type === "number" ? [v.value] : [])))];
      if (values.length === 0) { carried = scoped ? places : carried; continue; }
      const bindPlaces = scoped ? places : carried;
      carried = null;
      const place = bindPlaces?.length === 1 ? bindPlaces[0] : null;
      for (const value of values) out.push({ value, place, single: !!bindPlaces && values.length === 1 && place !== null, bound: !!bindPlaces });
    }
  }
  return out;
}

/**
 * Final check 9 (2026-11-15), inverted: whether the child's turn names a place, a column, a step, a digit, a row or a part
 * anywhere ("The tens answer is 24.", "24, that is the digit."). A number in such a turn is never final-answer credit: it
 * is bound to that scope. A scope word the question's own text says ("the ten thousands place" of a place-value
 * question) is the question's scope, not a part of it, and does not count.
 */
export function turnNamesScope(pkg: OperationPackage, text: string): boolean {
  const question = pkg.text.toLowerCase();
  const said = (re: RegExp) => [...text.replace(/[’‘]/g, "'").toLowerCase().matchAll(re)].some((m) => !new RegExp(`\\b${m[0].replace(/\s+/g, "\\s+")}\\b`).test(question));
  return said(new RegExp(SCOPE_PLACE.source, "gi")) || said(/\b(?:columns?|places?|digits?|steps?|rows?|parts?)\b/g) || mentionsExample(text);
}

/**
 * Final check 9 (2026-11-15): whether the child's turn names the easier example or another problem ("For the easier
 * example, ...", "the practice one", "the other one"). Its numbers are the example's: never credit for the target, and
 * code's verdict is "unknown". Broad on purpose (fail closed).
 */
export const mentionsExample = (text: string): boolean =>
  /\b(?:examples?|easier|practi[cs]e|other (?:one|problem|question|sum)|smaller (?:one|problem|question|sum)|last (?:one|problem|question))\b/i.test(text.replace(/[’‘]/g, "'"));

/** Words a clause that states the final answer may hold besides its numbers and operators (answerReadWhole). */
const ANSWER_FRAME = new Set(["my", "the", "final", "whole", "answer", "answers", "is", "it's", "its", "it", "i", "got", "get", "have", "wrote", "write", "put",
  "equals", "equal", "makes", "make", "gives", "so", "yes", "yeah", "yep", "okay", "ok", "um", "uh", "oh", "well", "and", "then", "now", "that's", "that",
  "plus", "minus", "times", "x", "divided", "by", "take", "away", "add", "subtract", "multiplied", "a", "an", "total", "sum", "result",
  "said", "say", "mean", "meant", "no", "not", "already", "like", "sure", "i'm", "am", "too", "just", "really"]);

/** Words a clause that states a step may also hold: places, columns and the words of writing and carrying. */
const STEP_FRAME = new Set(["in", "for", "on", "at", "to", "into", "of", "ones", "tens", "hundreds", "thousands", "ten", "one", "hundred", "thousand", "column", "columns",
  "place", "places", "digit", "digits", "row", "rows", "carry", "carried", "carrying", "regroup", "regrouped", "trade", "traded", "borrow", "borrowed", "top",
  "bottom", "over", "under", "keep", "kept", "first", "next", "step", "number", "numbers", "do", "did", "there", "here", "this", "these", "those", "we", "left",
  "should", "be", "must", "real", "right", "correct", "fix", "fixed", "change", "changed", "instead", "actually"]);

/**
 * Final check 9 (2026-11-15): whether the child's final answer `value` (or with `step`, a step's value) is read whole: every clause of the turn that holds
 * the value holds nothing but numbers, operators, answer words ("my answer is", "I got", "so") and the question's own
 * answer unit ("20 books." for "How many books ...?"). Any other word in such a clause ("20 jars.", a unit the question
 * does not ask for) leaves it unread: no final-answer credit and no "right" verdict. No word list of wrong units.
 */
export function answerReadWhole(pkg: OperationPackage, text: string, value: number, step = false): boolean {
  const unitWords = new Set<string>();
  const unit = (pkg.answer as { unit?: unknown }).unit;
  if (typeof unit === "string") for (const w of unit.toLowerCase().split(/\s+/)) unitWords.add(w);
  for (const m of pkg.text.toLowerCase().matchAll(/\bhow many\s+([a-z]+)/g)) unitWords.add(m[1]);
  const opts = readOptionsFor(pkg);
  for (const sentence of text.replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    for (const clause of sentence.replace(/[.!?]+$/, "").split(/\s*[,;:]\s*|\s+(?:because|'cause|cause|cuz|since|but)\s+/i)) {
      const digits = digitWords(clause.toLowerCase());
      if (!valuesIn(digits, opts).some((v) => v.type === "number" && v.value === value)) continue;
      const rest = joinCompounds(clause.toLowerCase()).replace(MATH_NUMBER_RUN, " ").replace(/[\d][\d,.]*/g, " ").replace(/[+\-×x÷*=/]/g, " ").split(/[^a-z']+/).filter(Boolean);
      if (rest.some((w) => !ANSWER_FRAME.has(w) && !unitWords.has(w) && !(step && STEP_FRAME.has(w)))) return false;
    }
  }
  return answerPhraseWhole(text, value, unitWords, step);
}

/** Operator words and symbols: a number next to one is an operand of an expression, not a whole answer. */
const OPERATOR_TOKEN = /^(?:plus|minus|times|x|divided|by|multiplied|take|away|add|subtract|[+\-×÷*=/])$/;
/** Relation words: a clause that holds one with a number after it states its own claim. */
const RELATION_TOKEN = /^(?:is|are|was|were|equals|equal|makes|make|gives|give|=)$/;
/** Where a clause can end inside a sentence: punctuation, or a word that joins two clauses. */
const CLAUSE_JOIN = /^(?:[,;:]|and|so|then|because|'cause|cause|cuz|since|but)$/;

/**
 * Final check 11 (2026-11-15): the ONE whole-phrase reader for every value code credits: the final answer, a step, a
 * column, a digit (`value`, a number) and a choice word (`value`, a word: "true", "yes", ">"). Each place the turn says
 * the value is either an operand of another complete claim ("4 minus 2 is 2" holds the 4 of "12 minus 8 is 4"), which
 * this phrase leaves to that claim, or the child's answer phrase, which must be whole: no operator just before it, and
 * after it only the unit (each word once), answer words that are not operators and, for a step, place and carrying
 * words, up to the end of its sentence or a joint that starts another clause of the child's own (one with a word before
 * its first number, or with a relation and a number after it). A number, an operator or any other word or token in the
 * phrase ("4 plus 1.", "4, with a negative sign.", "18, bags.", "24 plus.") leaves it unread: no credit, the verdict is
 * "unknown". A later sentence that starts with an operator continues the phrase; a later sentence with no number may
 * hold only the phrase's own words ("18. Bags."). A turn with no whole phrase for the value gives no credit.
 */
export function answerPhraseWhole(text: string, value: number | string, unitWords: ReadonlySet<string> = new Set(), step = false): boolean {
  const tokensOf = (sentence: string) =>
    digitWords(joinCompounds(sentence.replace(/[.!?]+$/, "").toLowerCase())).match(/\d+(?:\.\d+)?|[a-z']+|[<>]|[^\s\da-z']/g) ?? [];
  const word = typeof value === "string" ? value.trim().toLowerCase() : null;
  const isValue = (t: string) => (word !== null ? t === word : (/^\d/.test(t) ? Number(t) : /^[a-z]/.test(t) ? plainNumber(t) : null) === value);
  const isNumber = (t: string) => /^\d/.test(t) || (/^[a-z]/.test(t) && plainNumber(t) !== null);
  const isOperator = (t: string | undefined) => t !== undefined && OPERATOR_TOKEN.test(t);
  const allowed = (t: string) => !isOperator(t) && (ANSWER_FRAME.has(t) || (step && STEP_FRAME.has(t)));
  const sentences = text.replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/).map(tokensOf).filter((t) => t.length > 0);
  // Whether the tokens from `k` on, to the end, are a complete claim's rest: (operator number)* relation number.
  const claimRest = (tokens: readonly string[], k: number): boolean => {
    while (isOperator(tokens[k]) && isNumber(tokens[k + 1] ?? "")) k += 2;
    return RELATION_TOKEN.test(tokens[k] ?? "") && tokens.slice(k + 1).some(isNumber);
  };
  // Whether a joint at `k` starts another clause of the child's own: not an operator first, and a word before its first
  // number or a relation with a number after it.
  const newClause = (tokens: readonly string[], k: number): boolean => {
    let at = k;
    while (CLAUSE_JOIN.test(tokens[at] ?? "")) at++;
    const rest = tokens.slice(at);
    if (rest.length === 0 || isOperator(rest[0]) || !rest.some(isNumber)) return false;
    return !isNumber(rest[0]) || rest.some((t, n) => RELATION_TOKEN.test(t) && rest.slice(n + 1).some(isNumber));
  };
  let last = -1;
  let phrases = 0;
  for (const [index, tokens] of sentences.entries()) {
    for (const [i, t] of tokens.entries()) {
      if (!isValue(t)) continue;
      last = index;
      // An operand of another complete claim ("4 minus 2 is 2", "28 plus 24 is 52"): that claim's, not this phrase.
      if (isOperator(tokens[i - 1]) || isOperator(tokens[i + 1])) {
        let start = i;
        while (isOperator(tokens[start - 1]) && isNumber(tokens[start - 2] ?? "")) start -= 2;
        if (!isOperator(tokens[start - 1]) && claimRest(tokens, i + 1)) continue;
        return false;
      }
      phrases++;
      const units = new Set<string>();
      for (let k = i + 1; k < tokens.length; k++) {
        const after = tokens[k];
        if (CLAUSE_JOIN.test(after) && newClause(tokens, k)) break;
        if (after === "," || after === ";" || after === ":") continue;
        if (unitWords.has(after) && !units.has(after)) { units.add(after); continue; }
        if (isNumber(after) || !allowed(after)) return false;
      }
    }
  }
  // No place code can find the value as a whole answer phrase: unread.
  if (last === -1 || phrases === 0) return false;
  for (const tokens of sentences.slice(last + 1)) {
    if (isOperator(tokens[0])) return false;
    if (!tokens.some(isNumber) && tokens.some((t) => t !== "," && !unitWords.has(t) && !allowed(t))) return false;
  }
  return true;
}

/** The text with number words as digits ("seven plus nine is sixteen" is "7 plus 9 is 16"), for the rule's own reading. */
export function digitWords(text: string): string {
  // "a ten" is one ten ("I carried a ten").
  // "10,000" is one number.
  return text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\b(?:a|an)\s+ten\b/g, "1 ten")
    // Preserve a complete place name before converting its preceding count ("nine ten thousands").
    .split(new RegExp(`(\\b(?:${OWN_PLACES})\\b)`, "g")).map((part, index) => index % 2 ? part : part.replace(NUMBER_RUN, (m) => {
    // A lone "one" or "ten" ("the one I kept", "carry the ten") is a word for the carry, and a lone "hundred" or
    // "thousand" a place ("3 hundred thousands"): read as it is.
    if (["one", "ten", "hundred", "thousand", "million"].includes(m)) return m;
    const n = plainNumber(m);
    if (n !== null) return String(n);
    // "two three one": each word alone.
    const parts = m.split(/[\s-]+/).map((w) => plainNumber(w));
    return parts.every((p) => p !== null) ? parts.join(" ") : m;
  })).join("");
}
