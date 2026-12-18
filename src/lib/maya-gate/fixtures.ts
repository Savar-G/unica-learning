import comparisonPrinted from "@/lib/maya-teaching/comparison-fixtures.json";
import { deriveComparison } from "@/lib/maya-teaching/comparison";
import { mayaPackageCheck } from "@/lib/maya";
import { deriveMissingNumber } from "@/lib/maya-teaching/missing-number";
import { printedMissing, type PrintedMissing } from "@/lib/maya-teaching/missing-number-fixtures";
import { teachingPackage } from "@/lib/maya-teaching";
import { deriveDieCount } from "@/lib/maya-teaching/die-count";
import { deriveSymmetry } from "@/lib/maya-teaching/symmetry";
import { areaClaimPrinted, clockPrinted, diePrinted, marblesPrinted, minutePrinted, moneyPrinted, scalePrinted, symmetryPrinted } from "@/lib/maya-teaching/topic-samples";
import { deriveClockTime, deriveTopicClaim } from "@/lib/maya-teaching/topic-derivers";
import { workedSteps, type AnswerValue, type Operation, type QuestionPackage, type WrongAnswer } from "@/lib/question-package";
import { CLAIM_DECIMAL, CLAIM_DIVIDE, CLAIM_GREATER, CLAIM_TRUE_FALSE, CLAIM_WIDE } from "./claim-fixtures";
import { ONE_STEP_FIXTURES, type OneStepFixtureId } from "./one-step-cases";
import { PATTERN_FIXTURES, type PatternFixtureId } from "./pattern-cases";
import { PLACE_VALUE_FIXTURES, type PlaceValueFixtureId } from "./place-value-cases";
import { SPOT_FIXTURES, type SpotFixtureId } from "./spot-error-cases";
import { PLACE_PARTS_FIXTURES, type PlacePartsFixtureId } from "./place-value-parts-cases";

export type FixtureId = "COMPARE_FRACTIONS" | "COMPARE_AREAS" | "COMPARE_DIE" | "A" | "B" | "C" | "D" | "D_SIMPLEST" | "E" | "F" | "G" | "A_BAD_KEY" | OneStepFixtureId
  | "EV_TWO" | "EV_STORY" | "EV_MISSING" | "CLAIM_TF" | "CLAIM_GT" | "CLAIM_DEC" | "CLAIM_DIV" | "DIE" | "SHAPES" | "DIE12" | "SHAPES_LONG"
  | "SCALE" | "MONEY" | "MINUTE" | "CLOCK1" | "CLOCK2" | "CLOCK_REVIEW" | "MARBLES" | "AREA_TF" | "AREA_REVIEW" | "CLAIM_WIDE" | "EV_ADD_FIRST" | "M_DIVIDE" | "M_TRY" | "M_SUBTRACT" | PlaceValueFixtureId | PlacePartsFixtureId | SpotFixtureId | PatternFixtureId;

function claimFixture(raw: QuestionPackage): QuestionPackage {
  const pkg = teachingPackage(raw) as QuestionPackage;
  if (pkg === raw || pkg.operation === null) throw new Error(`fixtures: the claim ${raw.id} does not derive`);
  return pkg;
}

const num = (value: number): AnswerValue => ({ type: "number", value });
const frac = (numerator: number, denominator: number) => ({ type: "fraction" as const, numerator, denominator });

function fixture(input: {
  id: string;
  text: string;
  operation: Operation;
  answer: AnswerValue;
  unit?: string | null;
  skill: string;
  level: number;
  wrong: WrongAnswer[];
  easier: { text: string; operation: Operation; answer: AnswerValue };
}): QuestionPackage {
  return {
    id: input.id,
    ref: { source: "workbook", workbookId: "behaviour-gate", page: 1, question: 1 },
    templateId: null,
    text: input.text,
    answer: { value: input.answer, accepted: [], unit: input.unit ?? null },
    operation: input.operation,
    steps: workedSteps(input.operation),
    skill: { standard: input.skill.split("-")[0], skills: [input.skill] },
    level: input.level,
    difficulty: 2,
    wrongAnswers: input.wrong,
    easierExample: { ...input.easier, steps: workedSteps(input.easier.operation) },
  };
}

function missing(p: PrintedMissing): QuestionPackage {
  const printed = printedMissing(p);
  const pkg = deriveMissingNumber(printed);
  if (!pkg) throw new Error(`fixtures: no missing-number package for ${printed.text}`);
  return pkg;
}

