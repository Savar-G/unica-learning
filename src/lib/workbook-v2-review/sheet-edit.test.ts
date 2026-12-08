import { beforeEach, describe, expect, it, vi } from "vitest";
import * as draftModule from "@/lib/workbook-v2-bank/draft";
import * as importModule from "@/lib/workbook-v2-bank/import-draft";
import { formatImport, importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { reviewItem } from "@/lib/workbook-v2-bank/reviews";
import { sheetInputsOf } from "@/lib/workbook-v2-bank/sheet-inputs";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, syntheticTopic, type ReviewWorld } from "./review.fixtures";
import {
  CHANGED_SINCE, fieldText, limitFields, limitsFromFields, parseSheetEdit, phrasingsFromLines, saveSheetEdit, sheetEditView, typedNumber,
  type SheetEdit, type SheetEditView,
} from "./sheet-edit";
import { sheetReviewView } from "./view";

// UNI-269: the edit form of a sheet. A save goes through the import's own check and write, raises the revision of what
// changed, and leaves every earlier approval on its own revision.

let world: ReviewWorld;
beforeEach(async () => {
  vi.restoreAllMocks();
  world = await reviewWorld();
});

const rows = () => world.bank.readLevel(SYNTH_LEVEL);
const view = async (sheetId: string = SYNTH_SHEETS.columns): Promise<SheetEditView> => {
  const v = sheetEditView(await rows(), sheetId);
  if (!v) throw new Error(`no form for ${sheetId}`);
  return v;
};

/** The edit the form sends when nothing is changed: every typed field read back from its text. */
function untouched(v: SheetEditView): SheetEdit {
  const side = (s: SheetEditView["sides"][number]) => ({
    instruction: s.instruction, method: s.method,
    rows: s.rows.map((r) => {
      const read = limitsFromFields(r.fields.map(fieldText));
      if (!read.ok) throw new Error(read.problem);
      return { id: r.id, items: r.items, limits: read.limits };
    }),
  });
  const [front, back] = v.sides;
  return {
    version: v.version, revision: v.revision, sides: { front: side(front), back: side(back) },
    questions: v.questions.map((q) => ({
      id: q.id, slots: Object.fromEntries(q.slots.map((s) => [s.name, { min: s.min, max: s.max, ...(s.multipleOf === 1 ? {} : { multipleOf: s.multipleOf }) }])),
      unit: q.unit, difficulty: q.difficulty, solver: JSON.parse(q.solver), phrasings: q.phrasings ? phrasingsFromLines(q.phrasings) : JSON.parse(q.phrasingsJson),
    })),
  };
}

const save = async (edit: SheetEdit, sheetId: string = SYNTH_SHEETS.columns) => saveSheetEdit(world.bank, SYNTH_LEVEL, sheetId, edit);

describe("limit fields", () => {
  it("types each limit by the form its shape reads, and reads the same limits back", () => {
    const limits = { a: { min: 11, max: 43 }, tables: [2, 5, 10], ids: ["x", "y"], zeroInProduct: "never", items: 3, odd: { min: 1, max: 2, multipleOf: 1 } };
    const fields = limitFields(limits);
    expect(fields.map((f) => f.kind)).toEqual(["range", "numbers", "words", "word", "number", "json"]);
    expect(limitsFromFields(fields.map(fieldText))).toEqual({ ok: true, limits });
  });

  it("keeps a typed number that is not a number as its text, for the shape to refuse in its own words", () => {
    expect(typedNumber(" 12 ")).toBe(12);
    expect(typedNumber("twelve")).toBe("twelve");
    expect(limitsFromFields([{ name: "x", kind: "json", text: "{" }])).toEqual({ ok: false, problem: "The limit x is not valid JSON." });
  });
});

