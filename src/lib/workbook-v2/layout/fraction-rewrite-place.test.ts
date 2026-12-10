import { describe, expect, it } from "vitest";
import { questionRows } from "../checks/printed-answers";
import type { Answer, EquationFace } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { itemRegions } from "./build-pages";
import { REWRITE_TEMPLATES } from "./fraction-rewrite-place";
import { fitProblem, TEMPLATES } from "./templates";

const term = (source: string, blank: string, target: string) =>
  [{ text: source }, { text: "=" }, { blank }, { text: "/" }, { text: target }];
const key = (name: string, value: string) => ({ name, value, kind: "whole-number" as const });

describe("numerator-only rewrite worksheets", () => {
  it.each(Object.entries(REWRITE_TEMPLATES))("prints replayable numerator blanks in %s", (id, style) => {
    const template = TEMPLATES.get(id)!;
    const first = term("1/5", "blank-1", "35");
    const face: EquationFace = { kind: "equation", tokens: style === "pair" ? [...first, ...term("2/7", "blank-2", "35")] : first };
    const answer: Answer = { parts: style === "pair" ? [key("blank-1", "7"), key("blank-2", "10")] : [key("blank-1", "7")] };
    expect(fitProblem(template, face, answer)).toBeNull();
    for (const side of ["front", "back"] as const) {
      const regions = itemRegions(template.sides[side].places[0], { id: `sheet/1/${side}/1`, number: 1, face, answer }, (name) => name);
      const boxes = regions.filter(({ role }) => role === "answer");
      expect(boxes.map(({ rect, part }) => [rect.w, rect.h, part])).toEqual(answer.parts.map(({ name }) => [42, 34, name]));
      const expected = style === "pair" ? ["1/5=□/35", "2/7=□/35"] : ["1/5=□/35"];
      expect(questionRows(regions, face)).toEqual(expected);
      const label = regions.find((r) => r.role === "label")!;
      expect(label.ink[0]).toMatchObject({ kind: "text", role: PRINTED_ROLES.tokens });
      if (id === "book-rewrite-pairs-1x8") {
        expect(template.sides[side].places).toHaveLength(8);
        expect(boxes[0].rect.y).toBe(boxes[1].rect.y);
        expect(boxes[1].rect.x).toBeGreaterThan(boxes[0].rect.x + boxes[0].rect.w);
      }
      const question = regions.find((r) => r.role === "question")!;
      const equals = question.ink.filter((ink) => ink.kind === "text" && ink.text === "=");
      expect(equals).toHaveLength(boxes.length);
      for (const [i, mark] of equals.entries()) {
        expect(boxes[i].rect.x - mark.rect.x - mark.rect.w).toBeCloseTo(3.18);
      }
      if (style !== "slash") {
        expect(question.ink.filter((ink) => ink.kind === "fill")).toHaveLength(boxes.length);
        const changed = regions.map((r) => r.role !== "question" ? r : { ...r, ink: r.ink.map((ink, i) => i === 4 ? { ...ink, rect: { ...ink.rect, x: ink.rect.x + 8 } } : ink) });
        expect(questionRows(changed, face)).toEqual([]);
        const markIndexes = boxes.flatMap((_, row) => [0, 2, 4].map((position) => 5 * row + position));
        const reads = markIndexes.map((index) => {
          const leftAligned = { ...question, ink: question.ink.map((mark, i) =>
            i === index && mark.kind === "text" ? { ...mark, align: "left" as const } : mark) };
          return questionRows(regions.map((region) => region === question ? leftAligned : region), face);
        });
        expect(reads).toEqual(markIndexes.map(() => []));
      }
      expect(question.ink.filter((ink) => ink.kind === "text").every(({ role }) => role === PRINTED_ROLES.tokens)).toBe(true);
    }
  });
});
