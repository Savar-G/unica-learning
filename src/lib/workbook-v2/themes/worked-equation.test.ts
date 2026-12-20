import { describe, expect, it } from "vitest";
import { FieldReader } from "../bank/fields";
import { readQuestion } from "./questions";
import { workedLines, workedProblem } from "./worked-equation";

const phrasing = (id: string) => ({
  id, tokens: ["Share", "[count]", "beads", "among", "[groups]", "trays.", "How", "many", "go", "in", "one", "tray?"].map(word => ({ word })),
});

const groups = (worked: unknown, count = { min: 4, max: 36, multipleOf: 2 }) => ({
  id: "equal-groups-2", scenarioKind: "share", slots: { count, groups: { min: 2, max: 2 } }, unit: "[unit]",
  solver: { op: "÷", left: { slot: "count" }, right: { slot: "groups" } }, difficulty: 8,
  phrasings: [phrasing("share"), phrasing("retell")], worked,
});

describe("worked story equations", () => {
  it("names x and writes an equation that is true for every allowed value", () => {
    const r = new FieldReader();
    const question = readQuestion(r, groups({ unknown: "Let x be the number of beads in one tray.", lines: ["[groups]x = [count]", "x = [answer]"] }), 0);
    expect(r.problems).toEqual([]);
    expect(workedLines(question!, { count: 12, groups: 2 })).toEqual(["Let x be the number of beads in one tray.", "2x = 12", "x = 6"]);
  });

  it("refuses an equation that a value of the range makes false", () => {
    const r = new FieldReader();
    expect(readQuestion(r, groups({ unknown: "Let x be the number of beads in one tray.", lines: ["2x = 12", "x = [answer]"] }), 0)).toBeNull();
    expect(r.problems).toEqual([expect.stringContaining('"2x = 12" is false when x = 2')]);
  });

  it("refuses a missing unknown, an unknown slot and a worked line without x", () => {
    const r = new FieldReader();
    expect(readQuestion(r, groups({ unknown: "The beads in one tray.", lines: ["[groups]x = [total]", "x = [answer]"] }), 0)).toBeNull();
    expect(r.problems).toEqual([
      expect.stringContaining('unknown must start with "Let x be"'),
      expect.stringContaining("line 1 uses [total], which is not a slot or [answer]"),
    ]);
    expect(workedProblem(["12 ÷ 2 = 6", "x = 6"], "6")).toContain("must be an equation in x");
    expect(workedProblem(["x + x = 12", "2x = 12"], "6")).toContain("last equation must give x");
    expect(workedProblem(["3x + 6 = 5x - 2", "6 + 2 = 5x - 3x, so 2x = 8", "x = 4"], "4")).toBeNull();
    expect(workedProblem(["3x + 6 = 5x + 2", "x = 4"], "4")).toContain("is false when x = 4");
  });

  it("leaves stories without a worked block unchanged", () => {
    const r = new FieldReader();
    const plain = groups(undefined);
    delete (plain as { worked?: unknown }).worked;
    const question = readQuestion(r, plain, 0);
    expect(r.problems).toEqual([]);
    expect(question).not.toHaveProperty("worked");
    expect(workedLines(question!, { count: 12, groups: 2 })).toBeNull();
  });
});
