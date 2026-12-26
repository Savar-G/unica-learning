import type { QuestionPackage } from "@/lib/question-package";

export const spokenLcm = (text: string): string =>
  text.replace(/(?:\bthe )?\bLCM\s?\(\s*(\d+)\s*,\s*(\d+)\s*\)/gi, "the LCM of $1 and $2");

export function spokenQuestion(text: string): string {
  return spokenLcm(text).replace(/\s*[\u2212-]\s*(?=\d|\()/g, " minus ").replace(/\s*\+\s*/g, " plus ").replace(/\s*[×x\u00d7]\s*(?=\d|\()/g, " times ")
    .replace(/\s*÷\s*/g, " divided by ").replace(/\s*=\s*/g, " equals ").replace(/\s+/g, " ").trim();
}

const PRINTED_LAYOUT = /\d\)\d|\s\|\s/;

export function v2PrintedPrompt(pkg: Pick<QuestionPackage, "id" | "text" | "textSource" | "ref">, spoken = false): string | null {
  if (!pkg.id.startsWith("v2:") || pkg.textSource !== "code" || pkg.ref.source !== "workbook" || !pkg.text.trim()) return null;
  if (PRINTED_LAYOUT.test(pkg.text)) return null;
  const text = pkg.text.replaceAll("□", "blank");
  return spoken ? spokenLcm(text).replace(/\s*[×\u00d7]\s*/g, " times ").replace(/\s*÷\s*/g, " divided by ").replace(/\s*=\s*/g, " equals ").replace(/\s*\+\s*/g, " plus ")
    .replace(/\s*\u2212\s*|\s+-\s+/g, " minus ").replace(/\s+/g, " ").trim() : text;
}
