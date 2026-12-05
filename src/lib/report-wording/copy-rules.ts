// The copy rules every report and email sentence keeps (UNI-365, spec "What the parent sees" and "Pre-written text").
// The tests run them over the whole table and over filled sentences; the review page runs them over its samples.

export interface CopyRule { id: string; rule: string; test: RegExp }

export const COPY_RULES: readonly CopyRule[] = [
  { id: "no-percent", rule: "No percentages: counts only (\"3 of 4 right\").", test: /%|\bper ?cent\b/i },
  {
    id: "no-dates",
    rule: "No dates except the test date (a slot).",
    test: /\b(January|February|March|April|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\bMay \d|\b(19|20)\d\d\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/,
  },
  { id: "strong-not-mastered", rule: "\"Strong\", never \"mastered\", for what the test asked.", test: /\bmastered\b/i },
  { id: "no-should-know", rule: "Never \"should already know\".", test: /\bshould (already )?(know|have known)\b/i },
  { id: "no-because", rule: "\"Because\" is never used for a cause.", test: /\bbecause\b/i },
  { id: "names", rule: "Unica Learning only; Maya is \"the AI Teaching Assistant\", never a tutor.", test: /\bPagewise\b|\bAI tutor\b|\btutor\b/i },
];

/** The ids of the rules `text` breaks. */
export function copyRuleProblems(text: string): string[] {
  const problems = COPY_RULES.filter((rule) => rule.test.test(text)).map((rule) => rule.id);
  if (/\bMaya\b/.test(text) && !text.includes("the AI Teaching Assistant")) problems.push("maya-named");
  return problems;
}
