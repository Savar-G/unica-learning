import { quickRenderer, freshTag, levelOf, importedLevel } from "./freeze-contract.fixtures";
import { describe, expect, it } from "vitest";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { copyToken } from "./bank-check";
import { freezeLevel } from "./freeze-level";
import { QUICK_FREEZE } from "./freeze.fixtures";
import { memoryBankStore } from "./memory-store";

describe("the checks of a freeze", () => {
  it("refuses, before it draws, a working copy other than the one the caller checked, and freezes the checked one", async () => {
    const store = memoryBankStore();
    const levelId = levelOf(await importedLevel(store, freshTag()));
    const checked = copyToken(await store.readLevel(levelId));
    if (!checked) throw new Error("no level");
    const rows = await store.readLevel(levelId);
    const written = await store.writeLevel({ expected: rows.version, level: rows.level!, topics: [{ ...rows.topics[0], title: "A new title" }], sheets: [], questions: [], scenarios: [], regionPacks: [] });
    expect(written.ok).toBe(true);
    const renderer = fakeRenderer();
    expect(await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE, expectedCopy: checked })).toEqual({
      ok: false, problems: ["The level changed since the page read it, so this freeze would save content that was not checked. Reload the page, run the check again, and then freeze."],
    });
    expect(renderer.drawn.render).toEqual([]);
    expect(await store.readSnapshots(levelId)).toEqual([]);

    const sent: string[] = [];
    const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, expectedCopy: copyToken(await store.readLevel(levelId))!, onWrite: (hash) => sent.push(hash) });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(sent).toEqual([frozen.hash]);
    expect((await store.readSnapshots(levelId)).map((s) => s.content_hash)).toEqual([frozen.hash]);
  }, 60_000);
});
