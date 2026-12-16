import { describe, expect, it } from "vitest";
import { checkedRow } from "../bank/test-rows";
import { graphPrompt, lineY, parabolaY } from "../graph-spec";
import { GRAPH_READING_ITEMS, graphReadingSpec, type GraphReadingQuestion } from "./graph-reading";
import { SHAPES } from "./index";

const listOf = (shape: string, limits: Record<string, { min: number; max: number }>) => {
  const [[, first], [, second]] = Object.entries(limits);
  const out: GraphReadingQuestion[] = [];
  for (let a = first.min; a <= first.max; a++) for (let b = second.min; b <= second.max; b++) out.push({ a, b });
  expect(SHAPES.get(shape)!.count!(limits)).toBe(out.length);
  return out;
};

describe("Level 9 graph-reading items (bank v2)", () => {
  it("has one registered shape for each graph topic, 9-11 to 9-17, answered in an existing form", () => {
    expect(GRAPH_READING_ITEMS.map(i => i.topic)).toEqual(["9-11", "9-12", "9-13", "9-14", "9-15", "9-16", "9-17"]);
    for (const item of GRAPH_READING_ITEMS) {
      expect(SHAPES.has(item.shape)).toBe(true);
      expect(["number", "solution_pair"]).toContain(item.form);
    }
  });

  for (const item of GRAPH_READING_ITEMS) {
    describe(`${item.topic} ${item.shape}`, () => {
      const shape = SHAPES.get(item.shape)!;
      const checked = checkedRow({ id: "graph", form: item.form, shape: item.shape, limits: item.limits }, SHAPES);

      it("checks as a test row: every prompt prints, its answer is worked twice, and it fits the form", () => {
        expect(checked.ok ? null : checked.problem).toBeNull();
        if (!checked.ok) return;
        expect(checked.questions.length).toBeGreaterThanOrEqual(14);
        expect(new Set(checked.questions.map(q => q.prompt)).size).toBe(checked.questions.length);
      });

      it("asks a full-sentence question with its answer field apart, and its prompt gives the screen the same graph", () => {
        for (const question of listOf(item.shape, item.limits)) {
          const tokens = (shape.face(question) as { tokens: { pieces: string[] }[] }).tokens;
          const prompt = `${tokens.map(t => t.pieces.join("")).join(" ")}□`;
          const read = graphPrompt(prompt)!;
          expect(read.spec).toEqual(graphReadingSpec(item.shape, question));
          expect(read.question).toMatch(/^[A-Z][^□=]*\?$/);
          expect(prompt).not.toMatch(/=\s*□/);
        }
      });

      it("keys every question on grid intersections the graph draws, with whole numbers", () => {
        for (const question of listOf(item.shape, item.limits)) {
          const spec = graphReadingSpec(item.shape, question)!;
          const value = shape.answer(question).parts[0].value;
          const numbers = value.match(/-?\d+(\.\d+)?/g)!.map(Number);
          expect(numbers.every(Number.isInteger)).toBe(true);
          expect(numbers.every(n => Math.abs(n) <= 5)).toBe(true);
          if (item.form === "solution_pair") {
            const [x, y] = numbers;
            const on = [...spec.lines.map(l => lineY(l, x)), ...(spec.parabola ? [parabolaY(spec.parabola, x)] : [])];
            // The key point lies on every line and curve drawn: two lines meet there, a line meets the curve, or it is the vertex.
            expect(on.length).toBeGreaterThan(0);
            for (const y2 of on) expect(y2).toBe(y);
            if (spec.parabola && !spec.lines.length) expect([spec.parabola.h, spec.parabola.k]).toEqual([x, y]);
          }
        }
      });
    });
  }
});
