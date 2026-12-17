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

  // Small words, then large maths: 68 prompts stored in that order, 52 stored with the maths first, and 44 typed-expression
  // prompts stored with no words, whose instruction the screen adds. A new prompt that joins or leaves this layout changes
  // a count, so look at it on screen first.
  it("shows the instruction first, reads each prompt out in full, and leaves no typed expression without an instruction", () => {
    const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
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
        const typed = form === "collected_polynomial" || form === "complete_factorization";
        const shown = /<p class="pv2-question pv2-split"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1];
        if (!shown) {
          if (typed) throw new Error(`no instruction on ${JSON.stringify(prompt)}`);
          return [];
        }
        const [instruction, maths] = shown.split('<span class="pv2-sr">');
        expect(instruction).toMatch(/^<span class="pv2-instruction">[^<]+<\/span>$/);
        expect(maths).toContain('<span class="pv2-maths"');
        const stored = words(renderToStaticMarkup(createElement(PlacementMath, { text: questionPrompt(prompt, form).text })));
        const order = {
          "instruction first": `${words(instruction)} ${words(maths)}`,
          "maths first": `${words(maths)} ${words(instruction)}`,
          "instruction added": `${words(maths)} =`,
        };
        const found = Object.entries(order).find(([, text]) => text === stored)?.[0];
        expect(found, prompt).toBeDefined();
        if (found === "instruction added") expect(typed).toBe(true);
        const name = /<label class="pv2-sr" for="([^"]+)">([^<]+)<\/label><textarea[^>]+id="\1"/.exec(html)?.[2];
        if (typed) expect(name).toBe(found === "instruction added" ? "Your answer" : form === "complete_factorization" ? "Complete factorization" : "Collected expression");
        return [found];
      });
    });
    const count = (order: string) => split.filter(one => one === order).length;
    expect([count("instruction first"), count("maths first"), count("instruction added")]).toEqual([68, 52, 44]);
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
