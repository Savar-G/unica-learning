import { describe, expect, it } from "vitest";
import { fullLevelDraft, sheetIdOf, STORY_AT } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { sheetInputsOf } from "./sheet-inputs";
import { storyUses, withoutUnused, type StoryKind } from "./story-uses";
import type { LevelRows } from "./types";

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
      expect(after(plain), `${kind} ${key} for a sheet with no story row`).toBe(before(plain));
    }
    expect(changes.filter(([kind, key]) => uses.isUsed(kind, key)).length).toBe(6);
  });
});
