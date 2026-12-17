import { describe, expect, it } from "vitest";
import { claimExample, claimTeaching, exampleGivesAway, exampleShowsWork, readClaim, type Claim } from "@/lib/maya-teaching/claim";
import { claimSessionPackage } from "@/lib/maya/claim";
import * as CLAIMS from "@/lib/maya-gate/claim-fixtures";
import { CLAIM_DECIMAL, CLAIM_DIVIDE, CLAIM_GREATER, CLAIM_RIGHT, CLAIM_TRUE_FALSE } from "@/lib/maya-gate/claim-fixtures";
import { FIXTURES } from "@/lib/maya-gate/fixtures";
import { checkQuestionPackage, operationProblem, workedSteps, type Operation, type OperationPackage, type QuestionPackage } from "@/lib/question-package";
import { withWorkbookMayaOperation } from "@/lib/workbook-maya-operation";

const ALL = { CLAIM_TRUE_FALSE, CLAIM_GREATER, CLAIM_DECIMAL, CLAIM_DIVIDE, CLAIM_RIGHT };
const withText = (pkg: QuestionPackage, text: string): QuestionPackage => ({ ...structuredClone(pkg), text });
const source = (pkg: QuestionPackage) => {
  const check = pkg.item!.checks[0];
  if (check.kind !== "template-choice") throw new Error("not a template-choice item");
  return check.source;
};

describe("claim questions: the derived teaching package (A4)", () => {
  it.each([
    ["CLAIM_TRUE_FALSE", { kind: "multiply", operands: [6, 8] }, 48, 48, "true"],
    ["CLAIM_GREATER", { kind: "multiply", operands: [360, 4] }, 1440, 1436, "yes"],
    ["CLAIM_DECIMAL", { kind: "decimal-add", operands: [3.45, 2.38] }, 5.83, 5.93, "false"],
    ["CLAIM_DIVIDE", { kind: "divide", operands: [56, 8] }, 7, 6, "no"],
    ["CLAIM_RIGHT", { kind: "multiply", operands: [7, 4] }, 28, 32, "no"],
  ] as const)("%s: the computed side, its result, the printed number and the word", (id, operation, value, shown, word) => {
    const raw = ALL[id];
    const claim = readClaim(raw);
    expect(claim).toMatchObject({ operation, value, shown, word });
    const pkg = claimTeaching(raw)!;
    expect(checkQuestionPackage(pkg).status).toBe("checked");
    expect(pkg).toMatchObject({ operationSource: "maya", operation, answer: { value: { type: "number", value } }, steps: workedSteps(pkg.operation!) });
    expect({ text: pkg.text, item: pkg.item, templateId: pkg.templateId, ref: pkg.ref, skill: pkg.skill }).toEqual({ text: raw.text, item: raw.item, templateId: raw.templateId, ref: raw.ref, skill: raw.skill });
  });

  it("never changes the stored package", () => {
    for (const raw of Object.values(ALL)) {
      const before = structuredClone(raw);
      claimTeaching(raw);
      expect(raw).toEqual(before);
    }
  });

  it("holds a question when the printed claim does not agree with the key (agreement 2)", () => {
    expect(readClaim(withText(CLAIM_TRUE_FALSE, "True or false: 6 × 8 = 49."))).toBeNull();
    expect(claimTeaching(withText(CLAIM_TRUE_FALSE, "True or false: 6 × 8 = 49."))).toBeNull();
    expect(readClaim(withText(CLAIM_GREATER, "Is 4 × 360 greater than 1450? Circle yes or no."))).toBeNull();
  });

  it("holds a question when the template's values are not the printed numbers (agreement 3)", () => {
    expect(readClaim(withText(CLAIM_TRUE_FALSE, "True or false: 7 × 7 = 49."))).toBeNull();
    const other = structuredClone(CLAIM_DECIMAL);
    source(other).derived[0] = ["sa", "str(A // 100) + '.' + str(A % 100 + 1)"];
    expect(readClaim(other)).toBeNull();
  });

  it("holds a question whose words are not one of the closed forms (agreement 1)", () => {
    for (const text of [
      "True or false: 6 × 8 = 48 apples.", "6 × 8 = 48. True or false?", "True or false: 6 * 8 = 48.",
      "Is 4 × 360 more than 1436? Circle yes or no.", "Is 4 × 360 greater than 1436?", "True or false: 3 $20 bills and 3 quarters is $61.25.",
      "Mia says 6 × 8 = 56. Check with 56 ÷ 6. Is Mia right? Circle yes or no.",
    ]) expect(readClaim(withText(CLAIM_TRUE_FALSE, text)), text).toBeNull();
  });

  it("holds a question whose words are not the printed choices, or whose item is not one circled word", () => {
    const words = structuredClone(CLAIM_GREATER);
    const region = words.item!.regions[0];
    if (region.kind === "choice") region.choices = ["no", "yes"];
    expect(readClaim(words)).toBeNull();
    expect(readClaim({ ...structuredClone(CLAIM_GREATER), item: { ...CLAIM_GREATER.item!, format: "tick-one" } })).toBeNull();
  });

  it("derives nothing for a package that already has an operation, or for the research fixtures", () => {
    expect(claimTeaching(claimTeaching(CLAIM_TRUE_FALSE)!)).toBeNull();
    for (const pkg of Object.values(FIXTURES)) expect(claimTeaching(pkg)).toBeNull();
  });

  it("uses only today's limits of the operation kinds", () => {
    expect(operationProblem({ kind: "add", operands: [10000, 2000] })).not.toBeNull();
    const big = structuredClone(CLAIM_TRUE_FALSE);
    big.text = "True or false: 10000 + 2000 = 12000.";
    expect(readClaim(big)).toBeNull();
  });
});

