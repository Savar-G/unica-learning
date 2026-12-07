// Supported scanned regions come only from the frozen package and printed boxes.
// This module does not change the print or infer an answer from page text.
import { checkQuestionPackage, packageItem, type QuestionPackage } from "@/lib/question-package";
import type { Box, PrintedRegion } from "@/lib/workbook-print-contract";
import { ANSWER_RULES } from "@/lib/workbook-v2/answer-kinds";
import type { AnswerPart } from "@/lib/workbook-v2/contract";
import { MAX_READ_TEXT, type V2MarkingItem } from "@/lib/scan-observation";
import { DRAWING_REGION } from "@/lib/workbook-v2/line-graph";
import type { FractionRule } from "@/lib/scan-marking-fractions";
import { methodRuleFor, type MethodRule } from "@/lib/scan-marking-methods";

export interface RegionQuestion {
  package: QuestionPackage | null;
  regions: readonly PrintedRegion[] | null;
  v2?: V2MarkingItem;
}
export type MarkingRegion = { id: string; box: Box } & (
  | { kind: "number"; answer: number; wholeOnly: boolean }
  | { kind: "text"; answer: string }
  | ({ kind: "fraction" } & FractionRule)
  | { kind: "choice"; answer: string; choices: string[]; mark: "tick" | "circle" }
  | ({ kind: "method" } & MethodRule)
);
const usableBox = (box: Box | null): box is Box => box !== null &&
  [box.x, box.y, box.width, box.height].every(Number.isFinite) && box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0;

/** Code's answer as text a method can be checked against. null: no number to check a method with. */
function methodAnswer(answer: { type: string; value?: unknown; whole?: unknown; numerator?: unknown; denominator?: unknown } | null | undefined): string | null {
  if (answer?.type === "number") return String(answer.value);
  if (answer?.type === "fraction") return `${answer.numerator}/${answer.denominator}`;
  if (answer?.type === "mixed") return `${Number(answer.whole) * Number(answer.denominator) + Number(answer.numerator)}/${answer.denominator}`;
  return null;
}

export type V2MarkingRegion = { kind: "v2-answer"; id: string; box: Box; printedReach: Box; part: AnswerPart };
export type DrawingMarkingRegion = NonNullable<V2MarkingItem["drawing"]> & { kind: "drawing"; id: "drawing" };

export function v2MarkingRegions(q: RegionQuestion): (V2MarkingRegion | DrawingMarkingRegion)[] {
  const parts = q.v2?.parts ?? [];
  const regions = parts.flatMap(part => {
    const matches = q.regions?.filter(region => region.id === part.name && region.kind === ANSWER_RULES[part.kind].region);
    const region = matches?.length === 1 ? matches[0] : null;
    return region && usableBox(region.box)
      ? [{ kind: "v2-answer" as const, id: part.name, box: region.box, printedReach: region.reach ?? region.box, part }] : [];
  });
  if (regions.length !== parts.length) return [];
  const drawing = q.v2?.drawing;
  return drawing ? [...regions, { ...drawing, id: DRAWING_REGION, kind: DRAWING_REGION }] : regions;
}

/** Empty means unsupported or unmeasured. Never dispatch only part of an item. */
export function markingRegions(q: RegionQuestion): MarkingRegion[] {
  if (!q.package || !q.regions || (!q.package.item && !q.package.answer)) return [];
  const item = packageItem(q.package);
  if (!item.scorable || item.parentChecked) return [];
  const legacy = item.format === "write-number" && item.regions.length === 1;
  const checked = checkQuestionPackage(q.package).ok;
  if (!legacy && (!["tick-and-number", "circle", "show-work", "spot-the-error", "write-words", "two-ways"].includes(item.format) || !checked)) return [];
  // Equation regions can accept many linked combinations. Independent key
  // comparison cannot judge them; they stay pending for their own checker.
  if (item.checks.some(c => c.kind === "equations")) return [];
  const twoWays = item.format === "two-ways";
  const scored = item.regions.filter(r => r.kind === "box" || r.kind === "choice" || (twoWays && r.kind === "work"));
  const finalBox = twoWays ? item.regions.find(r => r.kind === "box") : undefined;
  const methodRule = (): MethodRule => methodRuleFor(q.package!.text, q.package!.operation, (finalBox?.kind === "box" ? methodAnswer(finalBox.answer) : null) ?? "");
  const out: MarkingRegion[] = [];
  for (const r of scored) {
    const printed = q.regions.filter(p => p.id === r.id);
    if (printed.length !== 1 || printed[0].kind !== r.kind || !usableBox(printed[0].box)) return [];
    const base = { id: r.id, box: printed[0].box };
    if (r.kind === "work") { out.push({ ...base, kind: "method", ...methodRule() }); continue; }
    if (r.kind === "box") {
      if (item.format === "write-words") {
        if (r.answer?.type !== "text" || !r.answer.value.trim() || r.answer.value.length > MAX_READ_TEXT) return [];
        out.push({ ...base, kind: "text", answer: r.answer.value });
        continue;
      }
      const operationRule = q.package.operation && q.package.answer && item.checks.some(c => c.kind === "operation" && c.region === r.id)
        ? { operation: q.package.operation, answer: q.package.answer } : null;
      if (r.answer?.type === "fraction" || r.answer?.type === "mixed" || (r.answer?.type === "number" && operationRule?.operation.kind.startsWith("fraction-"))) {
        if (!checked) return [];
        out.push({ ...base, kind: "fraction", answer: r.answer, operationRule,
          requiresSimplest: operationRule?.operation.kind === "fraction-simplify" || /\b(?:simplest|lowest terms|simplify|simplified)\b/i.test(q.package.text) });
        continue;
      }
      if (r.answer?.type !== "number" || !Number.isFinite(r.answer.value) || Math.abs(r.answer.value) > Number.MAX_SAFE_INTEGER ||
          (legacy && !checked && (!Number.isSafeInteger(r.answer.value) || r.answer.value < 0))) return [];
      out.push({ ...base, kind: "number", answer: r.answer.value, wholeOnly: legacy && !checked });
    } else if (r.kind === "choice") {
      if (r.answer === null || !r.choices.includes(r.answer)) return [];
      out.push({ ...base, kind: "choice", answer: r.answer, choices: [...r.choices], mark: r.mark });
    }
  }
  return out;
}
