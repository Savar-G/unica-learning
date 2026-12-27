import { describe, expect, it } from "vitest";
import { operationResult, workedSteps, type OperationPackage } from "@/lib/question-package";
import type { CommonMultipleOperation } from "@/lib/question-package-multiples";
import { checkTutorSay } from "../tutor";
import { describeTutorKind } from "./contract";
import { tutorKindOf } from "./index";
import { multiplesKind } from "./multiples";

function lcm(a: number, b: number): OperationPackage {
  const operation: CommonMultipleOperation = { kind: "common-multiple", operands: [a, b] };
  const easier: CommonMultipleOperation = { kind: "common-multiple", operands: [3, 4] };
  return {
    id: `v2:lcm-${a}-${b}`,
    ref: { source: "workbook", workbookId: "sample", page: 1, question: 1 },
    templateId: null,
    text: `LCM(${a},${b}) = □`,
    answer: { value: operationResult(operation), accepted: [], unit: null },
    operation,
    steps: workedSteps(operation),
    skill: { standard: "5.1", skills: [] },
    level: 5,
    difficulty: 2,
    wrongAnswers: [{ value: { type: "number", value: 999 }, cause: "O9", description: "A made-up mistake", step: null }],
    easierExample: { text: "LCM(3,4) = ?", operation: easier, answer: operationResult(easier), steps: workedSteps(easier) },
  } as OperationPackage;
}

const sixEight = lcm(6, 8);

describeTutorKind(multiplesKind, [sixEight, lcm(4, 12), lcm(4, 6), lcm(2, 3), lcm(7, 9), lcm(12, 20)]);

const blocked = (text: string, pkg = sixEight) => !checkTutorSay(text, { stance: "none", claims: (x) => tutorKindOf(pkg)!.claimProblems(pkg, x) }).ok;

describe("lowest common multiple: what Maya may say", () => {
  it.each([
    "16 is a multiple of 6.", "18 is a multiple of 8.", "Sixteen is a multiple of six.", "24 is not a multiple of 6.", "24 isn't a multiple of 8.",
    "The LCM is 48.", "The LCM of 6 and 8 is 48.", "48 is the LCM of 6 and 8.", "24 isn't the lowest common multiple.", "The first shared multiple is 48.",
    "16 is in both lists.", "8 is in the list for 6.", "The multiples of 6 are 6, 12, 16, and 24.", "6 goes into 16.", "8 does not go into 24.",
    "The next multiple of 8 after 16 is 26.", "18 is a multiple of both 6 and 8.", "8 + 8 = 18.", "6 times 4 is 26.",
  ])("stops the false sentence: %s", (text) => expect(blocked(text)).toBe(true));

  it.each([
    "16 is a multiple of 8, but it is not a multiple of 6.", "The LCM of 6 and 8 is 24.", "LCM(6,8) = 24.", "So 24 is the LCM of 6 and 8.", "The LCM is 24.",
    "48 is a multiple of both 6 and 8, but it is not the lowest.", "48 isn't the LCM.", "24 is in both lists.", "The multiples of 6 are 6, 12, 18, and 24.",
    "The multiples of 8 are 8, 16, and 24, so the LCM of 6 and 8 is 24.", "6 does not go into 16.", "The next multiple of 8 after 8 is 16.", "Is 16 a multiple of 6?",
    "Is 16 in the list for 6, or is 18 in the list for 8?", "6 times 4 is 24, and 8 times 3 is 24.", "The LCM of 3 and 4 is 12.", "12 is in both lists.",
  ])("keeps the true sentence: %s", (text) => expect(blocked(text)).toBe(false));

  it("asks for the next multiple, but never gives the answer away when it is the bigger number", () => {
    expect(multiplesKind.stepQuestion(sixEight, [])).toBe("What is 8 plus 8?");
    expect(multiplesKind.stepQuestion(sixEight, ["next"])).toBe("What is 16 plus 8?");
    expect(multiplesKind.stepQuestion(lcm(4, 12), [])).toBeNull();
  });

  const listing = (text: string, pkg = sixEight) => checkTutorSay(text, { stance: "none", claims: () => [], listsAnswer: (x) => multiplesKind.listsAnswer!(pkg, x) }).ok;

  it.each(["Count by 8s: 8, 16, 24.", "Count by 8s: 8, 16, then 24.", "Is 16 or 24 a multiple of 6?", "The multiples of 6 are six, twelve, eighteen and twenty-four."])("never lists the answer before the child says it: %s", (text) => {
    expect(listing(text)).toBe(false);
  });

  it.each(["The multiples of 6 are 6, 12, 18. What comes next?", "What is 16 plus 8?", "What is the LCM of 6 and 8?", "48 is in both lists, but is there a smaller one?", "24 is the LCM of 6 and 8."])("keeps a line that does not list it: %s", (text) => {
    expect(listing(text)).toBe(true);
  });

  it("lists the bigger number when that is the answer, because the question prints it", () => {
    expect(listing("The multiples of 4 are 4, 8, 12.", lcm(4, 12))).toBe(true);
  });

  it("names what a wrong number is", () => {
    expect(multiplesKind.numberMeaning(sixEight, 48)).toMatch(/both numbers, but not the lowest/);
    expect(multiplesKind.numberMeaning(sixEight, 2)).toMatch(/goes into both/);
    expect(multiplesKind.numberMeaning(sixEight, 18)).toMatch(/multiple of 6, but not of 8/);
    expect(multiplesKind.numberMeaning(sixEight, 14)).toMatch(/added/);
  });

  it("leaves a question printed another way to the older engine", () => {
    expect(multiplesKind.fits({ ...sixEight, text: "Find a shared multiple." })).toBe(false);
  });
});
