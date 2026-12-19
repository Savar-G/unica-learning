import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import level2 from "../../docs/workbook-v2-levels/level-2/placement-draft.json";
import level9 from "../../docs/workbook-v2-levels/level-9/placement-draft.json";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows } from "@/lib/workbook-v2/bank/test-rows";
import { markAnswerV2 } from "@/lib/assessment-v2-attempt/marking";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { hasPlacementMath, PlacementMath } from "./placement-math";
import { notationFixtures } from "./placement-notation.fixtures";
import { QuestionScreen } from "./placement-v2-question";

describe("placement question notation", () => {
  it.each(notationFixtures())("renders the $form observed in the Grade 7–8 walkthrough", ({ prompt, visible, fractions }) => {
    expect(hasPlacementMath(prompt)).toBe(true);
    const html = renderToStaticMarkup(createElement(PlacementMath, { text: prompt }));
    expect(html.replace(/<[^>]+>/g, "")).toContain(visible);
    expect(html).not.toContain("^");
    if (prompt.startsWith("((")) expect(html.match(/class="placement-fraction"/g)).toHaveLength(3);
    for (const [top, bottom] of fractions) {
      expect(html).toContain(`<span aria-hidden="true">${top}</span><span aria-hidden="true">${bottom}</span>`);
    }
  });

  it.each([
    ["Find last year's x and y.", "Find last year's x and y."],
    ["Find last year’s x = 3 and y = 4.", "Find last year’s x = 3 and y = 4."],
    ["One jug weighs 1,820 g and another weighs 1,070 g.", "One jug weighs 1,820 g and another weighs 1,070 g."],
    ["Find 480 g − 215 g.", "Find 480 g − 215 g."],
    ["Simplify 2 x^2 - 3 x y.", "Simplify 2x² − 3xy."],
    ["Simplify 2 xy + 3 xy.", "Simplify 2xy + 3xy."],
  ])("keeps prose spaces and compacts algebraic products in %s", (text, expected) => {
    const html = renderToStaticMarkup(createElement(PlacementMath, { text }));
    expect(html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'")).toBe(expected);
  });

  it.each([
    ["-8/27x^3", "−827x³", 1],
    ["+8/27x^3", "+827x³", 1],
    ["x=-1/2", "x = −12", 1],
    ["(-2/3x)^3", "(−23x)³", 1],
    ["(− 2⁄3 x)^3", "(− 23x)³", 0],
    ["x-1/2", "x − 12", 0],
    ["1/2", "12", 0],
    ["-7", "−7", 0],
    ["−(x + 1)/(2x)", "−x + 12x", 1],
    ["−2/sqrt(3)", "−2√3", 1],
  ])("keeps the math text and separates an adjacent unary sign in %s", (text, visible, signed) => {
    const html = renderToStaticMarkup(createElement(PlacementMath, { text }));
    expect(html.replace(/<[^>]+>/g, "")).toBe(visible);
    expect(html.match(/class="placement-signed-fraction"/g) ?? []).toHaveLength(signed);
  });

  it("keeps a long saved expression in a wrapping, labelled answer field", () => {
    const value = "17x^4-15x^3+28x^2-43x+71";
    const html = renderToStaticMarkup(createElement(QuestionScreen, {
      view: {
        status: "in_progress", attemptId: "example", grade: 8, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
        question: {
          levelId: "level-8", topicId: "8-14", form: "collected_polynomial", boxesCount: 1, lowestTerms: false,
          question: { id: "example", prompt: "3x^2 + 2x^2=□" },
        },
      },
      phone: true, saving: true, frozen: [value], error: null, onSubmit: () => {},
    }));
    expect(html).toContain('<textarea class="pv2-input pv2-expression-input"');
    expect(html).toContain(">" + value + "</textarea>");
    expect(html).toMatch(/<label class="pv2-sr" for="([^"]+)">Your answer<\/label>.*<textarea[^>]+id="\1"/);
  });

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

  it("serves an approved Level 2 sum on two lines with one numeric response", () => {
    const row = level2.topics.find(({ code }) => code === "2-10")?.test.find(({ id }) => id === "e2-add-268-157");
    const reader = new FieldReader();
    const input = readTestRows(reader, "Adding", [row], SHAPES)?.[0];
    if (!input) throw new Error(reader.problems.join(" "));
    const checked = checkedRow(input, SHAPES);
    if (!checked.ok) throw new Error(checked.problem);
    const [question] = checked.questions;
    expect(question).toMatchObject({ prompt: "268\n+157", form: "number", boxes: ["425"] });
    const key = { ...question, levelId: "level-2", topicId: "2-10" };
    expect(markAnswerV2(["425"], key)).toMatchObject({ right: true });
    expect(markAnswerV2(["415"], key)).toMatchObject({ right: false });
    const html = renderToStaticMarkup(createElement(QuestionScreen, {
      view: {
        status: "in_progress", attemptId: "synthetic", grade: 3, answeredCount: 0, twoBoxAnswered: 0, resumeUntil: "",
        question: { levelId: key.levelId, topicId: key.topicId, question, form: question.form, boxesCount: question.boxes.length, lowestTerms: false },
      },
      phone: false, saving: false, frozen: null, error: null, onSubmit: () => {},
    }));
    expect(html).toMatch(/268\s*\+\s*157/);
    expect(html.match(/class="pv2-one"/g)).toHaveLength(1);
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
    ["y=2x+2, y=-x-1; meet at=□", ["y = 2x + 2", "y = −x − 1;"]],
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

it("keeps a power on the bracketed denominator it was typed on", () => {
  const html = renderToStaticMarkup(createElement(PlacementMath, { text: "(x+1)/(x+2)^2" }));
  expect(html).not.toContain("placement-fraction");
  expect(html.replace(/<[^>]+>/g, "")).toBe("(x + 1)/(x + 2)²");
});
