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
  type QuestionPackage,
} from "@/lib/question-package";
import type { CommonMultipleOperation } from "@/lib/question-package-multiples";

const PROMPT = /^LCM\(([1-9]\d?),\s*([1-9]\d?)\)\s*=\s*□$/;

const lcm = (a: number, b: number): CommonMultipleOperation => ({ kind: "common-multiple", operands: [a, b] });
const number = (value: number): AnswerValue => ({ type: "number", value });

const LONGER = [[3, 4], [3, 5], [4, 5]] as const;
const SECOND = [[2, 3], [2, 5], [4, 6]] as const;
const BIGGER = [[2, 4], [2, 6], [3, 6]] as const;
const SMALLEST = [[1, 3]] as const;

function examples(a: number, b: number): CommonMultipleOperation[] {
  const times = (operationResult(lcm(a, b)) as { value: number }).value / Math.max(a, b);
  const same = times === 1 ? BIGGER : times === 2 ? SECOND : LONGER;
  return [...same, ...SECOND, ...BIGGER, ...SMALLEST].map(([x, y]) => lcm(x, y));
}

function slips(a: number, b: number): QuestionPackage["wrongAnswers"] {
  const right = operationResult(lcm(a, b));
  const [small, big] = a < b ? [a, b] : [b, a];
  let shared = small;
  while (small % shared !== 0 || big % shared !== 0) shared -= 1;
  const all: QuestionPackage["wrongAnswers"] = [
    { value: number(a * b), cause: "product", description: "Multiplies the two numbers, which gives a shared multiple but not the lowest one", step: null },
    { value: number(big), cause: "bigger", description: "Gives the bigger number, which is not a multiple of the other one", step: null },
    ...(shared > 1 ? [{ value: number(shared), cause: "factor", description: "Gives the biggest number that goes into both, not the lowest shared multiple", step: null }] : []),
    { value: number(a + b), cause: "added", description: "Adds the two numbers", step: null },
  ];
  return all.filter((w, i) => !equivalent(w.value, right) && !all.slice(0, i).some((x) => equivalent(x.value, w.value)));
}

export function upgradedMultiplesPackage(pkg: QuestionPackage): QuestionPackage | null {
  if (!pkg.id.startsWith("v2:") || pkg.operation !== null || pkg.answer !== null || pkg.ref.source !== "workbook") return null;
  const regions = pkg.item?.regions ?? [];
  if (regions.length !== 1 || regions[0].kind !== "box" || regions[0].label !== null) return null;
  const m = PROMPT.exec(pkg.text.trim());
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const operation = lcm(a, b);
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
