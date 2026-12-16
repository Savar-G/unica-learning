import { describe, expect, it } from "vitest";
import draft from "../../../docs/workbook-v2-levels/level-9/placement-draft.json";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import { BOX_NAMES, questionPrompt } from "@/lib/assessment-v2-attempt/test-screen";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows } from "@/lib/workbook-v2/bank/test-rows";
import { graphPrompt } from "@/lib/workbook-v2/graph-spec";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { GRAPH_READING_ITEMS } from "@/lib/workbook-v2/shapes/graph-reading";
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
    const expected = [12, 12, 13, 9, 13, 8, 15, 9, 10, 10, 19, 22, 18, 31, 24, 26, 24, 8, 8, 15];
    const report = testReport(draft);
    expect(report.topics.map(({ questions }) => questions)).toEqual(expected);
    expect(report.keys.size).toBe(306);
    expect(report.topics.filter(({ key }) => key).map(({ code, tested }) => [code, tested])).toEqual(
      [["9-7", true], ["9-14", true], ["9-20", true]],
    );
    expect(report.problems).toEqual([]);
    expect(report.topics.every(({ tested }) => tested)).toBe(true);
  });

  it.each([
    ["9-11", "graph.read-slope", "A line passes through the marked points (-1, -1) and (1, 3). What is the slope of the line shown?", ["2"]],
    ["9-12", "graph.read-y-intercept", "A line passes through (-3, -5) and (5, 3). What is the y-intercept of the line shown?", ["-2"]],
    ["9-13", "graph.read-x-intercept", "Two points are marked: (0, -2) and (3, 1). A straight line passes through both marked points. At what value of x does it cross the x-axis?", ["2"]],
    ["9-14", "graph.read-meet", "A line passes through (-2, -4) and (2, 4). A line passes through (-2, 5) and (5, -2). At what point do the two lines meet?", ["1", "2"]],
    ["9-15", "graph.read-vertex", "A parabola passes through (1, -2), (3, -2) and (4, 1). What is the vertex of the parabola shown?", ["2", "-3"]],
    ["9-16", "graph.read-turning-point", "A parabola passes through (-2, 2), (0, 2) and (1, -1). The parabola shown opens downward. What is its vertex?", ["-1", "3"]],
    ["9-17", "graph.read-line-parabola", "A line passes through (0, -2) and (3, 4). A parabola passes through (-3, 0), (-2, -3) and (0, -3). The line meets the parabola at two points. What is the meeting point with the greater x-coordinate?", ["1", "0"]],
  ])("asks the approved graph question in %s, and draws every graph prompt with no printed blank", (code, shape, prompt, boxes) => {
    expect(GRAPH_READING_ITEMS.find(item => item.topic === code)?.shape).toBe(shape);
    const rows = readTestRows(new FieldReader(), code, draft.topics.find(topic => topic.code === code)?.test, SHAPES) ?? [];
    const questions = rows.map(row => checkedRow(row, SHAPES)).map(checked => checked.ok ? checked.questions : []);
    const graphs = questions[rows.findIndex(row => "shape" in row && row.shape === shape)];
    expect(graphs.find(question => question.prompt === prompt)?.boxes).toEqual(boxes);
    for (const question of graphs) {
      expect(graphPrompt(question.prompt)).not.toBeNull();
      expect(question.prompt).toMatch(/\?$/);
    }
    // The test picks at random within a topic, so neither kind of question may crowd out the other.
    const share = graphs.length / questions.flat().length;
    expect(share).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.6);
  });

  it("names neither meeting point in the words of a 9-17 graph, and draws the same line and parabola", () => {
    const rows = readTestRows(new FieldReader(), "9-17", draft.topics.find(topic => topic.code === "9-17")?.test, SHAPES) ?? [];
    const row = rows.find(({ id }) => id === "read-line-parabola");
    const checked = row && checkedRow(row, SHAPES);
    if (!checked?.ok) throw new Error("9-17 has no graph questions");
    expect(checked.questions).toHaveLength(12);
    for (const { prompt, boxes: [x, y] } of checked.questions) {
      const graph = graphPrompt(prompt);
      if (!graph?.spec.parabola) throw new Error(prompt);
      const { h, k } = graph.spec.parabola;
      expect(graph.description).not.toContain(`(${x}, ${y})`);
      expect(graph.description).not.toContain(`(${h}, ${k})`);
      // The line runs through the vertex and the answer, its two meeting points with y = (x − h)² − 4.
      const slope = (Number(y) - k) / (Number(x) - h);
      expect(graph.spec).toEqual({ ...graph.spec, lines: [{ slope, intercept: k - slope * h || 0 }], parabola: { a: 1, h, k: -4 }, points: [] });
    }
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
          // A text question that opened like a graph description would lose its first sentence on screen.
          expect(graphPrompt(question.prompt) !== null, question.prompt).toBe("shape" in row && row.shape.startsWith("graph."));
          const shown = questionPrompt(question.prompt, question.form);
          expect(shown.text).not.toBe("");
          expect(shown.text).not.toMatch(/^(?:draw|graph|plot)\b/i);
        }
      }
    },
  );
});
