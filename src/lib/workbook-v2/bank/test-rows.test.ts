import { describe, expect, it } from "vitest";
import { SHAPES, shapeLibrary, type Shape } from "../shapes";
import { FieldReader } from "./fields";
import { checkedRow, readTestRows, ROW_QUESTIONS, type ShapeTestRow, type TestRow } from "./test-rows";

const sevens = { tables: [7], second: { min: 0, max: 10 }, result: { min: 0, max: 100 }, order: "mixed" };
const shaped = (shape: string, limits: unknown, form: TestRow["form"], more: Partial<TestRow> = {}): TestRow => ({ id: "row", shape, limits, form, ...more }) as TestRow;
const entered = (entries: { by: string; answer: string[] }[], form: TestRow["form"] = "number", more: Partial<TestRow> = {}): TestRow =>
  ({ id: "typed", prompt: "3/4 - 1/4 =", entries, form, ...more }) as TestRow;
const problemOf = (row: TestRow, shapes = SHAPES) => { const result = checkedRow(row, shapes); return result.ok ? null : result.problem; };

describe("the checked questions of a shape row", () => {
  it("gives each question of the limits once, known by what the child sees, with its answer in one box", () => {
    const result = checkedRow(shaped("fact.mul", sevens, "number"), SHAPES);
    if (!result.ok) throw new Error(result.problem);
    expect(result.questions).toHaveLength(11);
    expect(new Set(result.questions.map((q) => q.key)).size).toBe(11);
    const seven = result.questions.find((q) => q.boxes[0] === "49");
    expect(seven).toMatchObject({ form: "number", lowestTerms: false });
    expect(seven?.key).toMatch(/^7×7=/);
    expect(seven?.key).not.toMatch(/\s/);
  });

  const greatestInteger = {
    id: "greatest-integer",
    shape: "inequality.linear",
    form: "number",
    response: "greatest-integer",
    limits: { mode: "shift", start: { min: 0, max: 0 } },
  } satisfies ShapeTestRow;

  it("refuses placement wording for the wrong shape at either entry point", () => {
    const row = shaped("fact.mul", sevens, "number", { promptStyle: "find-vertex" });
    const reader = new FieldReader();
    expect(readTestRows(reader, "Test topic", [row], SHAPES)).toBeNull();
    expect(reader.problems.join(" ")).toContain("promptStyle must name supported wording");
    expect(problemOf(row)).toContain("promptStyle must name supported wording");
  });

  it("rejects supported wording when the printed row cannot use it", () => {
    const row = shaped("quadratic.factor", { mode: "nonmonic", size: { min: 1, max: 1 } }, "number", {
      promptStyle: "larger-root-decimal",
    });
    expect(problemOf(row)).toContain('cannot use the wording "larger-root-decimal"');
  });

  it("keeps a supported numeric response through reading and checking the row", () => {
    const reader = new FieldReader();
    const rows = readTestRows(reader, "Test topic", [greatestInteger], SHAPES);
    expect(reader.problems).toEqual([]);
    expect(rows).toEqual([greatestInteger]);
    const row = rows?.[0];
    if (!row) throw new Error("Expected a parsed numeric row");
    expect(checkedRow(row, SHAPES)).toMatchObject({ ok: true, questions: [{
      prompt: "What is the greatest integer that satisfies x-5<-5?",
      boxes: ["-1"],
    }] });
  });

  it("refuses the numeric response in a fraction row at both entry points", () => {
    const reader = new FieldReader();
    const row = { ...greatestInteger, form: "fraction" } satisfies ShapeTestRow;
    expect(readTestRows(reader, "Test topic", [row], SHAPES)).toBeNull();
    expect(reader.problems).toEqual([
      'Test topic, test row "greatest-integer": response must name a supported numeric question for this shape and use the number form.',
    ]);
    expect(problemOf(row)).toBe("response must name a supported numeric question for this shape and use the number form");
  });

  it("refuses to ask for a greatest integer when the checked key is a lower bound", () => {
    const row = { ...greatestInteger, limits: { mode: "negative", start: { min: 2, max: 2 } } };
    expect(problemOf(row)).toContain('cannot ask for the response "greatest-integer"');
  });

  it("checks placement-only shapes through the row reader without adding them to the workbook library", () => {
    const row = shaped("placement.algebra", { mode: "discriminant", size: { min: 2, max: 4 } }, "number");
    const reader = new FieldReader();
    const rows = readTestRows(reader, "Test topic", [row], SHAPES);
    expect(reader.problems).toEqual([]);
    expect(rows).toEqual([row]);
    const parsed = rows?.[0];
    if (!parsed) throw new Error("Expected a parsed placement algebra row");
    expect(checkedRow(parsed, SHAPES)).toMatchObject({ ok: true, questions: [
      { prompt: "For x^2-4x+2=0, discriminant=□", boxes: ["8"] },
      { prompt: "For x^2-6x+12=0, discriminant=□", boxes: ["-12"] },
      { prompt: "For x^2-8x+16=0, discriminant=□", boxes: ["0"] },
    ] });
    expect(SHAPES.has("placement.algebra")).toBe(false);
  });

  it("refuses unrecognized placement algebra limits at both entry points", () => {
    const row = shaped("placement.algebra", { mode: "unrecognized", size: { min: 2, max: 4 } }, "number");
    const reader = new FieldReader();
    expect(readTestRows(reader, "Test topic", [row], SHAPES)).toBeNull();
    expect(reader.problems[0]).toContain("mode must be");
    expect(problemOf(row)).toContain("mode must be");
  });

  it("gives at most 30 questions of wide limits, the same ones for the same limits", () => {
    const wide = { digits: { min: 2, max: 2 }, a: { min: 11, max: 99 }, b: { min: 2, max: 9 }, carries: { min: 0, max: 1 }, carryIntoTens: { min: 0, max: 1 }, carryIntoHundreds: { min: 0, max: 1 }, carryIntoThousands: { min: 0, max: 0 }, product: { min: 10, max: 999 }, zeroInProduct: "allowed", wholeTens: "allowed" };
    const once = checkedRow(shaped("mul.column", wide, "number"), SHAPES);
    const again = checkedRow({ ...shaped("mul.column", wide, "number"), id: "other" }, SHAPES);
    if (!once.ok || !again.ok) throw new Error("refused");
    expect(once.questions).toHaveLength(ROW_QUESTIONS);
    expect(again.questions.map((q) => q.key)).toEqual(once.questions.map((q) => q.key));
  });

  it("gives a quotient and a remainder in two boxes, and a fraction in two boxes", () => {
    const division = checkedRow(shaped("div.remainder", { dividend: { min: 10, max: 49 }, divisors: [4], quotient: { min: 2, max: 9 }, remainder: "some", form: "line" }, "quotient_remainder"), SHAPES);
    if (!division.ok) throw new Error(division.problem);
    expect(division.questions.find((q) => q.boxes[0] === "9" && q.boxes[1] === "1")?.key).toMatch(/^37÷4=/);
    const improper = checkedRow(shaped("frac.to-improper", { bottom: { min: 4, max: 4 }, whole: { min: 2, max: 2 } }, "fraction", { lowestTerms: true }), SHAPES);
    if (!improper.ok) throw new Error(improper.problem);
    expect(improper.questions.map((q) => q.boxes)).toEqual([["9", "4"], ["11", "4"]]);
  });

  it("rereads reducible improper fractions and checks their mixed answers in three boxes", () => {
    const limits = { bottom: { min: 10, max: 10 }, whole: { min: 1, max: 1 }, wholeAnswer: "never", reduces: "only", unitFractionResult: "never" };
    const row = shaped("frac.to-mixed", limits, "mixed_number", { lowestTerms: true });
    const result = checkedRow(row, SHAPES);
    if (!result.ok) throw new Error(result.problem);
    expect(result.questions.map(({ boxes, lowestTerms }) => ({ boxes, lowestTerms }))).toEqual(
      ["2", "3", "4"].map((top) => ({ boxes: ["1", top, "5"], lowestTerms: true })),
    );
    expect(problemOf(shaped("frac.to-mixed", { ...limits, unitFractionResult: "sometimes" }, "mixed_number"))).toMatch(/^unitFractionResult must be /);
    expect(problemOf(shaped("frac.to-mixed", { ...limits, wholeAnswer: "only", reduces: "allowed" }, "mixed_number"))).toMatch(/not a mixed number in three boxes$/);
  });

  it("refuses an answer that is not in the form of the row", () => {
    expect(problemOf(shaped("div.remainder", { dividend: { min: 10, max: 49 }, divisors: [4], quotient: { min: 2, max: 9 }, remainder: "some", form: "line" }, "number")))
      .toMatch(/has the answer "\d R\d", which is not one number in one box$/);
    expect(problemOf(shaped("fact.mul", sevens, "fraction"))).toMatch(/which is not a fraction in two boxes$/);
  });

  it("refuses a question whose answer a second computation does not give back", () => {
    const fact = SHAPES.get("fact.mul") as Shape;
    const wrong = shapeLibrary([{ ...fact, solveAgain: (rows) => { const read = fact.solveAgain(rows); return read && { ...read, answer: { parts: [{ ...read.answer.parts[0], value: "1" }] } }; } }]);
    expect(problemOf(shaped("fact.mul", sevens, "number"), wrong)).toMatch(/has the answer "\d+" by one computation and "1" by another, so its answer is not checked$/);
  });
});

