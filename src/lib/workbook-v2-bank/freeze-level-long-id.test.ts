import { freezeContract, quickRenderer, type Rec, recs, freshTag } from "./freeze-contract.fixtures";
import { expect, it } from "vitest";
import { freezeLevel, snapshotName } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE } from "./freeze.fixtures";
import { importDraft } from "./import-draft";

freezeContract((makeStore) => {
  it("freezes a level with a maximum-length id and keeps the original level and sheet keys", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    const longId = "long-level-".padEnd(64, "a");
    (draft.level as Rec).id = longId;
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    await approveAll(store, longId);
    const result = await freezeLevel(store, longId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    expect(result).toMatchObject({ ok: true, name: expect.stringMatching(/^[a-z0-9][a-z0-9-]{0,63}$/), snapshot: { level: { id: longId } } });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(recs(result.snapshot.sheets).map((s) => s.id)).toEqual(recs(draft.sheets).map((s) => s.id));
    expect(result.name).not.toBe(snapshotName(longId.slice(0, -1) + "b", 1));
    expect(result.name).not.toBe(snapshotName(longId, 2));
    expect(snapshotName("level-3", 1)).toBe("level-3-v1");
  });
});
