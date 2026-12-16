import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import level9 from "../../../docs/workbook-v2-levels/level-9/placement-draft.json";
import level10 from "../../../docs/workbook-v2-levels/level-10/placement-draft.json";
import { PlacementMath } from "@/components/placement-math";
import { QuestionScreen } from "@/components/placement-v2-question";
import { questionPrompt } from "@/lib/assessment-v2-attempt/test-screen";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";

const topics: readonly { code: string; test?: unknown }[] = [...level9.topics, ...level10.topics];

function shownQuestions(row: string) {
  return topics.flatMap(topic => readTestRows(new FieldReader(), topic.code, topic.test, SHAPES) ?? [])
    .filter(({ id }) => row === "" || id === row)
    .flatMap(one => {
      const checked = checkedRow(one, SHAPES);
      if (!checked.ok) throw new Error(checked.problem);
      return checked.questions.map(({ prompt, form, boxes }) => {
        const { text, inline } = questionPrompt(prompt, form);
        const shown = renderToStaticMarkup(createElement(PlacementMath, { text }))
          .replace(/<[^>]+>/g, "").replaceAll("&gt;", ">").replaceAll("&lt;", "<")
          // The question keeps line breaks and collapses the spaces around them (white-space: pre-line).
          .replace(/ *\n */g, "\n");
        return { shown, inline, boxes };
      });
    });
}

describe("Level 9 and 10 placement prompts on screen", () => {
  it("end cleanly, and print every sign as a minus with even spacing", () => {
    const questions = shownQuestions("");
    expect(questions).toHaveLength(537);
    for (const { shown, inline } of questions) {
      // Only a blank on the same line can finish an open equation.
      if (!inline) expect(shown).not.toMatch(/[=:]\s*$/);
      expect(shown).not.toMatch(/(?<![\d.])1[a-z]/);
      expect(shown.replace(/\b[xy]-(?:intercept|axis|coordinate)\b/g, "")).not.toContain("-");
      expect(shown).not.toMatch(/[^\s][=+]|[=+][^\s]|(?:[\d)²³⁴]|\b[a-z])(?:−| −\S)/);
    }
  });

  // Maths large with small words: 68 prompts with the instruction first and 52 with the maths first. A new prompt that
  // joins or leaves this layout changes the count, so look at it on screen first.
  it("sets 120 standalone-maths prompts apart and reads each one out in full", () => {
    const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    const split = topics.flatMap(topic => readTestRows(new FieldReader(), topic.code, topic.test, SHAPES) ?? []).flatMap(one => {
      const checked = checkedRow(one, SHAPES);
      if (!checked.ok) throw new Error(checked.problem);
      return checked.questions.flatMap(({ prompt, form }) => {
        const html = renderToStaticMarkup(createElement(QuestionScreen, {
          view: {
            status: "in_progress", attemptId: "example", grade: 8, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
            question: { levelId: "level-9", topicId: "9-1", form, boxesCount: 1, lowestTerms: false, question: { id: "example", prompt } },
          },
          phone: false, saving: false, frozen: null, error: null, onSubmit: () => {},
        }));
        const shown = /<p class="pv2-question pv2-split"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1];
        if (!shown) return [];
        expect(words(shown)).toBe(words(renderToStaticMarkup(createElement(PlacementMath, { text: prompt }))));
        return [shown.startsWith('<span class="pv2-maths"') ? "maths first" : "instruction first"];
      });
    });
    expect(split.filter(order => order === "instruction first")).toHaveLength(68);
    expect(split.filter(order => order === "maths first")).toHaveLength(52);
  });

  it.each([
    ["equation-pairs", "Solve for x and y.\n3x + 2y = 1\n2x − y = 10", ["3", "-4"]],
    ["meet-opposite", "Where do the lines meet?\ny = 2x + 3\ny = −x − 3", ["-2", "-1"]],
    ["read-vertex", "Find the vertex.\ny = (x − 1)² + 1", ["1", "1"]],
    ["read-intercept", "Find the y-intercept.\ny = (x + 1)² − 2", ["0", "-1"]],
    ["find-parabola-coefficient", "The parabola y = ax²\nand the line y = x + 2\nmeet at x = 2. Find a.", ["1"]],
    ["intercept-from-point", "A line with slope −3\npasses through (2, −1).\nWhat is its y-intercept?", ["5"]],
    ["extreme", "What is the least value of y?\ny = x² + 2x − 1", ["-2"]],
    ["cuboid-face", "One rectangular face\nof a box is 4 by 3.\nHow long is the diagonal of that face?", ["5"]],
    ["cuboid-space", "A rectangular box is\n3 by 4 by 12.\nHow long is the longest diagonal through the box?", ["13"]],
    ["two-letter-factor", "x − ay is a factor of\nx² − xy − 2y²,\nand a > 0. Find a.", ["2"]],
    ["cube-factor-coefficient", "x³ + 8\n= (x + 2)(x² + bx + 4)\nfor all x. Find b.", ["-2"]],
    ["match-identity-coefficient", "(x + 2)(x − 3)\n= x² + bx − 6\nfor all x. Find b.", ["-1"]],
  ])("prints the first %s question in full and keeps its answer", (row, shown, boxes) => {
    expect(shownQuestions(row)[0]).toEqual({ shown, inline: false, boxes });
  });
});
