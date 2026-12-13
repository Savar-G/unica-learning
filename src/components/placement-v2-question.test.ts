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
            expect(html, question.prompt).toContain("<msqrt>");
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
});
