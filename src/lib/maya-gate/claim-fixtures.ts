import type { QuestionPackage } from "@/lib/question-package";
import type { TemplateSource } from "@/lib/question-package-template";

type Slot = [name: string, value: string, min: number, max: number];

function claimPackage(input: {
  id: string;
  question: number;
  templateId: string;
  text: string;
  skill: string;
  choices: ["true", "false"] | ["yes", "no"];
  answer: string;
  slots: Slot[];
  derived: [string, string][];
  expression: string;
  check?: string;
}): QuestionPackage {
  const source: TemplateSource = {
    answer: input.expression,
    check: input.check ?? null,
    derived: input.derived,
    slots: input.slots.map(([name, value, min, max]) => ({ name, value: { int: value }, domain: { min, max } })),
    values: null,
  };
  return {
    id: input.id,
    ref: { source: "workbook", workbookId: "claim-gate", page: 1, question: input.question },
    templateId: input.templateId,
    textSource: "code",
    text: input.text,
    item: {
      format: "circle",
      scorable: true,
      parentChecked: false,
      regions: [{ id: "answer", kind: "choice", mark: "circle", label: null, choices: input.choices, answer: input.answer }],
      checks: [{ kind: "template-choice", region: "answer", source }],
      error: null,
    },
    answer: null,
    operation: null,
    steps: [],
    skill: { standard: input.skill.split("-")[0], skills: [input.skill] },
    level: 16,
    difficulty: 2,
    wrongAnswers: [],
    easierExample: null,
  };
}

export const CLAIM_TRUE_FALSE = claimPackage({
  id: "claim-gate-tf", question: 1, templateId: "4.8-multiplication-facts#3.3:true-false",
  text: "True or false: 6 × 8 = 48.", skill: "4.8-multiplication-facts", choices: ["true", "false"], answer: "true",
  slots: [["a", "6", 6, 9], ["b", "8", 6, 9], ["flip", "0", 0, 1], ["u3", "2", 0, 9]],
  derived: [["shown", "a * b if flip == 0 else a * b + 1 + u3 % 4"]],
  expression: "'true' if flip == 0 else 'false'",
});

export const CLAIM_GREATER = claimPackage({
  id: "claim-gate-gt", question: 2, templateId: "5.9-multiply-tens#1.4:true-false",
  text: "Is 4 × 360 greater than 1436? Circle yes or no.", skill: "5.9-multiply-tens", choices: ["yes", "no"], answer: "yes",
  slots: [["a0", "4", 1, 9], ["b0", "364", 10, 900], ["f", "0", 0, 1]],
  derived: [["a", "a0"], ["b", "b0 // 10 * 10"], ["c", "a * b - a if f == 0 else a * b + a"]],
  expression: "'yes' if f == 0 else 'no'", check: "b0 >= 10",
});

export const CLAIM_DECIMAL = claimPackage({
  id: "claim-gate-dec", question: 3, templateId: "4.6-add-decimals#4.4:true-false",
  text: "True or false: 3.45 + 2.38 = 5.93.", skill: "4.6-add-decimals", choices: ["true", "false"], answer: "false",
  slots: [["A", "345", 100, 999], ["B", "238", 100, 999], ["flip", "1", 0, 1]],
  derived: [
    ["sa", "str(A // 100) + '.' + str(A % 100)"],
    ["sb", "str(B // 100) + '.' + str(B % 100)"],
    ["sh", "str((A + B + 10) // 100) + '.' + str((A + B + 10) % 100) if flip == 1 else str((A + B) // 100) + '.' + str((A + B) % 100)"],
  ],
  expression: "'true' if flip == 0 else 'false'",
});

export const CLAIM_DIVIDE = claimPackage({
  id: "claim-gate-div", question: 4, templateId: "5.9-recall-facts#3.2:story",
  text: "Mia says 6 × 8 = 56. Check with 56 ÷ 8. Is Mia right? Circle yes or no.", skill: "5.9-recall-facts", choices: ["yes", "no"], answer: "no",
  slots: [["a0", "5", 1, 10], ["b0", "7", 2, 10], ["f", "1", 0, 1]],
  derived: [["b", "2 + (b0 - 1) % 9"], ["a", "1 + a0 % 10"], ["c", "a * b if f == 0 else a * b + b"]],
  expression: "'yes' if f == 0 else 'no'",
});

export const CLAIM_RIGHT = claimPackage({
  id: "claim-gate-right", question: 5, templateId: "5.9-recall-facts#3.1:true-false",
  text: "Is 7 × 4 = 32 right? Circle yes or no.", skill: "5.9-recall-facts", choices: ["yes", "no"], answer: "no",
  slots: [["a0", "6", 1, 10], ["b0", "3", 2, 10], ["f", "1", 0, 1]],
  derived: [["b", "2 + (b0 - 1) % 9"], ["a", "1 + a0 % 10"], ["c", "a * b if f == 0 else a * b + b"]],
  expression: "'yes' if f == 0 else 'no'",
});

export const CLAIM_LARGE = claimPackage({
  id: "claim-gate-large", question: 6, templateId: "5.9-multiply-tens#1.4:true-false",
  text: "Is 7 × 890 greater than 6237? Circle yes or no.", skill: "5.9-multiply-tens", choices: ["yes", "no"], answer: "no",
  slots: [["a0", "7", 1, 9], ["b0", "894", 10, 900], ["f", "1", 0, 1]],
  derived: [["a", "a0"], ["b", "b0 // 10 * 10"], ["c", "a * b - a if f == 0 else a * b + a"]],
  expression: "'yes' if f == 0 else 'no'", check: "b0 >= 10",
});

export const CLAIM_LARGE_ROWS = claimPackage({
  id: "claim-gate-large-rows", question: 7, templateId: "5.9-multiply-tens#2.4:true-false",
  text: "Is 70 × 790 greater than 55230? Circle yes or no.", skill: "5.9-multiply-tens", choices: ["yes", "no"], answer: "yes",
  slots: [["a0", "78", 10, 90], ["b0", "797", 10, 900], ["f", "0", 0, 1]],
  derived: [["a", "a0 // 10 * 10"], ["b", "b0 // 10 * 10"], ["c", "a * b - a if f == 0 else a * b + a"]],
  expression: "'yes' if f == 0 else 'no'", check: "a0 >= 10 and b0 >= 10",
});

export const CLAIM_ROUND = claimPackage({
  id: "claim-gate-round", question: 8, templateId: "5.9-multiply-tens#1.4:true-false",
  text: "Is 3 × 20 greater than 57? Circle yes or no.", skill: "5.9-multiply-tens", choices: ["yes", "no"], answer: "yes",
  slots: [["a0", "3", 1, 9], ["b0", "24", 10, 900], ["f", "0", 0, 1]],
  derived: [["a", "a0"], ["b", "b0 // 10 * 10"], ["c", "a * b - a if f == 0 else a * b + a"]],
  expression: "'yes' if f == 0 else 'no'", check: "b0 >= 10",
});

export const CLAIM_WIDE = claimPackage({
  id: "claim-gate-wide", question: 9, templateId: "5.9-distributive#1.4:true-false",
  text: "Is 777 × 7 greater than 4662? Circle yes or no.", skill: "5.9-distributive", choices: ["yes", "no"], answer: "yes",
  slots: [["a0", "777", 100, 999], ["b0", "7", 2, 9], ["f", "0", 0, 1]],
  derived: [["a", "a0"], ["b", "b0"], ["c", "a * b - a if f == 0 else a * b + a"]],
  expression: "'yes' if f == 0 else 'no'", check: "'0' not in str(a0)",
});
