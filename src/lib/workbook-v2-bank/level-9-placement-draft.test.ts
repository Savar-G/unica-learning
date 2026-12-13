import { describe, expect, it } from "vitest";
import draft from "../../../docs/workbook-v2-levels/level-9/placement-draft.json";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import { BOX_NAMES, questionPrompt } from "@/lib/assessment-v2-attempt/test-screen";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { checkDraft } from "./draft";
import { ladderProblems } from "./ladder";
import { testReport } from "./test-topics";

describe("Level 9 placement draft", () => {
  it("passes native draft admission and keeps all 20 topics in a placement-only ladder", () => {
    expect(checkDraft(draft)).toMatchObject({ ok: true });
    expect(ladderProblems(draft)).toEqual([]);
    expect(draft.topics.map((topic) => topic.code)).toEqual(
      Array.from({ length: 20 }, (_, i) => `9-${i + 1}`),
    );
    expect(draft.sheets).toEqual([]);
    expect(draft.topics.every((topic) => topic.sheets.length === 0)).toBe(true);
    // The archived Level 8 test-only snapshot covers these prerequisites. Hosted pins
    // are checked separately before a freeze.
    expect([...new Set(draft.topics.flatMap((topic) => topic.buildsOn))].sort()).toEqual(
      ["8-10", "8-12", "8-13", "8-14", "8-15", "8-16", "8-17", "8-2", "8-4", "8-7"],
    );
  });

  it("counts each prompt once and gives the three key topics enough checked questions", () => {
    const expected = [12, 12, 13, 9, 10, 8, 15, 9, 10, 10, 9, 10, 8, 16, 12, 14, 12, 8, 8, 15];
    const report = testReport(draft);
    expect(report.topics.map(({ questions }) => questions)).toEqual(expected);
    expect(report.keys.size).toBe(220);
    expect(report.topics.filter(({ key }) => key).map(({ code, tested }) => [code, tested])).toEqual(
      [["9-7", true], ["9-14", true], ["9-20", true]],
    );
    expect(report.problems).toEqual([]);
    expect(report.topics.every(({ tested }) => tested)).toBe(true);
  });

  it.each(draft.topics.filter((topic) => topic.test !== undefined))(
    "checks and marks each question in $code through the placement forms", (topic) => {
      const reader = new FieldReader();
      const rows = readTestRows(reader, topic.code, topic.test, SHAPES);
      if (!rows) throw new Error(reader.problems.join("\n"));
      for (const row of rows) {
        const checked = checkedRow(row, SHAPES);
        if (!checked.ok) throw new Error(checked.problem);
        for (const question of checked.questions) {
          const key = { ...question, levelId: draft.level.id, topicId: topic.code };
          expect(question.boxes).toHaveLength(BOX_NAMES[question.form].length);
          expect(markAnswerV2(question.boxes, key), question.prompt).toMatchObject({ ok: true, right: true });
          const shown = questionPrompt(question.prompt, question.form);
          expect(shown.text).not.toBe("");
          expect(shown.text).not.toMatch(/^(?:draw|graph|plot)\b/i);
        }
      }
    },
  );
});
