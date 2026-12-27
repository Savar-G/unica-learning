import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
import type { SheetEditView } from "@/lib/workbook-v2-review/sheet-edit";
import { editOf, startState } from "./admin-sheet-edit";


const VIEW: SheetEditView = {
  sheetId: "invented-sheet", revision: 3, version: "v-7", problem: null,
  sides: (["front", "back"] as const).map((side) => ({
    side, instruction: "Add.", template: "columns-2x4", method: null, hasExample: false, example: null,
    rows: [{ id: "r1", shape: "add.column", items: 4, limits: { a: { min: 1, max: 9 }, zeroInSum: " never " }, fields: [{ name: "a", kind: "range" as const, min: 1, max: 9 }, { name: "zeroInSum", kind: "word" as const, value: " never " }] }],
  })),
  questions: [{
    id: "q1", revision: 2, usedBy: ["invented-sheet", "other-sheet"], slots: [{ name: "n", min: 2, max: 9, multipleOf: 1 }], unit: "[unit]", difficulty: 1,
    solver: '{"op":"×","left":{"slot":"n"},"right":{"number":2}}', phrasings: [{ id: "p1", text: "Two [n]?" }], phrasingsJson: "[]", results: [],
  }],
};

describe("editOf", () => {
  it("sends unedited rows as stored and no question when nothing was edited", () => {
    const { sides, questions } = startState(VIEW);
    const built = editOf(VIEW, sides, questions);
    if (!built.ok) throw new Error(built.problem);
    expect(built.edit.sides.front.rows[0].limits).toEqual({ a: { min: 1, max: 9 }, zeroInSum: " never " });
    expect(built.edit.questions).toEqual([]);
    expect(built.edit).toMatchObject({ version: "v-7", revision: 3 });
  });

  it("builds against the view the draft started from, so a newer level version is refused, not overwritten", () => {
    const { sides, questions } = startState(VIEW);
    sides[0].instruction = "Add the numbers.";
    const built = editOf(VIEW, sides, questions);
    if (!built.ok) throw new Error(built.problem);
    expect(built.edit).toMatchObject({ version: "v-7", revision: 3 });
    expect(built.edit.questions).toEqual([]);
    const newer: SheetEditView = { ...VIEW, version: "v-8", questions: [{ ...VIEW.questions[0], revision: 3, difficulty: 2 }] };
    const stale = editOf(newer, sides, questions);
    if (!stale.ok) throw new Error(stale.problem);
    expect(stale.edit.questions).toHaveLength(1);
  });

  it("reads an edited row from its fields, and sends an edited question", () => {
    const { sides, questions } = startState(VIEW);
    sides[0].rows[0].fields = sides[0].rows[0].fields.map((f) => (f.name === "a" ? { ...f, max: "8" } : f));
    questions[0] = { ...questions[0], difficulty: "2" };
    const built = editOf(VIEW, sides, questions);
    if (!built.ok) throw new Error(built.problem);
    expect(built.edit.sides.front.rows[0].limits).toEqual({ a: { min: 1, max: 8 }, zeroInSum: "never" });
    expect(built.edit.sides.back.rows[0].limits).toEqual({ a: { min: 1, max: 9 }, zeroInSum: " never " });
    expect(built.edit.questions).toEqual([{ id: "q1", slots: { n: { min: 2, max: 9 } }, unit: "[unit]", difficulty: 2, solver: { op: "×", left: { slot: "n" }, right: { number: 2 } }, phrasings: [{ id: "p1", tokens: [{ word: "Two" }, { word: "[n]?" }] }] }]);
  });

  it("names the field whose JSON does not read", () => {
    const { sides, questions } = startState(VIEW);
    questions[0] = { ...questions[0], solver: "{" };
    expect(editOf(VIEW, sides, questions)).toEqual({ ok: false, problem: 'Question "q1": the solver is not valid JSON.' });
  });
});
