import { describe, expect, it } from "vitest";
import { markAnswerV2 } from "./marking";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { checkedRow, readTestRows, type ShapeTestRow } from "@/lib/workbook-v2/bank/test-rows";

const at = (n: number) => ({ min: n, max: n });
const rowFor = (shape: string, response: NonNullable<ShapeTestRow["response"]>, limits: unknown): ShapeTestRow =>
  ({ id: "projected", shape, form: "number", response, limits });

describe("placement questions with a numeric response", () => {
  it.each([
    [rowFor("inequality.linear", "greatest-integer", { mode: "shift", start: at(0) }),
      "What is the greatest integer that satisfies x-5<-5?", "-1", "0"],
    [rowFor("inequality.linear", "greatest-integer", { mode: "both", start: at(-2) }),
      "What is the greatest integer that satisfies 5x≤2x+(-6)?", "-2", "-3"],
    [rowFor("inequality.linear", "least-integer", { mode: "negative", start: at(-2) }),
      "What is the least integer that satisfies -3x<6?", "-1", "-2"],
    [rowFor("inequality.linear", "least-integer", { mode: "positive", start: at(-2) }),
      "What is the least integer that satisfies 4x≥-8?", "-2", "-1"],
    [rowFor("inequality.intersection", "count-integers", { mode: "bracket", start: at(1) }),
      "How many integers satisfy 2(x-1)≥0 and x/3<4?", "11", "12"],
    [rowFor("inequality.intersection", "count-integers", { mode: "chain", start: at(-2) }),
      "How many integers satisfy -3<2x+1≤3?", "3", "4"],
    [rowFor("quadratic.formula-monic-surds", "rounded-larger-root", { linear: at(2), constant: at(2) }),
      "x^2-2x-2=0\nWhat is the larger solution? Round to the nearest hundredth.", "2.73", "2.74"],
    [rowFor("quadratic.formula-monic-surds", "rounded-larger-root", { linear: at(2), constant: at(4) }),
      "x^2-2x-4=0\nWhat is the larger solution? Round to the nearest hundredth.", "3.24", "3.23"],
    [rowFor("quadratic.factor", "larger-root", { mode: "nonmonic", size: at(1) }),
      "2x^2-1x-3=0\nWhat is the larger solution?", "1.5", "-1"],
  ] as const)("marks the exact numeric response from %j", (row, prompt, expected, wrong) => {
    const reader = new FieldReader();
    const rows = readTestRows(reader, "Test topic", [row], SHAPES);
    expect(reader.problems).toEqual([]);
    const read = rows?.[0];
    if (!read) throw new Error("Expected a checked row");
    const result = checkedRow(read, SHAPES);
    if (!result.ok) throw new Error(result.problem);
    expect(result.questions).toHaveLength(1);
    const [question] = result.questions;
    expect(question).toMatchObject({ form: "number", prompt, boxes: [expected] });
    const key = { ...question, levelId: "level-9", topicId: "test-topic" };
    expect(markAnswerV2([expected], key)).toMatchObject({ ok: true, right: true });
    expect(markAnswerV2([wrong], key)).toMatchObject({ ok: true, right: false });
  });

  it.each([
    rowFor("root.square", "integer-radical", { root: at(3) }),
    { ...rowFor("root.combine", "integer-radical", { mode: "like-product", scale: at(2) }), form: "fraction" },
  ] satisfies ShapeTestRow[])("refuses an incompatible shape or answer form in %j", (row) => {
    const reader = new FieldReader();
    expect(readTestRows(reader, "Test topic", [row], SHAPES)).toBeNull();
    expect(reader.problems.join("\n")).toContain("supported numeric question for this shape and use the number form");
    expect(checkedRow(row, SHAPES)).toMatchObject({ ok: false });
  });

  it.each([
    rowFor("root.combine", "integer-radical", { mode: "prime-product", scale: at(2) }),
    rowFor("quadratic.factor", "larger-root", { mode: "square", size: at(2) }),
    rowFor("inequality.linear", "greatest-integer", { mode: "negative", start: at(2) }),
    rowFor("inequality.intersection", "count-integers", { mode: "overlap", start: at(2) }),
  ])("refuses a checked workbook key that cannot answer %j", (row) => {
    expect(checkedRow(row, SHAPES)).toMatchObject({
      ok: false,
      problem: expect.stringContaining(`cannot ask for the response "${row.response}"`),
    });
  });

  it("requires the independent shape check before taking the numeric response", () => {
    const shape = SHAPES.get("root.combine");
    if (!shape) throw new Error("Missing root.combine");
    const shapes = new Map(SHAPES).set(shape.id, { ...shape, solveAgain: () => null });
    const row = rowFor(shape.id, "integer-radical", { mode: "like-product", scale: at(2) });
    expect(checkedRow(row, shapes)).toMatchObject({ ok: false, problem: expect.stringContaining("by another, so its answer is not checked") });
  });
});
