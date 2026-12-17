import { describe, expect, it } from "vitest";
import { validateSnapshot, type SnapshotRow } from "../bank/snapshot";
import { printedExerciseKeys } from "../checks/content-rules";
import { requiredSolutions } from "../checks/solution-coverage";
import { solutionOverlapProblem } from "../checks/solution-operands";
import type { PlannedSheet } from "../layout/build-pages";
import { TEMPLATES } from "../layout/templates";
import { inventedNewRulesLevelFive } from "../testing/invented-level-five";
import { sheetItems } from "./items";
import { presentRequiredSolutions } from "./required-examples";
import { firstCandidates, widerCandidates, WIDER_TRIES } from "./wider-solution-search";

const SHEET = "invented-8-5";
const read = validateSnapshot(inventedNewRulesLevelFive());
if (!read.ok) throw new Error(read.problems.join("\n"));
const stored = read.snapshot.sheets.get(SHEET)!;

/** The sheet with a count of the questions that its front row makes after its practice is chosen. */
function book() {
  const items = sheetItems(stored, "practice-child", 1, null, undefined, new Set());
  const made = { questions: 0 };
  const [row] = stored.front.rows;
  const counted: SnapshotRow = { ...row, shape: { ...row.shape, generate: (limits, seed) => { made.questions++; return row.shape.generate(limits, seed); } } };
  const entry: PlannedSheet = { sheet: { ...stored, front: { ...stored.front, rows: [counted] } }, items, attempt: 1, levelName: "5", qr: { front: "front", back: "back" } };
  const required = requiredSolutions([entry]);
  const front = new Map([...required].filter(([, want]) => want.side === "front"));
  expect(front.size).toBe(1);
  return { row, made, present: (used: Set<string>) => presentRequiredSolutions([entry], [entry], front, used, TEMPLATES) };
}

const keysOf = (row: SnapshotRow, candidates: typeof firstCandidates) =>
  [...candidates(row, SHEET, "front")].flatMap(({ question }) => printedExerciseKeys(row.shape.face(question), row.shape.id, question));

describe("the wider search for a Solution", () => {
  it("is not used when the first search finds a Solution", () => {
    const { made, present } = book();
    const result = present(new Set());
    expect(result.ok).toBe(true);
    expect(made.questions).toBeLessThanOrEqual(100);
  });

  it("finds the same unused Solution every time once the first questions are all in the book", () => {
    const { row, made, present } = book();
    const before = keysOf(row, firstCandidates);
    const results = [present(new Set(before)), present(new Set(before))];
    const [equation, again] = results.map(result => {
      if (!result.ok) throw new Error(result.problems.join("\n"));
      expect(solutionOverlapProblem(result.sheets[0], "front")).toBeUndefined();
      return result.sheets[0].sheet.front.authoredExample!.equation;
    });
    expect(again).toBe(equation);
    expect(made.questions).toBeGreaterThan(200);
    const used = new Set(before);
    const chosen = present(used);
    expect(chosen.ok).toBe(true);
    const added = [...used].filter(key => !before.includes(key));
    expect(added.length).toBeGreaterThan(0);
    expect(keysOf(row, widerCandidates)).toEqual(expect.arrayContaining(added));
  });

  it("still refuses a side when every question up to the limit is in the book", () => {
    const { row, made, present } = book();
    const result = present(new Set([...keysOf(row, firstCandidates), ...keysOf(row, widerCandidates)]));
    expect(result).toMatchObject({ ok: false, problems: [expect.stringContaining("cannot provide an unused worked Solution")] });
    expect(made.questions).toBe(WIDER_TRIES);
  });

  it("does not repeat a row that was already tried in full", () => {
    const [row] = stored.front.rows;
    const { question } = row.shape.generate(row.limits, "one");
    const listed: SnapshotRow = { ...row, shape: { ...row.shape, list: () => [question] } };
    expect([...firstCandidates(listed, SHEET, "front")]).toHaveLength(101);
    expect([...widerCandidates(listed, SHEET, "front")]).toEqual([]);
  });
});
