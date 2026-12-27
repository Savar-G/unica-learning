import { describe, expect, it } from "vitest";
import { planBook } from "../build/build-book";
import { checkPage } from "../checks/page-rules";
import { TEMPLATES } from "../layout/templates";
import { exampleInk } from "../layout/example";
import { roleTextWidth } from "../layout/text-width";
import { PRINTED_ROLES } from "../type-roles";
import { validateSnapshot } from "./snapshot";
import { readAuthoredExample } from "./authored-example";
import { FieldReader } from "./fields";

describe("authored Solution examples", () => {
  it.each(["7 × 3 = 21", "1/2 + 1/4 = 2/4 + 1/4 = 3/4", "LCM(8, 12) = 24", "LCM(8, 9, 12) = 72", "1.3 + 0.45 = 1.75", "(1/2 + 1/6) × 3/4 = 1/2"])("keeps a checked equation %s", equation => {
    const value = { equation, explanation: "Work through each step." };
    expect(readAuthoredExample(new FieldReader(), "front", value)).toEqual(value);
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
const fractionSum = { id: "sum", shape: "frac.add", items: 1, limits: {
  left: "fraction", right: "fraction", bottom: { min: 2, max: 12 }, common: { min: 2, max: 24 },
  whole: { min: 1, max: 1 }, relation: "any", regroup: "any", reduction: "any", pairs: "any",
} };
const sampleExample = { equation: "7 × 3 = 21", explanation: "Multiply the two numbers." };

function exampleInput(template: string, row: typeof multiply | typeof commonMultiple | typeof fractionSum, authoredExample?: typeof sampleExample) {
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
  it("uses the compact fraction panel's drawn width and keeps the padded text measurement", () => {
    const template = "example-book-fractions-1x8";
    const width = (text: string) => roleTextWidth(text, PRINTED_ROLES.exampleStep);
    const letterWidth = width("W");
    const caption = "W".repeat(Math.floor(421 / letterWidth));
    const equation = "1/2 + 1/4 = 3/4";
    const compact = (explanation: string) => {
      const { snapshot } = exampleInput(template, fractionSum, { equation, explanation });
      const [sheet] = snapshot.sheets;
      return { ...snapshot, sheets: [{ ...sheet, front: { ...sheet.front, rowOrder: "authored" }, back: { ...sheet.back, rowOrder: "authored" } }] };
    };
    const panel = TEMPLATES.get(template)!.sides.front.example!;
    const ink = exampleInk(panel, null, "Solution", { equation, explanation: caption });
    expect(ink.find(mark => mark.kind === "text" && mark.text === caption)?.rect.w).toBe(421);
    expect(width(caption)).toBeGreaterThan(408.5);
    expect(validateSnapshot(compact(caption)).ok).toBe(true);
    expect(validateSnapshot(compact(caption + "W"))).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("explanation does not fit")]),
    });
    expect(validateSnapshot(exampleInput("example-facts-2x6", multiply, { ...sampleExample, explanation: caption }).snapshot)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("explanation does not fit")]),
    });
  });

  it.each(["7 × 3 = 21", "1/2 + 1/4 = 2/4 + 1/4 = 3/4"])("fits %s and its explanation in a standard facts panel", (equation) => {
    const template = "example-facts-2x6";
    expect(TEMPLATES.get(template)?.sides.front.example?.h).toBe(130);
    const plan = planBook(exampleInput(template, multiply, { ...sampleExample, equation }), undefined, undefined, { legacyContent: true });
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
    const plan = planBook(exampleInput(template, row, { ...sampleExample, equation }), undefined, undefined, { legacyContent: true });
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
