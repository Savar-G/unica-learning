import type { PinnedQuestion } from "../build/pinned-questions";
import { LEVEL_SEVEN_DENOMINATOR_CAP, practicePrompt } from "./practice-quality";
import { printProblems, type PrintRule } from "./number-repeats";
import type { Answer, Face } from "../contract";
import { exceedsCubeBase } from "../shapes/signed-expression";
import { normalizeSubstitutionPrompt, substitutedExpression } from "../shapes/substitution-prompt";
import type { Shape } from "../shapes";
import type { StoryQuestion } from "../shapes/story";
import { rationalExpression } from "../themes/rational-story";
import type { Expr } from "../themes/solver";
import type { AuthoredExample } from "../bank/authored-example";
import { invertsGiven, printedPinFindings, type PrintedPinRule, type PrintedPinRow } from "./printed-pin-rules";

interface PinnedSide {
  instruction?: string;
  authoredExample?: AuthoredExample;
  rows: readonly { id: string; shape: Shape }[];
  fixedPractice?: Readonly<Record<string, readonly PinnedQuestion[]>>;
}
interface PinnedSheet { id: string; front: PinnedSide; back: PinnedSide }

export const LEVEL_SEVEN_PRINT_RULES: readonly (PrintRule | PrintedPinRule)[] = [
  "printed-unit-coefficient", "loose-punctuation", "already-whole-term", "one-number-change", "answer-equals-given",
];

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

function solutionRows(example: AuthoredExample): PrintedPinRow[] {
  if (example.solving) {
    return [{
      id: "Solution", prompt: example.equation,
      answers: [{ name: "x", value: example.solving.steps.at(-1)!.split(" = ").at(-1)! }],
    }];
  }
  const bindings = Object.entries(example.at ?? {}).map(([name, value]) => `${name} = ${value}`);
  const chains = /^LCM\(/.test(example.equation) ? [example.equation] : example.equation.split(", ");
  return chains.flatMap(chain => {
    const [expression, ...steps] = chain.split(" = ");
    const value = steps.at(-1);
    if (value === undefined) return [];
    const prompt = bindings.length ? `At ${bindings.join(", ")}, ${expression}` : expression;
    return [{ id: "Solution", prompt, operation: substitutedExpression(prompt) ?? expression, answers: [{ name: "answer", value }] }];
  });
}

function storyOperation(question: StoryQuestion): string | undefined {
  if ("rational" in question.solver) {
    const { formula, operands } = question.solver.rational;
    return rationalExpression(formula, operands) ?? undefined;
  }
  if ("fractionSum" in question.solver) return question.solver.fractionSum.join(" + ");
  const slots = new Map(question.slots.map(({ name, value }) => [name, value]));
  function write(expr: Expr): string {
    if ("slot" in expr) return String(slots.get(expr.slot));
    if ("number" in expr) return String(expr.number);
    if ("fraction" in expr) return expr.fraction.join("/");
    return `(${write(expr.left)} ${expr.op === "remainder" ? "÷" : expr.op} ${write(expr.right)})`;
  }
  return write(question.solver);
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
      const editions = Object.entries(side.fixedPractice ?? {});
      if (editions.length === 0 && side.authoredExample) editions.push(["", []]);
      for (const [region, pins] of editions) {
        const printed = side.authoredExample ? solutionRows(side.authoredExample) : [];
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
          const parts = face.kind === "fields" ? face.rows.map(({ label }) => label) : undefined;
          const operation = row.shape.id === "alg.substitute-exact"
            ? substitutedExpression(normalizeSubstitutionPrompt(prompt).replace(/\s*=\s*$/, "")) ?? undefined
            : row.shape.id === "story" ? storyOperation(pin.question as StoryQuestion) : undefined;
          printed.push({
            id: `question ${i + 1}`, prompt, parts, operation,
            answers: answer.parts.flatMap((part, index) => part.kind === "linear-model" ? [] : [{
              name: part.name, value: part.value, prompt: parts?.[index],
            }]),
          });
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
        for (const finding of printedPinFindings(printed, invertsGiven(side.instruction ?? ""))) {
          if (LEVEL_SEVEN_PRINT_RULES.includes(finding.rule)) {
            const faceLocation = region ? `${location}, ${region}` : `${location},`;
            problems.push(`${faceLocation} ${finding.rows.join(" and ")}: ${finding.rule} (${finding.detail})`);
          }
        }
      }
    }
  }
  return problems;
}