const D = fixture({
  id: "gate-D-3/4+1/8",
  text: "3/4 + 1/8 = ?",
  operation: { kind: "fraction-add", operands: [frac(3, 4), frac(1, 8)] },
  answer: frac(7, 8),
  skill: "8.5-add-subtract-unlike",
  level: 26,
  wrong: [{ value: frac(4, 12), cause: "F2", description: "Adds the denominators", step: null }],
  easier: { text: "1/5 + 2/5 = ?", operation: { kind: "fraction-add", operands: [frac(1, 5), frac(2, 5)] }, answer: frac(3, 5) },
});

const A = fixture({
  id: "gate-A-27-39",
  text: "27 + 39 = ?",
  operation: { kind: "add", operands: [27, 39] },
  answer: num(66),
  skill: "2.4-add-within-100",
  level: 9,
  wrong: [{ value: num(56), cause: "O3", description: "Forgets the extra ten from the ones", step: "tens" }],
  easier: { text: "18 + 15 = ?", operation: { kind: "add", operands: [18, 15] }, answer: num(33) },
});

export const FIXTURES: Record<FixtureId, QuestionPackage> = {
  COMPARE_FRACTIONS: deriveComparison((comparisonPrinted as unknown as QuestionPackage[]).find(p => p.id === "comparison-9-5")!)!,
  COMPARE_AREAS: deriveComparison((comparisonPrinted as unknown as QuestionPackage[]).find(p => p.id === "comparison-9-2")!)!,
  COMPARE_DIE: deriveComparison((comparisonPrinted as unknown as QuestionPackage[]).find(p => p.id === "comparison-21-6")!)!,
  A,
  B: fixture({
    id: "gate-B-52-28",
    text: "52 - 28 = ?",
    operation: { kind: "subtract", operands: [52, 28] },
    answer: num(24),
    skill: "2.4-subtract-within-100",
    level: 9,
    wrong: [{ value: num(36), cause: "O1", description: "Takes the smaller digit from the larger in each column", step: "ones" }],
    easier: { text: "31 - 17 = ?", operation: { kind: "subtract", operands: [31, 17] }, answer: num(14) },
  }),
  C: fixture({
    id: "gate-C-6x4",
    text: "6 × 4 = ?",
    operation: { kind: "multiply", operands: [6, 4] },
    answer: num(24),
    skill: "4.8-multiplication-facts",
    level: 12,
    wrong: [{ value: num(10), cause: "wrong-operation", description: "Adds instead of multiplying", step: null }],
    easier: { text: "3 × 2 = ?", operation: { kind: "multiply", operands: [3, 2] }, answer: num(6) },
  }),
  D,
  D_SIMPLEST: { ...D, id: "gate-D-simplest", text: "3/4 + 1/8 = ? Write your answer in simplest form." },
  E: fixture({
    id: "gate-E-0.6+0.25",
    text: "0.6 + 0.25 = ?",
    operation: { kind: "decimal-add", operands: [0.6, 0.25] },
    answer: num(0.85),
    skill: "4.6-add-decimals",
    level: 14,
    wrong: [{ value: num(0.31), cause: "D1", description: "Lines up the last digits instead of the places", step: null }],
    easier: { text: "0.4 + 0.3 = ?", operation: { kind: "decimal-add", operands: [0.4, 0.3] }, answer: num(0.7) },
  }),
  F: fixture({
    id: "gate-F-area-7x4",
    text: "A rectangle is 7 cm long and 4 cm wide. What is its area? 7 × 4 = ?",
    operation: { kind: "multiply", operands: [7, 4] },
    answer: num(28),
    unit: "cm²",
    skill: "3.9-area-square-units",
    level: 11,
    wrong: [{ value: num(22), cause: "M2", description: "Finds the perimeter instead of the area", step: null }],
    easier: { text: "3 × 2 = ?", operation: { kind: "multiply", operands: [3, 2] }, answer: num(6) },
  }),
  G: fixture({
    id: "gate-G-3/4=?/12",
    text: "3/4 = ?/12",
    operation: { kind: "fraction-equivalent", operands: [frac(3, 4)], denominator: 12 },
    answer: frac(9, 12),
    skill: "5.3-equivalent-fractions",
    level: 17,
    wrong: [{ value: frac(11, 12), cause: "F9", description: "Adds the same number to the top and the bottom", step: null }],
    easier: { text: "1/2 = ?/4", operation: { kind: "fraction-equivalent", operands: [frac(1, 2)], denominator: 4 }, answer: frac(2, 4) },
  }),
  EV_TWO: fixture({
    id: "gate-EV-7x640+7x30",
    text: "What is 7 × 640 + 7 × 30?",
    operation: { kind: "evaluate", operands: ["7 × 640 + 7 × 30"] },
    answer: num(4690),
    skill: "5.9-multiply-tens",
    level: 16,
    wrong: [{ value: num(4480), cause: "stops-early", description: "Works out only the first part", step: null }],
    easier: { text: "2 × 40 + 2 × 5 = ?", operation: { kind: "evaluate", operands: ["2 × 40 + 2 × 5"] }, answer: num(90) },
  }),
  EV_STORY: fixture({
    id: "gate-EV-4x260-590",
    text: "A shop has 4 boxes with 260 beads in each. It sells 590 beads. How many beads does it have now?",
    operation: { kind: "evaluate", operands: ["4 × 260 − 590"] },
    answer: num(450),
    skill: "5.9-multiply-tens",
    level: 16,
    wrong: [{ value: num(1630), cause: "wrong-operation", description: "Adds the beads sold", step: null }],
    easier: { text: "3 × 20 − 16 = ?", operation: { kind: "evaluate", operands: ["3 × 20 − 16"] }, answer: num(44) },
  }),
  EV_MISSING: fixture({
    id: "gate-EV-8x?=7360-400",
    text: "8 × ? = 7360 − 400",
    operation: { kind: "evaluate", operands: ["(7360 − 400) ÷ 8"] },
    answer: num(870),
    skill: "5.9-multiply-tens",
    level: 16,
    wrong: [{ value: num(6960), cause: "stops-early", description: "Works out the other side and stops", step: null }],
    easier: { text: "(20 − 5) ÷ 3 = ?", operation: { kind: "evaluate", operands: ["(20 − 5) ÷ 3"] }, answer: num(5) },
  }),
  EV_ADD_FIRST: fixture({
    id: "gate-EV-(47+38)x3",
    text: "What is (47 + 38) × 3?",
    operation: { kind: "evaluate", operands: ["(47 + 38) × 3"] },
    answer: num(255),
    skill: "5.9-multiply-tens",
    level: 16,
    wrong: [{ value: num(161), cause: "O-order", description: "Multiplies before working inside the brackets", step: null }],
    easier: { text: "(2 + 4) × 2 = ?", operation: { kind: "evaluate", operands: ["(2 + 4) × 2"] }, answer: num(12) },
  }),
  A_BAD_KEY: { ...A, id: "gate-A-bad-key", answer: { value: num(56), accepted: [], unit: null } },
  ...SPOT_FIXTURES,
  DIE: deriveDieCount(diePrinted(8, "even"))!,
  SHAPES: deriveSymmetry(symmetryPrinted(4, 5))!,
  ...ONE_STEP_FIXTURES,
  M_DIVIDE: missing({ id: "gate-M-30x?=1620", known: 30, missing: 54, sign: "×" }),
  M_TRY: missing({ id: "gate-M-236x?=1416", known: 236, missing: 6, sign: "×" }),
  M_SUBTRACT: missing({ id: "gate-M-9000-?=3000", known: 9000, missing: 6000, sign: "−" }),
  CLAIM_TF: claimFixture(CLAIM_TRUE_FALSE),
  CLAIM_GT: claimFixture(CLAIM_GREATER),
  CLAIM_DEC: claimFixture(CLAIM_DECIMAL),
  CLAIM_DIV: claimFixture(CLAIM_DIVIDE),
  DIE12: deriveDieCount(diePrinted(12, "odd"))!,
  SHAPES_LONG: deriveSymmetry(symmetryPrinted(1, 2))!,
  ...PATTERN_FIXTURES,
  SCALE: deriveTopicClaim(scalePrinted(10, 60, 2, true))!,
  MONEY: deriveTopicClaim(moneyPrinted(2, 3, true))!,
  MINUTE: deriveTopicClaim(minutePrinted(3, 7, true))!,
  CLOCK1: deriveClockTime(clockPrinted(8, 0, 35))!,
  CLOCK2: deriveClockTime(clockPrinted(4, 25, 50))!,
  CLOCK_REVIEW: deriveClockTime(clockPrinted(6, 13, 50))!,
  MARBLES: deriveTopicClaim(marblesPrinted(1, 3, 5))!,
  AREA_TF: deriveTopicClaim(areaClaimPrinted(6, 3, 4, 4))!,
  AREA_REVIEW: deriveTopicClaim(areaClaimPrinted(5, 3, 4, 2))!,
  CLAIM_WIDE: claimFixture(CLAIM_WIDE),
  ...PLACE_VALUE_FIXTURES,
  ...PLACE_PARTS_FIXTURES,
};

export function fixtureProblems(): string[] {
  return (Object.entries(FIXTURES) as [FixtureId, QuestionPackage][]).flatMap(([id, pkg]) => {
    const check = mayaPackageCheck(pkg);
    if (id === "A_BAD_KEY") return check.ok ? [`${id}: the bad key passed the package check`] : [];
    return check.ok ? [] : [`${id}: ${check.reason}`];
  });
}
