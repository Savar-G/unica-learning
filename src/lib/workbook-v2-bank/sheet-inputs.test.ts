import { beforeEach, describe, expect, it } from "vitest";
import { addToday, editQuestions, reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, type ReviewWorld } from "@/lib/workbook-v2-review/review.fixtures";
import { editSheet } from "./freeze.fixtures";
import { sheetInputsOf, sheetSnapshot } from "./sheet-inputs";

// The inputs hash of a sheet's pages: it follows what the pages show, word problems included, and not the sheet's place.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const hashes = async () => {
  const inputsOf = sheetInputsOf(await world.bank.readLevel(SYNTH_LEVEL));
  return Object.fromEntries(Object.values(SYNTH_SHEETS).map((id) => [id, inputsOf(id)]));
};

describe("sheetInputsOf", () => {
  it("changes for the sheet of word problems, and only for it, when a question changes", async () => {
    const before = await hashes();
    expect(Object.values(before).every((h) => /^[0-9a-f]{64}$/.test(h ?? ""))).toBe(true);
    await editQuestions(world.bank, addToday);
    const after = await hashes();
    expect(after[SYNTH_SHEETS.stories]).not.toBe(before[SYNTH_SHEETS.stories]);
    expect(after[SYNTH_SHEETS.columns]).toBe(before[SYNTH_SHEETS.columns]);
    expect(after[SYNTH_SHEETS.bars]).toBe(before[SYNTH_SHEETS.bars]);
  });

  it("changes when the sheet changes, and not when an earlier sheet goes and its pages move", async () => {
    const before = await hashes();
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.bars, (c) => { (c.front as { instruction: string }).instruction = "Find the total."; });
    expect((await hashes())[SYNTH_SHEETS.bars]).not.toBe(before[SYNTH_SHEETS.bars]);

    const rows = await world.bank.readLevel(SYNTH_LEVEL);
    const moved = { ...before, ...(await hashes()) };
    const columns = rows.sheets.find((s) => s.sheet_id === SYNTH_SHEETS.columns)!;
    expect(await world.bank.writeLevel({ expected: rows.version, level: rows.level!, topics: [], questions: [], scenarios: [], regionPacks: [], sheets: [{ ...columns, status: "retired" }] })).toMatchObject({ ok: true });
    const after = await world.bank.readLevel(SYNTH_LEVEL);
    expect((sheetSnapshot(after, SYNTH_SHEETS.stories)!.sheets as { firstPage: number }[])[0].firstPage).toBe(3);
    expect(sheetInputsOf(after)(SYNTH_SHEETS.stories)).toBe(moved[SYNTH_SHEETS.stories]);
    expect(sheetInputsOf(after)(SYNTH_SHEETS.columns)).toBeNull();
  });
});
