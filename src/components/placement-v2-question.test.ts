import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import level9 from "../../docs/workbook-v2-levels/level-9/placement-draft.json";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { QuestionScreen } from "./placement-v2-question";

describe("placement question notation", () => {
  it.each([level9])("typesets roots and exponents in every affected $id prompt", (draft) => {
    let roots = 0;
    let powers = 0;
    for (const topic of draft.topics) {
      if (!topic.test) continue;
      const reader = new FieldReader();
      const rows = readTestRows(reader, topic.code, topic.test, SHAPES);
      if (!rows) throw new Error(reader.problems.join("\n"));
      for (const row of rows) {
        const checked = checkedRow(row, SHAPES);
        if (!checked.ok) throw new Error(checked.problem);
        for (const question of checked.questions) {
          if (!/sqrt\(|\^/.test(question.prompt)) continue;
          const html = renderToStaticMarkup(createElement(QuestionScreen, {
            view: {
              status: "in_progress", attemptId: "sample", grade: 9, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
              question: {
                levelId: draft.level.id, topicId: topic.code, question, form: question.form,
                boxesCount: question.boxes.length, lowestTerms: question.lowestTerms,
              },
            },
            phone: false, saving: false, frozen: null, error: null, onSubmit: () => {},
          }));
          expect(html, question.prompt).not.toMatch(/sqrt\(|\^/);
          if (question.prompt.includes("sqrt(")) {
            expect(html, question.prompt).toContain('class="placement-radical"');
            roots++;
          }
          if (question.prompt.includes("^")) {
            expect(html, question.prompt).toMatch(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/);
            powers++;
          }
        }
      }
    }
    expect(roots).toBeGreaterThan(0);
    expect(powers).toBeGreaterThan(0);
  });

  it("shows the bank instruction and a stacked polynomial fraction with compact terms", () => {
    const html = renderToStaticMarkup(createElement(QuestionScreen, {
      view: {
        status: "in_progress", attemptId: "sample", grade: 9, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
        question: {
          levelId: "level-10", topicId: "10-7", form: "collected_polynomial", boxesCount: 1, lowestTerms: false,
          question: { id: "sample", prompt: "Simplify.\n(10 x^2 y − 20 x y^2)⁄(5 x y)" },
        },
      },
      phone: true, saving: false, frozen: null, error: null, onSubmit: () => {},
    }));
    expect(html).toContain("Simplify.");
    expect(html).toContain('class="pv2-sr"');
    expect(html).toContain('class="placement-fraction" role="math"');
    expect(html).toContain('<span aria-hidden="true">10x²y − 20xy²</span><span aria-hidden="true">5xy</span>');
    expect(html).not.toMatch(/sqrt\(|\^|⁄|10 x/);
  });

  it("keeps the authored separator between the solid's dimensions", () => {
    const html = renderToStaticMarkup(createElement(QuestionScreen, {
      view: {
        status: "in_progress", attemptId: "sample", grade: 9, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
        question: {
          levelId: "level-9", topicId: "9-20", form: "number", boxesCount: 1, lowestTerms: false,
          question: { id: "slant", prompt: "Right sq. pyr., s=8 h=3: slant ht=□" },
        },
      },
      phone: true, saving: false, frozen: null, error: null, onSubmit: () => {},
    }));
    expect(html).toContain("s=8 h=3");
  });

  it.each([
    ["Find the x and y coordinates of the point where the lines y=2x+2 and y=-x-1 cross.", [
      "Find the x and y coordinates", "y = 2x + 2", "y = −x − 1", "cross.", "<legend>Enter x and y</legend>",
    ]],
    ["2×3<8>5", ["2 × 3 &lt; 8 &gt; 5"]],
    ["Vertex of y=x^2/2-x+3/2=□", [
      'aria-label="x squared over 2"', 'aria-label="3 over 2"',
      '<span aria-hidden="true">x²</span><span aria-hidden="true">2</span>', " − x + ",
    ]],
  ])("spaces operators and stacks fractions in %s", (prompt, expected) => {
    const html = renderToStaticMarkup(createElement(QuestionScreen, {
      view: {
        status: "in_progress", attemptId: "sample", grade: 9, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
        question: {
          levelId: "level-9", topicId: "9-7", form: "solution_pair", boxesCount: 2, lowestTerms: false,
          question: { id: "sample", prompt },
        },
      },
      phone: true, saving: false, frozen: null, error: null, onSubmit: () => {},
    }));
    for (const fragment of expected) expect(html).toContain(fragment);
  });
});
