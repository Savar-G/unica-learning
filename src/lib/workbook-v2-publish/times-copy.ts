import {
  checkQuestionPackage,
  equivalent,
  operationProblem,
  operationResult,
  operationText,
  sameValue,
  workedSteps,
  type AnswerValue,
  type Item,
  type Operation,
  type QuestionPackage,
} from "@/lib/question-package";

type Times = Extract<Operation, { kind: "multiply" }>;

const PROMPT = /^([1-9]\d{1,2})\s*×\s*([2-9])\s*=\s*□$/;

const times = (a: number, b: number): Times => ({ kind: "multiply", operands: [a, b] });
const number = (value: number): AnswerValue => ({ type: "number", value });

const CARRIES = [[14, 3], [13, 4], [16, 2], [12, 5], [15, 2], [13, 5]] as const;
const NO_CARRY = [[12, 3], [21, 3], [13, 2], [11, 4], [12, 2], [11, 2]] as const;
const FACTS = [[4, 3], [5, 2], [3, 2], [2, 2]] as const;

const digitsOf = (a: number) => [...String(a)].reverse().map(Number);
const carries = (a: number, b: number) => workedSteps(times(a, b)).some((s) => s.kind === "multiply-digit" && s.carryOut > 0);

function examples(a: number, b: number): Times[] {
  const same = carries(a, b) ? CARRIES : NO_CARRY;
  return [...same, ...NO_CARRY, ...FACTS].filter(([x, y]) => x !== a || y !== b).map(([x, y]) => times(x, y));
}

function slips(a: number, b: number): QuestionPackage["wrongAnswers"] {
  const right = number(a * b);
  const digits = digitsOf(a);
  const noCarry = digits.reduce((sum, d, i) => sum + ((d * b) % 10) * 10 ** i, 0);
  const all: QuestionPackage["wrongAnswers"] = [
    { value: number(noCarry), cause: "carry", description: "Leaves out what was carried", step: null },
    { value: number(a + b), cause: "added", description: "Adds the two numbers instead of multiplying", step: null },
    { value: number(a * b + 1), cause: "calculation", description: "Gives a different result.", step: null },
  ];
  return all.filter((w, i) => !equivalent(w.value, right) && !all.slice(0, i).some((x) => equivalent(x.value, w.value)));
}

export function upgradedTimesPackage(pkg: QuestionPackage): QuestionPackage | null {
  if (!pkg.id.startsWith("v2:") || pkg.operation !== null || pkg.answer !== null || pkg.ref.source !== "workbook") return null;
  const regions = pkg.item?.regions ?? [];
  if (regions.length !== 1 || regions[0].kind !== "box" || regions[0].label !== null) return null;
  const m = PROMPT.exec(pkg.text.trim());
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const operation = times(a, b);
  const answer = regions[0].answer as AnswerValue;
  if (operationProblem(operation) !== null || !sameValue(operationResult(operation), answer)) return null;
  const item: Item = {
    format: "write-number", scorable: true, parentChecked: false,
    regions: [{ id: regions[0].id, kind: "box", label: null, answer }],
    checks: [{ kind: "operation", region: regions[0].id }],
    error: null,
  };
  for (const example of examples(a, b)) {
    const candidate: QuestionPackage = {
      id: pkg.id, ref: pkg.ref, templateId: null, textSource: "code", text: pkg.text, item,
      answer: { value: answer, accepted: [], unit: null }, operation, steps: workedSteps(operation), skill: pkg.skill,
      level: pkg.level, difficulty: 2, wrongAnswers: slips(a, b),
      easierExample: { text: `${operationText(example)} = ?`, operation: example, answer: operationResult(example), steps: workedSteps(example) },
    };
    if (checkQuestionPackage(candidate).ok) return candidate;
  }
  return null;
}
