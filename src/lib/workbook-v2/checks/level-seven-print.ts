import type { PinnedQuestion } from "../build/pinned-questions";
import { practicePrompt } from "./practice-quality";
import { printProblems, type PrintRule } from "./number-repeats";
import type { Face } from "../contract";
import type { Shape } from "../shapes";

interface PinnedSide { rows: readonly { id: string; shape: Shape }[]; fixedPractice?: Readonly<Record<string, readonly PinnedQuestion[]>> }
interface PinnedSheet { id: string; front: PinnedSide; back: PinnedSide }

export const LEVEL_SEVEN_PRINT_RULES: readonly PrintRule[] = ["printed-unit-coefficient", "loose-punctuation", "already-whole-term"];

export function levelSevenPrintProblems(sheets: Iterable<PinnedSheet>): string[] {
  const problems: string[] = [];
  for (const sheet of sheets) {
    for (const sideName of ["front", "back"] as const) {
      const side = sheet[sideName];
      for (const [region, pins] of Object.entries(side.fixedPractice ?? {})) {
        pins.forEach((pin, i) => {
          const row = side.rows.find(r => r.id === pin.rowId);
          if (!row) return;
          let face: Face;
          try { face = row.shape.face(pin.question as never); } catch { return; }
          const story = face.kind === "story";
          const reducing = row.shape.id.startsWith("frac.reduce") || row.shape.id.startsWith("frac.equiv");
          for (const finding of printProblems(practicePrompt(face), { reducing: reducing || story })) {
            if (LEVEL_SEVEN_PRINT_RULES.includes(finding.rule)) {
              problems.push(`Sheet "${sheet.id}", ${sideName} side, ${region} question ${i + 1}: ${finding.rule} (${finding.detail})`);
            }
          }
        });
      }
    }
  }
  return problems;
}
