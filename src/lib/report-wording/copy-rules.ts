export interface CopyRule { id: string; rule: string; breaks: (text: string) => boolean }

const MONTH = "January|February|March|April|May|June|July|August|September|October|November|December";
const MONTH_SHORT = "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec";
const DATE_PATTERNS: readonly RegExp[] = [
  /\b(January|February|March|April|June|July|August|September|October|November|December)\b/i,
  new RegExp(`\\b(${MONTH})\\.?\\s+\\d{1,2}(st|nd|rd|th)?\\b`, "i"),
  new RegExp(`\\b(${MONTH_SHORT})\\.?\\s*\\d{1,4}\\b`, "i"),
  new RegExp(`\\b\\d{1,2}(st|nd|rd|th)?(\\s+of)?\\s+(${MONTH}|${MONTH_SHORT})\\b`, "i"),
  /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i,
  /\b(tomorrow|yesterday)\b/i,
  /\b(19|20)\d\d\b/,
  /\b\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}\b/,
];

const SHORT_DATE = /\b\d{1,2}\s*[/-]\s*\d{1,2}\b/;
const DOTTED_PAIR = /(?<![\w.-])(\d{1,2})\s*\.\s*(\d{1,2})(?!\w|\.\d)/g;
const DATE_WORD = "on|due|by|review|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday";
const DATE_WORD_BEFORE = new RegExp(`\\b(?:${DATE_WORD})[\\s:(,]+$`, "i");
const DATE_WORD_AFTER = new RegExp(`^[\\s,):]+(?:${DATE_WORD})\\b`, "i");
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function hasShortDate(text: string): boolean {
  if (SHORT_DATE.test(text)) return true;
  for (const m of text.matchAll(DOTTED_PAIR)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const monthDay = a >= 1 && a <= 12 && b >= 1 && b <= DAYS_IN_MONTH[a - 1];
    const dayMonth = b >= 1 && b <= 12 && a >= 1 && a <= DAYS_IN_MONTH[b - 1];
    if (!monthDay && !dayMonth) continue;
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (DATE_WORD_BEFORE.test(before) || DATE_WORD_AFTER.test(after) || (!before.trim() && /^(?:\.)?$/.test(after.trim()))) return true;
  }
  return false;
}

export const COPY_RULES: readonly CopyRule[] = [
  { id: "no-percent", rule: "No percentages: counts only (\"3 of 4 right\").", breaks: (t) => /%|\bper ?cent\b/i.test(t) },
  { id: "no-dates", rule: "No dates except the test date (and the copyright year), each in its own slot.", breaks: (t) => DATE_PATTERNS.some((re) => re.test(t)) },
  { id: "no-short-dates", rule: "No short dates in numbers (\"12/05\"); a fraction only where a fraction belongs (what the child wrote).", breaks: hasShortDate },
  { id: "strong-not-mastered", rule: "\"Strong\", never \"mastered\", for what the test asked.", breaks: (t) => /\bmastered\b/i.test(t) },
  { id: "no-should-know", rule: "Never \"should already know\".", breaks: (t) => /\bshould (already )?(know|have known)\b/i.test(t) },
  { id: "no-because", rule: "\"Because\" is never used for a cause.", breaks: (t) => /\bbecause\b/i.test(t) },
  { id: "names", rule: "Unica Learning only; Maya is \"the AI Teaching Assistant\", never a tutor.", breaks: (t) => /\bPagewise\b|\bAI tutor\b|\btutor\b/i.test(t) },
  { id: "maya-named", rule: "Maya is always named with \"the AI Teaching Assistant\".", breaks: (t) => /\bMaya\b/.test(t) && !t.includes("the AI Teaching Assistant") },
];

export function copyRuleProblems(text: string): string[] {
  return COPY_RULES.filter((rule) => rule.breaks(text)).map((rule) => rule.id);
}

export interface SentencePiece { text: string; slot?: string }

export function sentenceProblems(pieces: readonly SentencePiece[], exempt: (slot: string, ruleId: string, words: string) => boolean): { rule: string; slot?: string }[] {
  const problems: { rule: string; slot?: string }[] = [];
  for (const rule of COPY_RULES) {
    const kept = pieces.map((p) => (p.slot !== undefined && exempt(p.slot, rule.id, p.text) ? { ...p, text: "X" } : p));
    const sentenceBreaks = rule.breaks(kept.map((p) => p.text).join(""));
    if (!sentenceBreaks && rule.id !== "no-short-dates") continue;
    const slot = kept.find((p) => p.slot !== undefined && rule.breaks(p.text))?.slot;
    if (sentenceBreaks || slot !== undefined) problems.push({ rule: rule.id, ...(slot !== undefined ? { slot } : {}) });
  }
  return problems;
}