describe("the checked question of a row that two people entered", () => {
  it("gives one question with the answer both people entered", () => {
    const result = checkedRow(entered([{ by: "Ana", answer: ["1", "2"] }, { by: "Ben", answer: ["1", "2"] }], "fraction", { lowestTerms: true }), SHAPES);
    expect(result).toEqual({ ok: true, questions: [{ id: "typed-1", prompt: "3/4 - 1/4 =", key: "3/4-1/4=", form: "fraction", boxes: ["1", "2"], lowestTerms: true }] });
  });

  it.each<[string, TestRow, string]>([
    ["one entry", entered([{ by: "Ana", answer: ["7"] }]), "its answer was entered by 1 person, and an answer with no shape is entered by two people with the same result"],
    ["two entries by one person", entered([{ by: "Ana", answer: ["7"] }, { by: " ana", answer: ["7"] }]), "its answer was entered twice by one person, and an answer with no shape is entered by two different people"],
    ["two answers that differ", entered([{ by: "Ana", answer: ["2", "4"] }, { by: "Ben", answer: ["1", "2"] }], "fraction"), 'Ana entered "2, 4" and Ben entered "1, 2", so its answer is not checked'],
    ["a fraction that is not in lowest terms", entered([{ by: "Ana", answer: ["2", "4"] }, { by: "Ben", answer: ["2", "4"] }], "fraction", { lowestTerms: true }), 'its answer is "2, 4", which is not in lowest terms'],
    ["an answer that is not a number", entered([{ by: "Ana", answer: ["x"] }, { by: "Ben", answer: ["x"] }]), 'its answer is "x", which is not one number in one box'],
    ["an answer longer than the pad takes", entered([{ by: "Ana", answer: ["1234567890"] }, { by: "Ben", answer: ["1234567890"] }]), 'its answer is "1234567890", which has more than 9 digits in a box, more than the test pad takes'],
    ["a quotient with no remainder box", entered([{ by: "Ana", answer: ["9"] }, { by: "Ben", answer: ["9"] }], "quotient_remainder"), 'its answer is "9", which is not a quotient and a remainder in two boxes'],
  ])("refuses %s", (_name, row, problem) => expect(problemOf(row)).toBe(problem));
});
