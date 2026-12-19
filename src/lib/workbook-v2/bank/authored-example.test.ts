import { describe, expect, it, test } from "vitest";
import { planBook } from "../build/build-book";
import { checkPage } from "../checks/page-rules";
import { TEMPLATES } from "../layout/templates";
import { validateSnapshot } from "./snapshot";
import { readAuthoredExample, writtenSubstitution } from "./authored-example";

test("complete solving examples retain exact roots and a visible substitution", () => {
  const example = {
    equation: "4(x + 2) = 14",
    explanation: "Check by putting the value into the original equation.",
    solving: { steps: ["4x + 8 = 14", "4x = 6", "x = 1 1/2"], check: true },
  };
  expect(readAuthoredExample(new FieldReader(), "front", example)).toEqual(example);
  expect(writtenSubstitution(example.equation, "1 1/2")).toBe("Check: 4((1 1/2) + 2) = 14");
  for (const steps of [["4x = 5", "x = 1 1/2"], ["4x = 6"], ["x = 2"]]) {
    expect(readAuthoredExample(new FieldReader(), "front", { ...example, solving: { steps } })).toBeNull();
  }
});
import { FieldReader } from "./fields";

describe("authored Solution examples", () => {
  it.each(["7 × 3 = 21", "1/2 + 1/4 = 2/4 + 1/4 = 3/4", "LCM(8, 12) = 24", "LCM(8, 9, 12) = 72", "1.3 + 0.45 = 1.75", "(1/2 + 1/6) × 3/4 = 1/2"])("keeps a checked equation %s", equation => {
    const value = { equation, explanation: "Work through each step." };
    expect(readAuthoredExample(new FieldReader(), "front", value)).toEqual(value);
  });

  it("checks signed identities and equations with explicitly bound inputs", () => {
    for (const example of [
      { equation: "3(x + 2) = 3x + 6" },
      { equation: "3x + 1 = 10", at: { x: 3 } },
      { equation: "2a + b = 2(3) + 4 = 10", at: { a: 3, b: 4 } },
      { equation: "+(-3) = -3, -(-3) = 3" },
    ]) {
      const value = { ...example, explanation: "Work through each step." };
      expect(readAuthoredExample(new FieldReader(), "front", value)).toEqual(value);
    }
    const reader = new FieldReader();
    expect(readAuthoredExample(reader, "front", { equation: "3x + 1 = 10", at: { x: 2 }, explanation: "Solve." })).toBeNull();
    expect(reader.problems).toHaveLength(1);
  });

  it("requires both directions on a signed number line", () => {
    const choice = { numberLine: true, explanation: "Move right to add. Move left to subtract." };
    const valid = { ...choice, equation: "-4 + 7 = 3, 2 - 6 = -4" };
    expect(readAuthoredExample(new FieldReader(), "front", valid)).toEqual(valid);
    expect(readAuthoredExample(new FieldReader(), "front", { ...valid, equation: "-4 + 7 = 3" })).toBeNull();
    expect(readAuthoredExample(new FieldReader(), "front", { ...valid, equation: "-4 + 7 = 3, 2 - 6 = 4" })).toBeNull();
  });

  it.each(["7 × 3 = 24", "1/2 + 1/4 = 2/4", "LCM(8, 12) = 48", "7 × 3", "5 ÷ 0 = 5", "LCM(8, 9, 12) = 24", "(1/2 + 1/6) × 3/4 = 5/8"])("refuses an incorrect equation %s", equation => {
    const r = new FieldReader();
    expect(readAuthoredExample(r, "front", { equation, explanation: "Work through each step." })).toBeNull();
    expect(r.problems).toEqual(["front, authored example: the written equalities must evaluate to the same value."]);
  });
});

const multiply = { id: "multiply", shape: "fact.mul", items: 2,
  limits: { tables: [5], second: { min: 7, max: 10 }, result: { min: 0, max: 100 }, order: "up" } };
const commonMultiple = { id: "common-multiple", shape: "lcm.pair", items: 1,
  limits: { numbers: { min: 4, max: 10 }, form: "shared-factor" } };
const sampleExample = { equation: "7 × 3 = 21", explanation: "Multiply the two numbers." };

function exampleInput(template: string, row: typeof multiply | typeof commonMultiple, authoredExample?: typeof sampleExample) {
  const side = { template, instruction: "Answer each question.", rows: [row], ...(authoredExample && { authoredExample }) };
  return {
    snapshot: {
      format: 1, id: "solution-test", level: { id: "level-5", name: "5" },
      topics: [{ id: "practice", code: "5-1", title: "Practice", sheets: ["practice-sheet"] }],
      sheets: [{ id: "practice-sheet", firstPage: 1, front: side, back: { ...side, rows: [{ ...row, id: row.id + "-back" }] } }],
    },
    book: {
      bookId: "solution-book", childId: "test-child",
      sheets: [{ sheetId: "practice-sheet", attempt: 1, startsDay: true, qr: { front: "front-qr", back: "back-qr" } }],
    },
  };
}

describe("Solution panel fit", () => {
  it("refuses an all-pair practice pool containing only the worked exercise", () => {
    const input = exampleInput("example-book-facts-2x8", {
      ...multiply, items: 1, limits: { ...multiply.limits, second: { min: 7, max: 7 } },
    }, { ...sampleExample, equation: "5 × 7 = 35" });
    const [sheet] = input.snapshot.sheets;
    const checked = planBook({ ...input, snapshot: { ...input.snapshot, sheets: [{
      ...sheet, front: { ...sheet.front, variedPractice: "all-pairs" },
    }] } });
    expect(checked).toMatchObject({ ok: false, problems: [expect.stringContaining("repeats its worked Solution")] });
  });

  it.each(["7 × 3 = 21", "1/2 + 1/4 = 2/4 + 1/4 = 3/4"])("fits %s and its explanation in a standard facts panel", (equation) => {
    const template = "example-facts-2x6";
    expect(TEMPLATES.get(template)?.sides.front.example?.h).toBe(130);
    const plan = planBook(exampleInput(template, multiply, { ...sampleExample, equation }));
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      expect(checkPage(page, plan.items.filter((item) => item.side === page.side))).toEqual([]);
    }
  });

  it.each([
    ["example-book-lcm-1x8", 67, commonMultiple, "LCM(8, 12) = 24"],
    ["example-book-facts-2x8", 57, multiply, sampleExample.equation],
  ] as const)("%s requires and prints an authored example in its %i pt panel", (template, height, row, equation) => {
    expect(TEMPLATES.get(template)?.sides.front.example?.h).toBe(height);
    expect(validateSnapshot(exampleInput(template, row).snapshot)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("compact Solution panel requires an authored example")]),
    });
    const plan = planBook(exampleInput(template, row, { ...sampleExample, equation }));
    if (!plan.ok) throw new Error(plan.problems.join("\n"));
    for (const page of plan.pages) {
      expect(checkPage(page, plan.items.filter((item) => item.side === page.side))).toEqual([]);
    }
  });

  it("refuses a mathematically correct equation that exceeds the compact panel width", () => {
    const equation = "999 + 999 + 999 + 999 + 999 = 999 + 999 + 999 + 999 + 999";
    const { snapshot } = exampleInput("example-book-facts-2x8", multiply, { ...sampleExample, equation });
    expect(validateSnapshot(snapshot)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("equation is too wide")]),
    });
  });
});
