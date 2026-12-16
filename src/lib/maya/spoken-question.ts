// How a question is said aloud: its signs as words, and the printed prompt of a Workbook v2 question.
import type { QuestionPackage } from "@/lib/question-package";

/** The question in spoken words ("52 minus 28"): the signs of the written question said as words. */
export function spokenQuestion(text: string): string {
  return text.replace(/\s*[\u2212-]\s*(?=\d|\()/g, " minus ").replace(/\s*\+\s*/g, " plus ").replace(/\s*[×x\u00d7]\s*(?=\d|\()/g, " times ")
    .replace(/\s*÷\s*/g, " divided by ").replace(/\s*=\s*/g, " equals ").replace(/\s+/g, " ").trim();
}

/**
 * The printed prompt of a Workbook v2 question (UNI-393), or null for any other package. A v2 package copy's text is the
 * prompt code wrote from the frozen bank (workbook-v2-publish/package-copy.ts, `textSource` "code"), and selection has
 * checked it against the item's answer row (maya-workbook-v2.ts), so the opening confirms the question as printed, word
 * problems included, rather than the operation derived from it. A printed blank is "blank". It never holds the answer.
 * `spoken` says only the printed signs as words: a word problem is prose, so a letter x ("6x", "box 3") and a hyphen
 * in a word or range stay as printed, unlike spokenQuestion, which reads an expression. A bracket ("7)45") or figure
 * ("13 | 13 (?) ...") prompt is page layout, not a sentence, so it is null there too and the opening says the operation.
 */
/** A bracket face ("blank 2)2", workbook-v2 BRACKET_SIGN) or a figure face (bar parts joined by " | "). */
const PRINTED_LAYOUT = /\d\)\d|\s\|\s/;

export function v2PrintedPrompt(pkg: Pick<QuestionPackage, "id" | "text" | "textSource" | "ref">, spoken = false): string | null {
  if (!pkg.id.startsWith("v2:") || pkg.textSource !== "code" || pkg.ref.source !== "workbook" || !pkg.text.trim()) return null;
  if (PRINTED_LAYOUT.test(pkg.text)) return null;
  const text = pkg.text.replaceAll("□", "blank");
  return spoken ? text.replace(/\s*[×\u00d7]\s*/g, " times ").replace(/\s*÷\s*/g, " divided by ").replace(/\s*=\s*/g, " equals ").replace(/\s*\+\s*/g, " plus ")
    .replace(/\s*\u2212\s*|\s+-\s+/g, " minus ").replace(/\s+/g, " ").trim() : text;
}