describe("sheetEditView", () => {
  it("shows the rows and limits of both sides", async () => {
    const v = await view();
    expect(v).toMatchObject({ sheetId: SYNTH_SHEETS.columns, revision: 1, problem: null, questions: [] });
    expect(v.sides.map((s) => [s.side, s.rows.map((r) => r.id)])).toEqual([["front", ["no-carry", "one-carry"]], ["back", ["one-carry-larger", "past-one-hundred"]]]);
    expect(v.sides[0].rows[0].fields.find((f) => f.name === "a")).toEqual({ name: "a", kind: "range", min: 11, max: 43 });
    // columns-2x4 has no worked example box, so the form shows no example and no method.
    expect(v.sides.map((s) => [s.hasExample, s.example, s.method])).toEqual([[false, null, null], [false, null, null]]);
  });

  it("shows each defined question of a word problem sheet with its solver results", async () => {
    const v = await view(SYNTH_SHEETS.stories);
    const muffins = v.questions.find((q) => q.id === "muffin-boxes");
    expect(muffins).toMatchObject({ revision: 1, usedBy: [SYNTH_SHEETS.stories], unit: "[unit]", difficulty: 1 });
    expect(muffins?.results).toEqual([
      { label: "Smallest numbers: groups 2, each 2", lines: ["2 × 2 = 4"], answer: "4" },
      { label: "Largest numbers: groups 9, each 12", lines: ["9 × 12 = 108"], answer: "108" },
    ]);
    expect(muffins?.phrasings?.[0].text.startsWith("The [place] [verb]")).toBe(true);
  });

  it("shows the worked example of a side whose template has one, and saves its method caption", async () => {
    const draft = syntheticTopic() as { sheets: { front: { template: string; method?: string; rows: { items: number }[] } }[] };
    draft.sheets[0].front.template = "example-columns-2x3";
    for (const row of draft.sheets[0].front.rows) row.items = 3;
    const bank = memoryBankStore();
    const imported = await importDraft(draft, bank);
    if (!imported.ok) throw new Error(imported.problems.join("; "));
    const v = sheetEditView(await bank.readLevel(SYNTH_LEVEL), SYNTH_SHEETS.columns)!;
    expect(v.sides[0]).toMatchObject({ hasExample: true, method: null, example: { answer: expect.any(String) } });
    expect(v.sides[0].example?.lines.length).toBeGreaterThan(0);
    const edit = untouched(v);
    edit.sides.front.method = "Multiply the ones, then the tens.";
    expect(await saveSheetEdit(bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, edit)).toMatchObject({ status: "saved", revision: 2 });
    expect(sheetEditView(await bank.readLevel(SYNTH_LEVEL), SYNTH_SHEETS.columns)?.sides[0].method).toBe("Multiply the ones, then the tens.");
  });

  it("has no form for a retired or unknown sheet", async () => {
    expect(sheetEditView(await rows(), "synth-review-missing")).toBeNull();
  });
});