describe("the generator's workbook teaching data is unchanged (A4)", () => {
  it("adds no operation to a claim question, and changes no research fixture", () => {
    for (const raw of Object.values(ALL)) expect(withWorkbookMayaOperation(raw)).toEqual(raw);
    for (const pkg of Object.values(FIXTURES).filter((p) => p.operation !== null && p.operationSource === undefined)) expect(withWorkbookMayaOperation(pkg)).toEqual(pkg);
  });
});

describe("the easier example never gives the answer away (lesson 11, #724's review)", () => {
  const mul = (a: number, b: number): Operation => ({ kind: "multiply", operands: [a, b] });

  it("knows a giveaway: the question's own number, the result times a power of 10, or the result's first digits", () => {
    expect(exampleGivesAway(mul(2, 3), mul(20, 3))).toBe(true);
    expect(exampleGivesAway(mul(2, 3), mul(600, 10))).toBe(true);
    expect(exampleGivesAway(mul(2, 3), mul(850, 8))).toBe(true);
    expect(exampleGivesAway(mul(8, 2), mul(850, 8))).toBe(true);
    expect(exampleGivesAway(mul(2, 2), mul(850, 8))).toBe(false);
    expect(exampleGivesAway({ kind: "decimal-add", operands: [1.2, 1.3] }, { kind: "decimal-add", operands: [6.67, 2.55] })).toBe(false);
  });

  it("every claim's made example passes the check against its real question", () => {
    for (const raw of Object.values(CLAIMS)) {
      const pkg = claimTeaching(raw)!;
      expect(pkg, raw.id).not.toBeNull();
      expect(exampleGivesAway(pkg.easierExample!.operation, pkg.operation!), `${raw.id}: ${pkg.easierExample!.text}`).toBe(false);
    }
    const round = claimTeaching(CLAIMS.CLAIM_ROUND)!;
    expect(round.easierExample!.operation).not.toEqual(mul(2, 3));
  });

  it("prints no number of the question's own steps in the example (lesson 12, #737 review): 8 is the tens of 40 × 2", () => {
    const pkg = { operation: mul(40, 2), steps: workedSteps(mul(40, 2)), easierExample: { operation: mul(3, 3) } } as unknown as OperationPackage;
    const greater = { relation: "greater", choices: ["yes", "no"] } as unknown as Claim;
    expect(claimExample(greater, pkg)).toMatchObject({ value: 9, shown: 7, holds: true, word: "yes" });
    const equal = { relation: "equal", choices: ["true", "false"] } as unknown as Claim;
    const sum = { operation: { kind: "add", operands: [5, 5] }, steps: workedSteps({ kind: "add", operands: [5, 5] }), easierExample: { operation: { kind: "add", operands: [4, 5] } } } as unknown as OperationPackage;
    expect(claimExample(equal, sum)).toMatchObject({ value: 9, shown: 11, holds: false, word: "false" });
  });

  it("never prints or works out the question's answer or a multi-digit step value; a single digit is allowed (lesson 12, #737 review at 6dce58ee)", () => {
    expect(exampleShowsWork(mul(8, 3), mul(360, 4))).toBe(true);
    expect(exampleShowsWork(mul(6, 7), mul(870, 6))).toBe(true);
    expect(exampleShowsWork(mul(2, 2), mul(870, 6))).toBe(false);
    expect(exampleShowsWork(mul(2, 2), mul(870, 6), 52)).toBe(true);
    expect(exampleShowsWork({ kind: "divide", operands: [32, 2] }, { kind: "divide", operands: [96, 4] })).toBe(true);
    expect(exampleShowsWork({ kind: "decimal-add", operands: [1.2, 1.3] }, { kind: "decimal-add", operands: [6.67, 2.55] })).toBe(false);
    const stored = { ...FIXTURES.CLAIM_GT, easierExample: { text: "8 × 3 = ?", operation: mul(8, 3), answer: { type: "number", value: 24 }, steps: workedSteps(mul(8, 3)) } } as OperationPackage;
    expect(claimSessionPackage(stored)).toEqual({ held: "Maya cannot teach this circle question yet" });
    expect(claimSessionPackage({ ...stored, easierExample: { text: "2 × 3 = ?", operation: mul(2, 3), answer: { type: "number", value: 6 }, steps: workedSteps(mul(2, 3)) } } as OperationPackage)).toHaveProperty("pkg");
    for (const raw of Object.values(CLAIMS)) {
      const made = claimTeaching(raw)!;
      expect(exampleShowsWork(made.easierExample!.operation, made.operation!), `${raw.id}: ${made.easierExample!.text}`).toBe(false);
    }
  });
});

