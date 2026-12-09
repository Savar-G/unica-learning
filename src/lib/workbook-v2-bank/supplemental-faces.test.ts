import { describe, expect, it } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { checkBank } from "@/lib/workbook-v2/build/check-bank";
import { contentOf, freezeContent } from "@/lib/workbook-v2/build/freeze-bank";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { fullLevelDraft } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { sheetInputsOf } from "./sheet-inputs";
import { synthDraft } from "./store.fixtures";
import { frozenSnapshot, snapshotItems } from "./snapshot-items";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const facts = contentOf(synthDraft("supplemental-example"));
const example = recs(facts.sheets)[0].front as { rows: (Rec & { items: number })[] };

function withFace<T extends Rec>(source: T, face: Rec = { ...example, id: "extra-practice" }): T {
  const draft = structuredClone(source);
  const first = recs(draft.sheets)[0];
  const front = first.front as Rec;
  front.supplementalFaces = [structuredClone(face)];
  return draft;
}

describe("supplemental faces of a workbook release", () => {
  it("keeps the authored face through import, export and the frozen owner item", async () => {
    const store = memoryBankStore();
    const original = fullLevelDraft("supplemental");
    const levelId = String((original.level as Rec).id);
    const owner = String(recs(original.sheets)[0].id);
    await expect(importDraft(original, store)).resolves.toMatchObject({ ok: true });
    const old = await store.readLevel(levelId);
    const draft = withFace(original);
    await expect(importDraft(draft, store)).resolves.toMatchObject({ ok: true, counts: { changed: 1 } });
    expect(await store.exportLevelDraft(levelId)).toEqual(draft);
    const rows = await store.readLevel(levelId);
    expect(rows.sheets).toHaveLength(200);
    expect(sheetInputsOf(rows)(owner)).not.toBe(sheetInputsOf(old)(owner));
    const other = String(recs(original.sheets)[1].id);
    expect(sheetInputsOf(rows)(other)).toBe(sheetInputsOf(old)(other));

    const snapshot = frozenSnapshot(rows, "supplemental-freeze");
    expect(snapshot).toBeTruthy();
    if (!snapshot) throw new Error("no snapshot");
    const checked = freezeContent(draft, { requireFullLevel: true });
    expect(checked.problems).toEqual([]);
    expect(checked.bank?.snapshot.sheets.size).toBe(200);
    expect(checked.bank?.snapshot.sheets.get(owner)?.supplementalFaces?.map(({ id }) => id)).toEqual(["extra-practice"]);
    expect(snapshotItems(snapshot).find(({ key }) => key === owner)?.content).toMatchObject({
      front: { supplementalFaces: [{ id: "extra-practice", rows: example.rows }] },
    });
  });

  it("uses both physical sides for bank checks while counting only regular sheets", async () => {
    const renderer = fakeRenderer();
    const options = { seeds: 1, figureSamples: 0 };
    const old = await checkBank(facts, renderer, options);
    const next = await checkBank(withFace(facts), renderer, options);
    expect(old.problems).toEqual([]);
    expect(next.problems).toEqual([]);
    expect(next.checked.sheets).toBe(old.checked.sheets);
    expect(next.checked.questions - old.checked.questions).toBe(2 * example.rows.reduce((n, row) => n + row.items, 0));
  });

  it("refuses a reserved or duplicate name and an invalid native row on a supplemental face", () => {
    const reserved = withFace(facts, { ...example, id: "back" });
    expect(validateSnapshot(reserved)).toMatchObject({ ok: false, problems: [expect.stringContaining("front and back name the regular faces")] });
    const duplicate = withFace(facts);
    const front = recs(duplicate.sheets)[0].front as Rec;
    recs(front.supplementalFaces).push(recs(front.supplementalFaces)[0]);
    expect(validateSnapshot(duplicate)).toMatchObject({ ok: false, problems: [expect.stringContaining("is used more than once")] });
    const over = withFace(facts, { ...example, id: "too-many", rows: example.rows.map((row) => ({ ...row, items: 99 })) });
    expect(validateSnapshot(over)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("do not fit the template")]) });
  });
});
