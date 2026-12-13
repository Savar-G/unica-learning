import { describe, expect, it } from "vitest";
import level9 from "../../../docs/workbook-v2-levels/level-9/placement-draft.json";
import level10 from "../../../docs/workbook-v2-levels/level-10/placement-draft.json";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import { BOX_NAMES } from "@/lib/assessment-v2-attempt/test-screen";
import { checkedRow, TEST_FORMS } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { checkDraft } from "./draft";
import { ladderLevelOf } from "./ladder-level";
import { ladderProblems } from "./ladder";
import { testReport, withTestedFlags } from "./test-topics";

const below = testReport(level9);
const testedElsewhere = new Map(below.topics.map(({ code, tested }) => [code, tested]));
const report = testReport(level10, { testedElsewhere, frozenBelow: new Set(["9"]), taken: below.keys });

describe("Level 10 placement draft", () => {
  it("meets the eligibility rules with tested Level 9 prerequisites and unique prompts", () => {
    expect(checkDraft(level10)).toMatchObject({ ok: true });
    expect(ladderProblems(level10)).toEqual([]);
    expect(below.problems).toEqual([]);
    expect(report.problems).toEqual([]);
    expect(report.keys.size).toBe(215);
    expect(report.topics.map(({ questions }) => questions)).toEqual(
      [8, 9, 10, 10, 10, 0, 15, 12, 11, 10, 13, 12, 10, 15, 10, 8, 16, 10, 10, 16],
    );
    expect(report.topics.filter(({ key }) => key).map(({ code }) => code)).toEqual(["10-7", "10-14", "10-20"]);
    expect(report.topics.filter(({ tested }) => !tested).map(({ code }) => code)).toEqual(["10-6"]);
    expect(level10.topics.every(({ buildsOn }) => buildsOn.every(code => testedElsewhere.get(code) === true))).toBe(true);
    expect(level10.sheets).toEqual([]);
    expect(level10.topics.every(({ sheets }) => sheets.length === 0)).toBe(true);
  });

  it("serves and marks all 215 checked keys through answer boxes", () => {
    const result = ladderLevelOf(withTestedFlags(level10, report), "level-10", "10", SHAPES, below.keys);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const { level, answers } = result.read;
    expect(level.groups.map(group => group.topics.filter(topic => topic.tested).length)).toEqual([6, 7, 6]);
    expect(Object.keys(answers)).toHaveLength(215);
    for (const group of level.groups) {
      for (const topic of group.topics) {
        for (const question of topic.questions) {
          const key = answers[question.id];
          expect(key.boxes).toHaveLength(BOX_NAMES[key.form].length);
          expect(markAnswerV2(key.boxes, key), question.prompt).toMatchObject({ ok: true, right: true });
          if (topic.id === "10-7") expect(question.prompt.split("\n")[0]).toBe("Simplify.");
          if (topic.id === "10-13") expect(key.form).toBe("number");
          if (topic.id === "10-14") expect(question.prompt).toMatch(/^Find the sum of the squares of the roots of .+=0\.$/);
          if (topic.id === "10-16") expect(question.prompt).toMatch(/^Find the constant term of the quotient when /);
          if (topic.id === "10-17") expect(question.prompt).toMatch(/^Find the remainder when .+ is divided by .+\.$/);
          if (topic.id === "10-20") {
            expect(question.prompt).toMatch(/^Find the (?:least value of x \+ \d+\/x for x > 0|value of x > 0 at which x \+ \d+\/x is least)\.$/);
          }
        }
      }
    }
    expect(TEST_FORMS).not.toContain("solution-kind");
  });

  it.each([
    [1, "2x+4y", "2(x+2y)"],
    [7, "3x^2-2x", "x(3x-2)"],
    [10, "3x^3-2x", "x(3x^2-2)"],
    [11, "x^2+2x", "x(x+2)"],
    [12, "2x^2+3x", "x(2x+3)"],
    [14, "2x^3-x", "x(2x^2-1)"],
  ])("credits the expanded and factored answers for 10-7 item %i only when the skill allows it", (item, expanded, factored) => {
    const result = ladderLevelOf(withTestedFlags(level10, report), "level-10", "10", SHAPES, below.keys);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const key = result.read.answers[`10-7/reduce-algebraic-fractions-${item}`];
    expect(key.boxes).toEqual([expanded]);
    expect(markAnswerV2([expanded], key)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2([factored], key)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2([`2 × ${factored}`], key)).toMatchObject({ ok: true, right: false });
    const expansionKey = { ...key, topicId: "10-1", allowFactoredPolynomial: undefined };
    expect(markAnswerV2([expanded], expansionKey)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2([factored], expansionKey)).toMatchObject({ ok: true, right: false });
  });

  it.each([
    ["two-letter-factor", 3, "3"],
    ["cube-factor-coefficient", 2, "-2"],
    ["cube-factor-coefficient", 3, "3"],
    ["discriminant", 2, "8"],
    ["discriminant", 3, "-12"],
    ["discriminant", 4, "0"],
    ["sum-of-squared-roots", 3, "10"],
    ["sum-of-squares-noninteger-roots", 2, "7"],
    ["sum-of-squares-noninteger-roots", 4, "21"],
    ["system-positive-x", 3, "3"],
    ["quotient-constant", 7, "1"],
    ["factor-zero", 4, "4"],
    ["identity-coefficient", 2, "-1"],
    ["mean-inequality-minimum", 5, "10"],
    ["mean-inequality-equality", 5, "5"],
  ])("checks the printed %s step at size %i", (mode, n, expected) => {
    const result = checkedRow({ id: mode, shape: "placement.algebra", form: "number", limits: { mode, size: { min: n, max: n } } }, SHAPES);
    if (!result.ok) throw new Error(result.problem);
    expect(result.questions).toHaveLength(1);
    const [question] = result.questions;
    expect(question.boxes, question.prompt).toEqual([expected]);
  });
});
