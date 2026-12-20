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
import { improperOf } from "../shapes/fraction-read";
import { collectExpression } from "../shapes/collect-expression";
import type { AuthoredExample } from "../bank/authored-example";
import { invertsGiven, printedNumericAnswer, printedPinFindings, storiesDifferByOne, writtenMeasurementUnit, type PrintedPinRule, type PrintedPinRow } from "./printed-pin-rules";

interface PinnedSide {
  instruction?: string;
  authoredExample?: AuthoredExample;
  rows: readonly { id: string; shape: Shape }[];
  fixedPractice?: Readonly<Record<string, readonly PinnedQuestion[]>>;
}
interface PinnedSheet { id: string; front: PinnedSide; back: PinnedSide }

export const LEVEL_SEVEN_PRINT_RULES: readonly (PrintRule | PrintedPinRule)[] = [
  "printed-unit-coefficient", "loose-punctuation", "already-whole-term", "one-number-change", "answer-equals-given", "story-answer-realism",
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

const fractionRewriting = /\b(?:reduce|rename)\b|\bfraction in simplest form\b/i;

function teachesFractionRewriting(instruction: string, slot?: number): boolean {
  const sections = [...instruction.matchAll(/(?:^|\s)(\d+)(?:[–-](\d+))?\.\s+(.+?)(?=\s+\d+(?:[–-]\d+)?\.\s|$)/g)];
  const skill = sections.length === 0 ? instruction : sections.find(([, first, last]) =>
    slot !== undefined && slot >= Number(first) && slot <= Number(last ?? first))?.[3] ?? "";
  return fractionRewriting.test(skill);
}

function faceAnswerProblems(rows: readonly PrintedPinRow[]): string[] {
  const seen = new Map<string, string[]>();
  const integers = new Set<bigint>();
  const problems: string[] = [];
  for (const row of rows) {
    for (const { value } of row.answers) {
      const exact = printedNumericAnswer(value);
      const key = exact ? improperOf(exact) : collectExpression(value) ?? value;
      if (exact?.bottom === BigInt(1)) integers.add(exact.top);
      const previous = seen.get(key) ?? [];
      if (previous.length > 0) problems.push(`${previous.join(", ")} and ${row.id}: duplicate-answer (${value})`);
      seen.set(key, [...previous, row.id]);
    }
  }
  for (const start of integers) {
    if (integers.has(start - BigInt(1))) continue;
    let end = start;
    while (integers.has(end + BigInt(1))) end += BigInt(1);
    if (end - start >= BigInt(3)) problems.push(`answer-run (${start} through ${end})`);
  }
  return problems;
}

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

function solutionGivens(example: AuthoredExample, instruction: string): string {
  if (example.solving) return example.equation;
  if (example.story && example.at) return [example.story, example.equation.split(", x = ")[0]].join(" ");
  const givens = example.equation.split(", ").flatMap(chain => {
    const [given, ...steps] = chain.split(" = ");
    const explicitlyReduces = fractionRewriting.test(instruction) && /^-?\d+\/\d+$/.test(given) &&
      steps.some(step => /^-?(?:\d+\/\d+|\d+)$/.test(step) && inputProblems(step).length === 0);
    return explicitlyReduces ? [] : [given];
  });
  return [example.story ?? "", ...givens].join(" ");
}

function solutionRows(example: AuthoredExample, shape?: string): PrintedPinRow[] {
  const row = { id: "Solution", story: example.story, shape };
  if (example.story && example.at?.x !== undefined) {
    return [{ ...row, prompt: example.equation.split(", x = ")[0], answers: [{ name: "x", value: String(example.at.x) }] }];
  }
  if (example.solving) {
    return [{
      ...row, prompt: example.equation,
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
    const quantity = example.story && /^(.*) (\p{L}+)$/u.exec(value);
    const unit = quantity ? quantity[2] : (example.story ? writtenMeasurementUnit(example.story) : undefined);
    return [{ ...row, prompt, operation: substitutedExpression(prompt) ?? expression,
      answers: [{ name: "answer", value: quantity ? quantity[1] : value, unit }] }];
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
    const frontStories = new Map<string, { id: string; text: string }[]>();
    for (const sideName of ["front", "back"] as const) {
      const side = sheet[sideName];
      const instruction = side.instruction ?? "";
      const location = `Sheet "${sheet.id}", ${sideName} side`;
      if (!teachesFractionRewriting(instruction) && side.authoredExample) {
        for (const raw of inputProblems(solutionGivens(side.authoredExample, instruction))) {
          problems.push(`${location}, Solution: reducible-input (${raw})`);
        }
      }
      const editions = Object.entries(side.fixedPractice ?? {});
      if (editions.length === 0 && side.authoredExample) editions.push(["", []]);
      for (const [region, pins] of editions) {
        const printed = side.authoredExample ? solutionRows(side.authoredExample, side.rows[0]?.shape.id) : [];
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
            id: `question ${i + 1}`, prompt, parts, operation, shape: row.shape.id,
            story: story ? prompt : face.kind === "fields" && row.shape.id.startsWith("word.") ? face.prompt : undefined,
            answers: answer.parts.flatMap((part, index) => part.kind === "linear-model" ? [] : [{
              name: part.name, value: part.value, unit: part.unit, prompt: parts?.[index],
            }]),
          });
          for (const finding of printProblems(prompt, { reducing: reducing || story })) {
            if (LEVEL_SEVEN_PRINT_RULES.includes(finding.rule)) {
              problems.push(`${itemLocation}: ${finding.rule} (${finding.detail})`);
            }
          }
          if (!teachesFractionRewriting(instruction, i + 1)) {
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
        const faceLocation = region ? `${location}, ${region}` : `${location},`;
        const stories = printed.flatMap(row => row.story ? [{ id: row.id, text: row.story }] : []);
        if (sideName === "front") frontStories.set(region, stories);
        for (const a of sideName === "back" ? frontStories.get(region) ?? [] : []) {
          for (const b of stories) {
            if (storiesDifferByOne(a.text, b.text)) {
              problems.push(`${faceLocation} front ${a.id} and back ${b.id}: one-number-change (one story given changes: ${a.text} / ${b.text})`);
            }
          }
        }
        for (const problem of faceAnswerProblems(printed)) problems.push(`${faceLocation} ${problem}`);
        for (const finding of printedPinFindings(printed, invertsGiven(instruction))) {
          if (LEVEL_SEVEN_PRINT_RULES.includes(finding.rule)) {
            problems.push(`${faceLocation} ${finding.rows.join(" and ")}: ${finding.rule} (${finding.detail})`);
          }
        }
      }
    }
  }
  return problems;
}
