import type { QuestionPackage } from "@/lib/question-package";
import type { TemplateSource } from "@/lib/question-package-template";

export interface SpotItem {
  shown: number;
  right: "Yes" | "No";
  fix: number;
  source: TemplateSource;
}

const RIGHT_LABEL = "Is it right?";
const FIX_LABEL = "Fix it";

export function readSpotItem(pkg: QuestionPackage): SpotItem | null {
  const item = pkg.item;
  if (!item || item.format !== "spot-the-error" || !item.scorable || item.parentChecked || item.error !== null || (item.figure ?? null) !== null) return null;
  if (item.regions.length !== 2 || item.checks.length !== 2) return null;
  const [right, fix] = item.regions;
  const [shownCheck, fixCheck] = item.checks;
  if (right.id !== "right" || right.kind !== "choice" || right.mark !== "tick" || right.label !== RIGHT_LABEL) return null;
  if (right.choices.length !== 2 || right.choices[0] !== "Yes" || right.choices[1] !== "No") return null;
  if (right.answer !== "Yes" && right.answer !== "No") return null;
  if (fix.id !== "fix" || fix.kind !== "box" || fix.label !== FIX_LABEL || fix.answer?.type !== "number") return null;
  if (shownCheck.kind !== "template-shown" || shownCheck.region !== "right" || fixCheck.kind !== "template" || fixCheck.region !== "fix") return null;
  if (JSON.stringify(shownCheck.source) !== JSON.stringify(fixCheck.source)) return null;
  if (!/^\d{1,9}$/.test(shownCheck.shown)) return null;
  return { shown: Number(shownCheck.shown), right: right.answer, fix: fix.answer.value, source: fixCheck.source };
}

const digitsOf = (n: number) => String(n).replace(/^0+/, "");

export function spotExampleShown(exampleValue: number, question: { value: number; shown: number; printed?: readonly number[] }): number | null {
  const candidates = [exampleValue % 10 === 0 ? exampleValue / 10 : null, exampleValue * 10, exampleValue + 1, exampleValue + 2, exampleValue + 3];
  for (const shown of candidates) {
    if (shown === null || !Number.isSafeInteger(shown) || shown <= 0 || shown === exampleValue) continue;
    if (shown === question.value || shown === question.shown || (question.printed ?? []).includes(shown)) continue;
    if ([0, 1, 2, 3, 4, 5, 6, 7].some((k) => shown * 10 ** k === question.value)) continue;
    if (digitsOf(question.value).startsWith(digitsOf(shown))) continue;
    return shown;
  }
  return null;
}
