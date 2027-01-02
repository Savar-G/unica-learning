import { freezeContract, quickRenderer, recs, freshTag, levelOf, importedLevel, withTestRows } from "./freeze-contract.fixtures";
import { expect, it } from "vitest";
import { freezeLevel } from "./freeze-level";
import { QUICK_FREEZE, sheetIdOf, TEST_ROWS } from "./freeze.fixtures";
import { readBookSnapshot, readSnapshot } from "./snapshot-read";

freezeContract((makeStore) => {
  it("counts each topic's distinct checked test questions, leaves out the questions two topics share, and freezes the test rows with the tested flags", async () => {
    const { store } = makeStore();
    const draft = await importedLevel(store, freshTag());
    const levelId = levelOf(draft);
    await withTestRows(store, levelId, { 9: [...TEST_ROWS[9], { ...TEST_ROWS[8][0], id: "borrowed" }] });
    const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    const counts = [21, 20, 19, 18, 17, 16, 15, 0, 16, 17, 18, 19, 20, 21, 22, 22, 22, 22, 22, 25];
    expect(frozen.test.map((t) => t.questions)).toEqual(counts);
    expect(frozen.test.filter((t) => t.key).map((t) => t.code)).toEqual(["3-7", "3-13", "3-20"]);
    expect(frozen.test.filter((t) => !t.tested).map((t) => t.code)).toEqual(["3-8"]);

    const whole = await readSnapshot(store, frozen.snapshotId);
    if (!whole.ok) throw new Error(whole.problem);
    const topics = recs(whole.snapshot.topics);
    expect(topics.map((t) => t.tested)).toEqual(counts.map((n) => n > 0));
    expect(topics[0].test).toEqual(TEST_ROWS[1]);
    expect(recs(topics[8].test).map((row) => row.id)).toEqual(["test-9-1", "borrowed"]);
    const part = await readBookSnapshot(store, frozen.snapshotId, [sheetIdOf(levelId.replace("synth-test-", ""), 1, 1)]);
    if (!part.ok) throw new Error(part.problem);
    expect(recs(part.snapshot.topics)[0]).toMatchObject({ tested: true, test: TEST_ROWS[1] });
  }, 60_000);
});
