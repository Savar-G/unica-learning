import { quickRenderer, recs, freshTag, levelOf } from "./freeze-contract.fixtures";
import { describe, expect, it } from "vitest";
import { freezeLevel } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, SENTINEL, withSentinelNotes } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";

describe("the checks of a freeze", () => {
  it("freezes a topic whose title is the word basis: only a property named basis is a note", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = withSentinelNotes(fullLevelDraft(tag));
    recs(draft.topics)[0].title = "basis";
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    await approveAll(store, levelOf(draft));
    const frozen = await freezeLevel(store, levelOf(draft), { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(recs(frozen.snapshot.topics)[0].title).toBe("basis");
    expect(JSON.stringify(frozen.snapshot)).not.toContain(SENTINEL);
  }, 60_000);
});
