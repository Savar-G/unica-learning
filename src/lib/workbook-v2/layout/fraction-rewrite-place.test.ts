import { describe, expect, it } from "vitest";
import { checkPage } from "../checks/page-rules";
import { questionRows } from "../checks/printed-answers";
import { rewritePrintProblems } from "../checks/rewrite-print";
import { CONTENT_WIDTH, contentLeft, MIXED_REWRITE_TEMPLATE, type Answer, type BookItem, type EquationFace } from "../contract";
import { PRINTED_ROLES } from "../type-roles";
import { buildPages, itemRegions } from "./build-pages";
import { placeRewrite, rewriteBox, rewriteTermCount, REWRITE_TEMPLATES } from "./fraction-rewrite-place";
import { sourceTemplate } from "./source-layout";
import { fitProblem, placeProblem, TEMPLATES } from "./templates";
import { WORKSHEET_EQUALS_BOX_GAP } from "./worksheet-math-ink";

const term = (source: string, blank: string, target: string) =>
  [{ text: source }, { text: "=" }, { blank }, { text: "/" }, { text: target }];
const key = (name: string, value: string) => ({ name, value, kind: "whole-number" as const });

describe("numerator-only rewrite worksheets", () => {
  it.each(Object.entries(REWRITE_TEMPLATES))("prints replayable numerator blanks in %s", (id, style) => {
    const template = TEMPLATES.get(id)!;
    const operands = ["1/5", "2/7", "3/4"].slice(0, rewriteTermCount(style));
    const target = style === "triple" ? "140" : "35";
    const values = style === "triple" ? ["28", "40", "105"] : ["7", "10"];
    const face: EquationFace = { kind: "equation", tokens: operands.flatMap((operand, i) => term(operand, "blank-" + (i + 1), target)) };
    const answer: Answer = { parts: operands.map((_, i) => key("blank-" + (i + 1), values[i])) };
    expect(fitProblem(template, face, answer)).toBeNull();
    for (const side of ["front", "back"] as const) {
      const regions = itemRegions(template.sides[side].places[0], { id: `sheet/1/${side}/1`, number: 1, face, answer }, (name) => name);
      const boxes = regions.filter(({ role }) => role === "answer");
      expect(boxes.map(({ rect, part }) => [rect.w, rect.h, part])).toEqual(answer.parts.map(({ name }) => [rewriteBox(style).w, rewriteBox(style).h, name]));
      const expected = operands.map(operand => operand + "=□/" + target);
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
  const boundaries = [
    { source: "9/10", numerator: "99", other: "1/11", otherNumerator: "10", target: "110" },
    { source: "10/11", numerator: "100", other: "1/10", otherNumerator: "11", target: "110" },
    { source: "19/20", numerator: "361", other: "18/19", otherNumerator: "360", target: "380" },
  ];
  it.each(boundaries)("checks the $numerator key on mixed review worksheets", ({ source, numerator, other, otherNumerator, target }) => {
    const template = TEMPLATES.get(MIXED_REWRITE_TEMPLATE)!;
    const pair: EquationFace = { kind: "equation", tokens: [...term(source, "blank-1", target), ...term(other, "blank-2", target)] };
    const lcm: EquationFace = { kind: "equation", tokens: [{ text: "LCM(16,28)" }, { text: "=" }, { blank: "answer" }] };
    const lcmKey = { parts: [key("answer", "112")] };
    const pairKey = { parts: [key("blank-1", numerator), key("blank-2", otherNumerator)] };
    const sides = ["front", "back"] as const;
    const spec = { instruction: "Find the least common multiple or rewrite both fractions.", template, rows: [] };
    const sheet = { id: "mixed-review", firstPage: 1, topic: { id: "review", code: "5-1", title: "Review" }, front: spec, back: spec };
    const items: BookItem[] = sides.flatMap((side) => template.sides[side].places.map((_, i) => ({
      id: `${sheet.id}/1/${side}/${i + 1}`, sheetId: sheet.id, side, number: i + 1, rowId: i < 2 ? "lcm" : "rewrite",
      shape: i < 2 ? "lcm.pair" : "frac.rewrite", shapeVersion: 1, question: {},
      face: i < 2 ? lcm : pair, answer: i < 2 ? lcmKey : pairKey, steps: [], difficulty: 0,
    })));
    const places = template.sides.back.places;
    expect(placeProblem(template, places[0], pair, pairKey)).not.toBeNull();
    expect(placeProblem(template, places[2], lcm, lcmKey)).not.toBeNull();
    const result = buildPages([{ sheet, levelName: "5", attempt: 1, qr: { front: "https://example.test/front", back: "https://example.test/back" }, items }]);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    for (const page of result.pages) {
      expect(checkPage(page, items)).toEqual([]);
      const onPage = items.filter(({ side }) => side === page.side);
      for (const item of onPage) {
        const regions = page.regions.filter(({ item: id }) => id === item.id);
        const answers = regions.filter(({ role }) => role === "answer");
        const reaches = regions.filter(({ role }) => role === "reach");
        expect(answers.map(({ part }) => part)).toEqual(item.answer.parts.map(({ name }) => name));
        expect(reaches.map(({ part }) => part)).toEqual(answers.map(({ part }) => part));
        const label = regions.find(({ role }) => role === "label")!;
        const question = regions.find(({ role }) => role === "question")!;
        expect(label.ink[0]).toMatchObject({ text: `(${item.number})`, role: PRINTED_ROLES.tokens });
        expect(question.ink.filter((mark) => mark.kind === "text").every((mark) => mark.role === PRINTED_ROLES.tokens)).toBe(true);
        if (item.number <= 2) {
          const [prompt, equals] = question.ink;
          expect(prompt).toMatchObject({ text: "LCM(16,28)" });
          expect(equals).toMatchObject({ text: "=" });
          expect(prompt.rect.x - label.rect.x - label.rect.w).toBeGreaterThanOrEqual(3.999);
          expect(equals.rect.x - prompt.rect.x - prompt.rect.w).toBeCloseTo(4);
          expect(answers[0].rect.x - equals.rect.x - equals.rect.w).toBeCloseTo(WORKSHEET_EQUALS_BOX_GAP);
          expect(answers.map(({ rect }) => [rect.w, rect.h])).toEqual([[72, 40]]);
          expect(questionRows(regions, item.face)).toEqual(["LCM(16,28)=□"]);
        } else {
          expect(answers.map(({ rect }) => [rect.w, rect.h])).toEqual([[42, 34], [42, 34]]);
          expect(answers[0].rect.y).toBe(answers[1].rect.y);
          expect(reaches[0].rect.x + reaches[0].rect.w).toBeLessThan(reaches[1].rect.x);
          expect(questionRows(regions, item.face)).toEqual([`${source}=□/${target}`, `${other}=□/${target}`]);
        }
      }
    }
  });

  it("rejects an injected four-digit key in every mixed rewrite place", () => {
    const template = TEMPLATES.get(MIXED_REWRITE_TEMPLATE)!;
    const face: EquationFace = { kind: "equation", tokens: [...term("10/11", "blank-1", "110"), ...term("1/10", "blank-2", "110")] };
    for (const [index, place] of template.sides.back.places.slice(2).entries()) {
      if (!("rewrite" in place)) throw new Error("expected a rewrite place");
      for (const answer of [
        { parts: [key("blank-1", "1000"), key("blank-2", "11")] },
        { parts: [key("blank-1", "100"), key("blank-2", "1000")] },
      ]) {
        expect(placeRewrite(place, face, answer, index + 3)).toBeNull();
        expect(placeProblem(template, place, face, answer)).toMatch(/needs a rewrite/);
      }
    }
  });

  it("reaches the right quarter with the shortest paired rewrite", () => {
    const template = sourceTemplate(TEMPLATES.get("book-rewrite-pairs-1x8")!);
    const face: EquationFace = { kind: "equation", tokens: [...term("1/2", "blank-1", "6"), ...term("1/3", "blank-2", "6")] };
    const answer = { parts: [key("blank-1", "3"), key("blank-2", "2")] };
    for (const side of ["front", "back"] as const) for (const [index, place] of template.sides[side].places.entries()) {
      const regions = itemRegions(place, { id: "rewrite", number: index + 1, face, answer }, name => name);
      const boxes = regions.filter(region => region.role === "answer");
      const terminal = boxes[1].rect;
      expect(terminal.x + terminal.w).toBeGreaterThan(contentLeft(side) + 3 * CONTENT_WIDTH / 4);
      expect(terminal.y).toBe(boxes[0].rect.y);
    }
  });

  it.each(["fraction-rewrite-pairs-2x4", "book-rewrite-pairs-1x8"])(
    "keeps the two-digit placement and print limit for %s", (id) => {
      const template = TEMPLATES.get(id)!;
      const face: EquationFace = { kind: "equation", tokens: [...term("10/11", "blank-1", "110"), ...term("1/10", "blank-2", "110")] };
      const answer = { parts: [key("blank-1", "100"), key("blank-2", "11")] };
      const place = template.sides.back.places[0];
      expect(placeProblem(template, place, face, answer)).toMatch(/needs 3 characters in an answer|needs a rewrite/);
      const item: BookItem = { id: "rewrite-1", sheetId: "sheet", side: "back", number: 1, rowId: "rewrite",
        shape: "frac.rewrite", shapeVersion: 1, question: {}, face, answer, steps: [], difficulty: 0 };
      const regions = itemRegions(place, { ...item, answer: { parts: [key("blank-1", "99"), key("blank-2", "11")] } }, (name) => name);
      const label = regions.find(({ role }) => role === "label")!;
      const question = regions.find(({ role }) => role === "question")!;
      expect(rewritePrintProblems("pair", item, label, question, regions)).toEqual([
        'needs a whole-number numerator of at most 2 digits for "blank-1"',
      ]);
    },
  );

});
