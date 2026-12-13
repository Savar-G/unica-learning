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
    const expected = [12, 12, 13, 9, 13, 8, 15, 9, 10, 10, 9, 10, 8, 16, 12, 14, 12, 8, 8, 15];
    const report = testReport(draft);
    expect(report.topics.map(({ questions }) => questions)).toEqual(expected);
    expect(report.keys.size).toBe(223);
    expect(report.topics.filter(({ key }) => key).map(({ code, tested }) => [code, tested])).toEqual(
      [["9-7", true], ["9-14", true], ["9-20", true]],
    );
    expect(report.problems).toEqual([]);
    expect(report.topics.every(({ tested }) => tested)).toBe(true);
  });

  it("requires simplifying the denominator radical in 9-5", () => {
    const row = draft.topics.find(topic => topic.code === "9-5")?.test[0];
    const reader = new FieldReader();
    const [checked] = readTestRows(reader, "9-5", [row], SHAPES) ?? [];
    if (!checked) throw new Error(reader.problems.join("\n"));
    const result = checkedRow(checked, SHAPES);
    if (!result.ok) throw new Error(result.problem);
    expect(result.questions).toHaveLength(7);
    for (const { prompt, boxes: [box] } of result.questions) {
      const match = /(\d+)\/sqrt\((\d+)\).*k sqrt\((\d+)\)/.exec(prompt);
      if (!match) throw new Error(prompt);
      const [top, denominatorRadicand, outputRadicand] = match.slice(1).map(Number);
      const coefficient = Number(box);
      expect(top ** 2).toBe(coefficient ** 2 * outputRadicand * denominatorRadicand);
      expect(top / denominatorRadicand).not.toBe(coefficient);
      expect(top / outputRadicand).not.toBe(coefficient);
    }
  });

  it("varies the slopes in 9-13 and preserves the intersection read from each prompt", () => {
    const topic = draft.topics.find(one => one.code === "9-13");
    const reader = new FieldReader();
    const [row] = readTestRows(reader, "9-13", topic?.test, SHAPES) ?? [];
    if (!row) throw new Error(reader.problems.join("\n"));
    const result = checkedRow(row, SHAPES);
    if (!result.ok) throw new Error(result.problem);
    const slopes = result.questions.map(({ prompt, boxes: [x, y] }) => {
      const points = /line through \((-?\d+), (-?\d+)\) and \((-?\d+), (-?\d+)\)\.$/.exec(prompt);
      if (!points) throw new Error(prompt);
      const [x1, y1, x2, y2] = points.slice(1).map(Number);
      const slope = (y2 - y1) / (x2 - x1);
      expect(y1 + slope * (Number(x) - x1)).toBe(0);
      expect(y).toBe("0");
      return slope;
    });
    expect(new Set(slopes)).toEqual(new Set([-2, -1, 1, 2]));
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
