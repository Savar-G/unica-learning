import type { PinnedQuestion } from "../build/pinned-questions";
import { LEVEL_SEVEN_DENOMINATOR_CAP, practicePrompt } from "./practice-quality";
import { printProblems, type PrintRule } from "./number-repeats";
import type { Answer, Face } from "../contract";
import { exceedsCubeBase } from "../shapes/signed-expression";
import { normalizeSubstitutionPrompt, substitutedExpression } from "../shapes/substitution-prompt";
import type { Shape } from "../shapes";
import type { AuthoredExample } from "../bank/authored-example";

interface PinnedSide {
  instruction?: string;
  authoredExample?: AuthoredExample;
  rows: readonly { id: string; shape: Shape }[];
  fixedPractice?: Readonly<Record<string, readonly PinnedQuestion[]>>;
}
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

export const teachesFractionRewriting = (instruction: string): boolean =>
  /\b(?:reduce|rename)\b|\bfraction in simplest form\b/i.test(instruction);

function gcd(a: bigint, b: bigint): bigint {
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  return a;
}

function inputProblems(text: string): string[] {
  const term = "(?:\\d*[a-z]|\\d+)";
  const sum = `\\(\\s*[+−-]?\\s*${term}(?:\\s*[+−-]\\s*${term})*\\s*\\)`;
  const fractions = new RegExp(`(?<![\\w.])(${sum}|${term})\\s*[/⁄∕]\\s*([1-9]\\d*)(?![\\d.])`, "g");
  return [...text.matchAll(fractions)].flatMap(([raw, numerator, denominator]) => {
    const factor = [...numerator.matchAll(/(\d*)[a-z]|(\d+)/g)].reduce(
      (common, [, coefficient, constant]) => gcd(common, BigInt(coefficient || constant || 1)),
      BigInt(denominator),
    );
    return factor > BigInt(1) ? [raw] : [];
  });
}

function solutionGivens(example: AuthoredExample): string {
  if (example.solving) return example.equation;
  if (example.story && example.at) return [example.story, example.equation.split(", x = ")[0]].join(" ");
  return [example.story ?? "", ...example.equation.split(", ").map(chain => chain.split(" = ")[0])].join(" ");
}

export function levelSevenPrintProblems(sheets: Iterable<PinnedSheet>): string[] {
  const problems: string[] = [];
  for (const sheet of sheets) {
    for (const sideName of ["front", "back"] as const) {
      const side = sheet[sideName];
      const rewritesFractions = teachesFractionRewriting(side.instruction ?? "");
      const location = `Sheet "${sheet.id}", ${sideName} side`;
      if (!rewritesFractions && side.authoredExample) {
        for (const raw of inputProblems(solutionGivens(side.authoredExample))) {
          problems.push(`${location}, Solution: reducible-input (${raw})`);
        }
      }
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
          const itemLocation = `${location}, ${region} question ${i + 1}`;
          const story = face.kind === "story";
          const reducing = row.shape.id.startsWith("frac.reduce") || row.shape.id.startsWith("frac.equiv");
          const prompt = practicePrompt(face);
          for (const finding of printProblems(prompt, { reducing: reducing || story })) {
            if (LEVEL_SEVEN_PRINT_RULES.includes(finding.rule)) {
              problems.push(`${itemLocation}: ${finding.rule} (${finding.detail})`);
            }
          }
          if (!rewritesFractions) {
            for (const raw of inputProblems(prompt)) problems.push(`${itemLocation}: reducible-input (${raw})`);
          }
          if (row.shape.id === "alg.substitute-exact") {
            const expression = substitutedExpression(normalizeSubstitutionPrompt(prompt).replace(/\s*=\s*$/, ""));
            if (expression && exceedsCubeBase(expression, 10)) problems.push(`${itemLocation}: cube-base-limit (${prompt})`);
          }
          const linkedEquations = row.shape.id === "calc.linked-pair" && face.kind === "fields" &&
            face.rows.every(({ label }) => label.includes("="));
          for (const part of answer.parts) {
            if (part.kind === "linear-model") continue;
            const denominators = [...part.value.matchAll(/[/⁄∕]\s*(\d+)/g)].map(([, bottom]) => Number(bottom));
            if ((part.name === "x" || linkedEquations) && denominators.some(bottom => bottom > 12)) {
              problems.push(`${itemLocation}: equation-solution-denominator (${part.value})`);
            }
            if (denominators.some(bottom => bottom > LEVEL_SEVEN_DENOMINATOR_CAP)) {
              problems.push(`${itemLocation}: answer-denominator-cap (${part.value})`);
            }
            if (hasLargeDenominatorPrime(part.value)) {
              problems.push(`${itemLocation}: answer-denominator-prime-factor (${part.value})`);
            }
          }
        });
      }
    }
  }
  return problems;
}
