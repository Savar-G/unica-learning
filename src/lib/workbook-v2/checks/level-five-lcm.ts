import type { SnapshotSheet } from "../bank/snapshot";
import { faceTokenText, tokenText, type BookItem, type Face } from "../contract";
import { gcd, lcm } from "../shapes/fraction";

/** The source range for the 5-5 rewrite, sum and word-problem lessons (sheets 6–10). */
export const LEVEL_FIVE_LCM_CAP = { bottom: 15, common: 42 } as const;

function denominatorsOf(face: Face): number[] {
  if (face.kind === "story") {
    return face.tokens.flatMap(token => token.kind === "math" ? fractionDenominators(tokenText(token)) : []);
  }
  if (face.kind !== "equation") return [];
  const words = face.tokens.flatMap(token => "blank" in token ? [] : [faceTokenText(token)]);
  const review = /^LCM\((\d+),\s*(\d+)\)$/.exec(words[0]);
  return review ? [Number(review[1]), Number(review[2])] : words.flatMap(fractionDenominators);
}

function fractionDenominators(text: string): number[] {
  return [...text.matchAll(/\d+[\/⁄](\d+)/g)].map(match => Number(match[1]));
}

export function levelFiveLcmProblems(sheet: Pick<SnapshotSheet, "id" | "topic" | "firstPage">, items: readonly BookItem[]): string[] {
  if (sheet.topic.code !== "5-5" || sheet.firstPage < 91 || sheet.firstPage > 99) return [];
  return items.flatMap(item => {
    // The mixed review on 6b has its own paired LCM and rewrite lesson.
    if (sheet.firstPage === 91 && item.side === "back") return [];
    const denominators = denominatorsOf(item.face);
    const at = `Sheet "${sheet.id}", ${item.side}, question ${item.number}`;
    if (denominators.length < 2) return [`${at} must print at least two denominators.`];
    if (Math.max(...denominators) > LEVEL_FIVE_LCM_CAP.bottom) return [`${at} uses a denominator above ${LEVEL_FIVE_LCM_CAP.bottom}.`];
    if (denominators.reduce(lcm, 1) > LEVEL_FIVE_LCM_CAP.common) return [`${at} uses an LCM above ${LEVEL_FIVE_LCM_CAP.common}.`];
    if (denominators.some((a, i) => denominators.slice(i + 1).some(b => gcd(a, b) === 1))) {
      return [`${at} uses coprime denominators. Teach coprime denominator pairs in 5-7.`];
    }
    return [];
  });
}
