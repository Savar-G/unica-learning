import { describe, expect, it } from "vitest";
import { fullLevelDraft, sheetIdOf, STORY_AT } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { sheetInputsOf } from "./sheet-inputs";
import { storyUses, withoutUnused, type StoryKind } from "./story-uses";
import type { JsonObject, LevelRows } from "./types";

// What each live sheet draws on (UNI-404), and that the inputs hash of its pages covers each of those items, so that an
// approval on the pages also approves the word problems, scenarios and region packs it showed.

type Rec = Record<string, unknown>;
const TAG = "uses";
const story = sheetIdOf(TAG, STORY_AT.topic, STORY_AT.sheet);
const plain = sheetIdOf(TAG, 1, 1);

async function levelRows(draft: Rec = fullLevelDraft(TAG)): Promise<LevelRows> {
  const store = memoryBankStore();
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  return store.readLevel(String((draft.level as Rec).id));
}

describe("storyUses", () => {
  it("finds the questions a story row names, the scenarios of their kinds and every region pack", async () => {
    const uses = storyUses(await levelRows());
    expect(uses.storySheets).toEqual([story]);
    const used = (kind: StoryKind, keys: string[]) => keys.filter((key) => uses.isUsed(kind, key));
    expect(used("question", ["muffin-boxes", "muffins-left", "half-of-them", "ribbon-cut", "juice-left", "toonie-savings", "nickels-to-pennies"])).toEqual(["muffin-boxes", "muffins-left"]);
    expect(used("scenario", ["bakery-boxes", "station-crates", "class-stickers", "rocket-snacks", "craft-ribbon", "picnic-juice", "piggy-bank"])).toEqual(["bakery-boxes", "station-crates"]);
    expect(used("region_pack", ["CA", "US"])).toEqual(["CA", "US"]);
    expect(uses.sheetsUsing("question", "muffin-boxes")).toEqual([story]);
    expect(uses.sheetsUsing("question", "ribbon-cut")).toEqual([]);
  });

  it("leaves out retired sheets and retired questions", async () => {
    const rows = await levelRows();
    const retire = <T extends { status: string }>(row: T): T => ({ ...row, status: "retired" });
    const noStory = { ...rows, sheets: rows.sheets.map((s) => (s.sheet_id === story ? retire(s) : s)) };
    expect(storyUses(noStory).storySheets).toEqual([]);
    expect(storyUses(noStory).isUsed("region_pack", "CA")).toBe(false);
    const noQuestion = { ...rows, questions: rows.questions.map((q) => (q.id === "muffins-left" ? retire(q) : q)) };
    expect(storyUses(noQuestion).isUsed("question", "muffins-left")).toBe(false);
    // The scenarios of the other question's kind (the same kind) stay used.
    expect(storyUses(noQuestion).isUsed("scenario", "bakery-boxes")).toBe(true);
  });

  it("keeps only the used items in a draft, and drops the default region when nothing is used", async () => {
    const rows = await levelRows();
    const draft = fullLevelDraft(TAG);
    const kept = withoutUnused(draft, storyUses(rows));
    expect((kept.questions as Rec[]).map((q) => q.id)).toEqual(["muffin-boxes", "muffins-left"]);
    expect(kept.defaultRegion).toBe("CA");
    const none = withoutUnused(draft, storyUses({ ...rows, sheets: rows.sheets.filter((s) => s.sheet_id !== story) }));
    expect(["defaultRegion", "questions", "scenarios", "regionPacks"].filter((key) => Object.hasOwn(none, key))).toEqual([]);
    expect(none.sheets).toBe(draft.sheets);
  });
});

describe("the inputs hash of a sheet's pages covers what it draws on", () => {
  it("changes for every sheet that draws on a changed question, scenario or region pack, and for no other sheet", async () => {
    const rows = await levelRows();
    const uses = storyUses(rows);
    const before = sheetInputsOf(rows);
    const changes: [StoryKind, string, LevelRows][] = [
      ...rows.questions.map((q): [StoryKind, string, LevelRows] => ["question", q.id, { ...rows, questions: rows.questions.map((one) => (one.id === q.id ? { ...one, difficulty: one.difficulty + 1 } : one)) }]),
      ...rows.scenarios.map((s): [StoryKind, string, LevelRows] => ["scenario", s.id, { ...rows, scenarios: rows.scenarios.map((one) => (one.id === s.id ? { ...one, content: { ...one.content, place: "a changed place" } } : one)) }]),
      ...rows.regionPacks.map((p): [StoryKind, string, LevelRows] => ["region_pack", p.id, { ...rows, regionPacks: rows.regionPacks.map((one) => (one.id === p.id ? { ...one, spelling: { colour: "color" } } : one)) }]),
    ];
    for (const [kind, key, changed] of changes) {
      const after = sheetInputsOf(changed);
      for (const sheetId of uses.sheetsUsing(kind, key)) expect(after(sheetId), `${kind} ${key} for ${sheetId}`).not.toBe(before(sheetId));
      // UNI-404: an item that no sheet draws on changes no sheet's hash, so its edit never makes an approval stale.
      if (!uses.isUsed(kind, key)) expect(after(story), `${kind} ${key} for the word sheet, which does not draw on it`).toBe(before(story));
      expect(after(plain), `${kind} ${key} for a sheet with no story row`).toBe(before(plain));
    }
    expect(changes.filter(([kind, key]) => uses.isUsed(kind, key)).length).toBe(6);
    expect(changes.filter(([kind, key]) => !uses.isUsed(kind, key)).length).toBe(10);
  });

  it("changes for a word sheet when the default region changes", async () => {
    const rows = await levelRows();
    const changed = { ...rows, level: { ...rows.level!, default_region: "US" } };
    expect(sheetInputsOf(changed)(story)).not.toBe(sheetInputsOf(rows)(story));
    expect(sheetInputsOf(changed)(plain)).toBe(sheetInputsOf(rows)(plain));
  });

  it("covers a scenario's limit for a slot of a question the sheet names, and not a limit that only an unused question reads", async () => {
    const draft = fullLevelDraft(TAG);
    const sheet = (draft.sheets as Rec[]).find((one) => one.id === story)!;
    for (const side of ["front", "back"]) for (const row of (sheet[side] as { rows: Rec[] }).rows) (row.limits as { questions: string[] }).questions = ["muffin-boxes"];
    const rows = await levelRows(draft);
    const limit = (slot: string): LevelRows => ({
      ...rows,
      scenarios: rows.scenarios.map((one) => (one.id === "bakery-boxes"
        ? { ...one, content: { ...one.content, quantityLimits: { ...(one.content.quantityLimits as JsonObject), [slot]: { min: 1, max: 3 } } } }
        : one)),
    });
    // "taken" is a slot of "muffins-left" only, which no sheet names now; "each" is a slot of "muffin-boxes".
    expect(sheetInputsOf(limit("taken"))(story)).toBe(sheetInputsOf(rows)(story));
    expect(sheetInputsOf(limit("each"))(story)).not.toBe(sheetInputsOf(rows)(story));
    // The frozen snapshot holds the scenario with only the limits of the slots in use, and gives the same hash.
    const kept = withoutUnused(fullLevelDraft(TAG), storyUses(rows)) as { scenarios: Rec[] };
    expect(kept.scenarios.map((one) => Object.keys(one.quantityLimits as Rec).sort())).toEqual([["each", "groups"], ["each", "groups"]]);
  });
});