describe("saveSheetEdit", () => {
  it("saves nothing and keeps the revision when nothing changed", async () => {
    const before = await rows();
    expect(await save(untouched(await view()))).toEqual({ status: "saved", revision: 1, questions: [], unchanged: true });
    expect((await rows()).version).toBe(before.version);
  });

  it("raises the sheet's revision and sends it back to draft; the approval stays on the earlier revision", async () => {
    const level = await rows();
    const approved = await reviewItem(world.bank, {
      level_id: SYNTH_LEVEL, item_kind: "sheet", item_key: SYNTH_SHEETS.columns, revision: 1, reviewer: "Savar", decision: "approved", comment: null,
      inputs_hash: sheetInputsOf(level)(SYNTH_SHEETS.columns), request_key: "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
    });
    expect(approved.ok).toBe(true);
    const edit = untouched(await view());
    (edit.sides.front.rows[0].limits as { a: { max: number } }).a.max = 40;
    edit.sides.back.instruction = "Multiply. Carry into the tens.";
    expect(await save(edit)).toEqual({ status: "saved", revision: 2, questions: [], unchanged: false });
    const after = await rows();
    const sheet = after.sheets.find((s) => s.sheet_id === SYNTH_SHEETS.columns);
    expect(sheet).toMatchObject({ revision: 2, status: "draft" });
    expect(after.sheets.filter((s) => s.sheet_id !== SYNTH_SHEETS.columns).map((s) => s.revision)).toEqual([1, 1]);
    const review = sheetReviewView(after, SYNTH_SHEETS.columns, await world.bank.readReviews(SYNTH_LEVEL), []);
    expect(review?.state).toBe("not-reviewed");
    expect(review?.history).toEqual([expect.objectContaining({ revision: 1, decision: "approved", current: false })]);
  });

  it("is the import: the saved level reads back as the draft that the import of the same values writes", async () => {
    const edit = untouched(await view());
    (edit.sides.front.rows[1].limits as { b: { max: number } }).b.max = 3;
    expect((await save(edit)).status).toBe("saved");
    const viaForm = await world.bank.exportLevelDraft(SYNTH_LEVEL);
    const other = await reviewWorld();
    const draft = syntheticTopic() as { sheets: { id: string; front: { rows: { limits: { b: { max: number } } }[] } }[] };
    draft.sheets[0].front.rows[1].limits.b.max = 3;
    const imported = await importDraft(draft, other.bank);
    expect(formatImport(imported)).toBe(`Imported level ${SYNTH_LEVEL}: 0 added, 1 changed, 19 unchanged, 0 retired.`);
    expect(await other.bank.exportLevelDraft(SYNTH_LEVEL)).toEqual(viaForm);
  });

  it("checks with the import's own check", async () => {
    const check = vi.spyOn(draftModule, "checkDraft");
    const edit = untouched(await view());
    edit.sides.front.instruction = "Multiply.";
    await save(edit);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("refuses an invalid limit in plain words and writes nothing", async () => {
    const before = await rows();
    const edit = untouched(await view());
    (edit.sides.front.rows[0].limits as { a: { min: unknown } }).a.min = typedNumber("eleven");
    const result = await save(edit);
    expect(result.status).toBe("refused");
    if (result.status !== "refused") return;
    expect(result.problems.join(" ")).toContain("a.min must be a whole number");
    expect((await rows()).version).toBe(before.version);
  });

  it("refuses a min above its max, a method on a template with no worked example, and rows that no longer fit", async () => {
    const edit = untouched(await view());
    (edit.sides.front.rows[0].limits as { a: { min: number } }).a.min = 99;
    edit.sides.back.method = "Multiply the ones, then the tens.";
    edit.sides.front.rows[1].items = 40;
    const result = await save(edit);
    if (result.status !== "refused") throw new Error("saved");
    const text = result.problems.join("\n");
    expect(text).toContain("a.min is more than a.max");
    expect(text).toContain("has none");
    expect(text).toMatch(/do not fit the template "columns-2x4"|asks for 40 different questions/);
  });

  it("raises a changed question's revision, runs the solve check on it, and refuses one the solver cannot work", async () => {
    const edit = untouched(await view(SYNTH_SHEETS.stories));
    const muffins = edit.questions.find((q) => q.id === "muffin-boxes")!;
    muffins.slots = { groups: { min: 2, max: 9 }, each: { min: 2, max: 10 } };
    expect(await save(edit, SYNTH_SHEETS.stories)).toEqual({ status: "saved", revision: 1, questions: [{ id: "muffin-boxes", revision: 2 }], unchanged: false });
    const bad = untouched(await view(SYNTH_SHEETS.stories));
    bad.questions.find((q) => q.id === "muffin-boxes")!.solver = { op: "-", left: { slot: "groups" }, right: { slot: "each" } };
    const result = await save(bad, SYNTH_SHEETS.stories);
    if (result.status !== "refused") throw new Error("saved");
    expect(result.problems.join(" ")).toMatch(/Question "muffin-boxes", solver: with each \d+, groups \d+/);
  });

  it("refuses a question that the sheet does not name", async () => {
    const edit = untouched(await view(SYNTH_SHEETS.stories));
    edit.questions.push({ ...edit.questions[0], id: "made-up-question" });
    expect(await save(edit, SYNTH_SHEETS.stories)).toEqual({ status: "refused", problems: ['The question "made-up-question" is not a question of this sheet.'] });
  });

  it("refuses a form opened before the level or the sheet changed", async () => {
    const edit = untouched(await view());
    edit.sides.front.instruction = "Multiply.";
    expect((await save(edit)).status).toBe("saved");
    expect(await save(edit)).toEqual({ status: "refused", problems: [CHANGED_SINCE] });
    expect(await save({ ...untouched(await view()), version: "stale" })).toEqual({ status: "refused", problems: [CHANGED_SINCE] });
  });

  it("refuses a save that would write outside this sheet and its questions", async () => {
    const real = importModule.planImport;
    vi.spyOn(importModule, "planImport").mockImplementation((current, rows) => {
      const planned = real(current, rows);
      const other = current.sheets.find((s) => s.sheet_id === SYNTH_SHEETS.bars)!;
      return { ...planned, write: { ...planned.write, sheets: [...planned.write.sheets, { ...other, revision: other.revision + 1 }] } };
    });
    const before = (await rows()).version;
    const edit = untouched(await view());
    edit.sides.front.instruction = "Multiply.";
    const result = await save(edit);
    if (result.status !== "refused") throw new Error("saved");
    expect(result.problems[0]).toContain(`sheet ${SYNTH_SHEETS.bars}`);
    expect((await rows()).version).toBe(before);
  });

  it("refuses an edit of a retired sheet, which has no form", async () => {
    const level = await rows();
    const edit = untouched(await view(SYNTH_SHEETS.bars));
    const sheet = level.sheets.find((s) => s.sheet_id === SYNTH_SHEETS.bars)!;
    const written = await world.bank.writeLevel({ expected: level.version, level: level.level!, topics: [], questions: [], scenarios: [], regionPacks: [], sheets: [{ ...sheet, status: "retired", revision: 2 }] });
    if (!written.ok) throw new Error(written.problem);
    expect(sheetEditView(await rows(), SYNTH_SHEETS.bars)).toBeNull();
    expect(await save({ ...edit, version: written.version, revision: 2 }, SYNTH_SHEETS.bars)).toEqual({ status: "refused", problems: ["This sheet is retired: it takes no edit."] });
  });

  it("refuses rows that are not the sheet's rows", async () => {
    const edit = untouched(await view());
    edit.sides.front.rows.reverse();
    expect(await save(edit)).toEqual({ status: "refused", problems: ["The rows of the front are not the sheet's rows. Reload the page."] });
  });
});

describe("parseSheetEdit", () => {
  it("takes the form as the page sends it", async () => {
    expect(parseSheetEdit(untouched(await view())).ok).toBe(true);
  });

  it.each([
    [null, "The request is not a sheet edit."],
    [{ version: null, revision: 0, sides: {}, questions: [] }, "The edit names the sheet revision it was read from: reload the sheet."],
    [{ version: 1, revision: 1, sides: {}, questions: [] }, "The edit names the level version it was read from: reload the sheet."],
    [{ version: null, revision: 1, sides: { front: {} }, questions: [] }, "The front needs its instruction."],
    [{ version: null, revision: 1, sides: {}, questions: [], extra: 1 }, "The request is not a sheet edit."],
  ])("refuses %j", (body, error) => {
    expect(parseSheetEdit(body)).toEqual({ ok: false, error });
  });
});
