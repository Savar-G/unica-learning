import type { PinnedQuestion } from "../build/pinned-questions";
import { practicePrompt } from "./practice-quality";
import { printProblems, type PrintRule } from "./number-repeats";
import type { Answer, Face } from "../contract";
import { exceedsCubeBase } from "../shapes/signed-expression";
import { normalizeSubstitutionPrompt, substitutedExpression } from "../shapes/substitution-prompt";
import type { Shape } from "../shapes";

interface PinnedSide { rows: readonly { id: string; shape: Shape }[]; fixedPractice?: Readonly<Record<string, readonly PinnedQuestion[]>> }
interface PinnedSheet { id: string; front: PinnedSide; back: PinnedSide }

export const LEVEL_SEVEN_PRINT_RULES: readonly PrintRule[] = ["printed-unit-coefficient", "loose-punctuation", "already-whole-term"];

const allowedDenominatorPrimes = [2, 3, 5, 7, 11].map(BigInt);

function hasLargeDenominatorPrime(value: string): boolean {
  return [...value.matchAll(/[/⁄∕]\s*([1-9]\d*)/g)].some(([, digits]) => {
    let remaining = BigInt(digits);
    for (const prime of allowedDenominatorPrimes) {
      while (remaining % prime === BigInt(0)) remaining /= prime;
    }
    return remaining > BigInt(1);
  });
}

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
          let answer: Answer;
          try {
            face = row.shape.face(pin.question as never);
            answer = row.shape.answer(pin.question as never);
          } catch { return; }
          const location = `Sheet "${sheet.id}", ${sideName} side, ${region} question ${i + 1}`;
          const story = face.kind === "story";
          const reducing = row.shape.id.startsWith("frac.reduce") || row.shape.id.startsWith("frac.equiv");
          const prompt = practicePrompt(face);
          for (const finding of printProblems(prompt, { reducing: reducing || story })) {
            if (LEVEL_SEVEN_PRINT_RULES.includes(finding.rule)) {
              problems.push(`${location}: ${finding.rule} (${finding.detail})`);
            }
          }
          if (row.shape.id === "alg.substitute-exact") {
            const expression = substitutedExpression(normalizeSubstitutionPrompt(prompt).replace(/\s*=\s*$/, ""));
            if (expression && exceedsCubeBase(expression, 10)) problems.push(`${location}: cube-base-limit (${prompt})`);
          }
          const linkedEquations = row.shape.id === "calc.linked-pair" && face.kind === "fields" &&
            face.rows.every(({ label }) => label.includes("="));
          for (const part of answer.parts) {
            if ((part.name === "x" || linkedEquations) && [...part.value.matchAll(/[/⁄∕]\s*(\d+)/g)].some(([, bottom]) => Number(bottom) > 12)) {
              problems.push(`${location}: equation-solution-denominator (${part.value})`);
            }
            if (hasLargeDenominatorPrime(part.value)) {
              problems.push(`${location}: answer-denominator-prime-factor (${part.value})`);
            }
          }
        });
      }
    }
  }
  return problems;
}
