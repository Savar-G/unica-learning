import { freezeContract, quickRenderer, type Rec, recs, freshTag, levelOf, writeOf, flaggedWriteOf, namedLevel, untestedTen } from "./freeze-contract.fixtures";
import { expect, it } from "vitest";
import { freezeLevel } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, TEST_ROWS, withOwnPrompts } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import type { BankStore } from "./types";

freezeContract((makeStore) => {
  it("freezes Calc 1 and Calc 2 above Level 12, with codes such as Calc 1-20 and links down the ladder, and refuses links up it", async () => {
    const { store } = makeStore();
    /** A full level named `name`, whose topic 2 builds on `links` and no other topic builds on any. */
    const named = async (name: string, links: readonly string[]) => {
      const draft = withOwnPrompts(fullLevelDraft(freshTag()), name);
      (draft.level as Rec).name = name;
      recs(draft.topics).forEach((topic, i) => {
        topic.code = `${name}-${i + 1}`;
        delete topic.buildsOn;
        if (i === 1) topic.buildsOn = [...links];
      });
      expect(await importDraft(draft, store)).toMatchObject({ ok: true });
      await approveAll(store, levelOf(draft));
      return levelOf(draft);
    };
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });

    const calc1 = await named("Calc 1", ["12-20"]);
    expect((await store.readLevel(calc1)).level).toMatchObject({ display_name: "Calc 1", position: 13 });
    const frozen1 = await freeze(calc1);
    if (!frozen1.ok) throw new Error(frozen1.problems.join("\n"));
    expect(recs(frozen1.snapshot.topics).map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `Calc 1-${i + 1}`));
    expect(recs(frozen1.snapshot.topics)[1].buildsOn).toEqual(["12-20"]);

    const calc2 = await named("Calc 2", ["Calc 1-20", "11-4"]);
    expect((await store.readLevel(calc2)).level?.position).toBe(14);
    const frozen2 = await freeze(calc2);
    if (!frozen2.ok) throw new Error(frozen2.problems.join("\n"));
    expect(frozen2.snapshot.level).toMatchObject({ name: "Calc 2" });

    // A link into a frozen level goes by the places on the ladder; a link into a level with no snapshot, by the names.
    const notBelow = (target: string) => `and the frozen ${target} is not below this level on the ladder: a topic builds only on topics of the levels below.`;
    const cases = [
      ["12", "Calc 1-1", `Topic 12-2 builds on Calc 1-1, ${notBelow("Calc 1")}`, "do not point to a tested topic of a frozen level below this level on the ladder"],
      ["Calc 1", "Calc 2-1", `Topic Calc 1-2 builds on Calc 2-1, ${notBelow("Calc 2")}`, "do not point to a tested topic of a frozen level below this level on the ladder"],
      ["Calc 1", "13-1", 'Topic Calc 1-2 builds on "13-1", which comes later in the ladder: a topic builds only on topics before it.', "do not point to an earlier topic"],
    ] as const;
    for (const [name, link, problem, refusal] of cases) {
      const levelId = await named(name, [link]);
      expect(await freeze(levelId), `${name} -> ${link}`).toEqual({ ok: false, problems: [problem] });
      expect(await store.writeSnapshot(writeOf(await store.readLevel(levelId), 1)), `${name} -> ${link}`)
        .toMatchObject({ ok: false, problem: expect.stringContaining(`${refusal}: ${name}-2 -> ${link}`) });
    }
  }, 120_000);

  it("checks a level against the frozen levels in the store: its links into them, and questions no two levels share", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const level = (name: string, links: Record<number, string[]>, change?: (draft: Rec) => Rec) => namedLevel(store, name, links, change);
    // Level 2 is frozen with topic 2-10 untested: it has no test rows.
    const two = await level("2", {}, untestedTen);
    const frozenTwo = await freeze(two);
    expect(frozenTwo.ok && frozenTwo.test.filter((t) => !t.tested).map((t) => t.code)).toEqual(["2-10"]);

    // No testedElsewhere is given: the frozen Level 2 in the store says what is tested.
    const three = await level("3", { 5: ["2-10"], 6: ["2-25"], 8: ["2-9", "1-20"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toEqual({ ok: false, test: expect.any(Array), problems: [
      "Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics.",
      "Topic 3-6 builds on 2-25, and the frozen Level 2 has no such topic: a topic builds only on tested topics.",
    ] });
    // testedElsewhere never speaks for a level that has a frozen snapshot: the snapshot decides.
    const claimed = await freezeLevel(store, three, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, testedElsewhere: new Map([["2-25", true], ["2-10", true]]) });
    expect(claimed).toEqual({ ok: false, test: expect.any(Array), problems: [
      "Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics.",
      "Topic 3-6 builds on 2-25, and the frozen Level 2 has no such topic: a topic builds only on tested topics.",
    ] });

    // Level 4 has the very test questions of Level 2, so none counts for any of its topics.
    const copied = await freeze(await level("4", {}));
    expect(copied.ok ? [] : copied.problems).toEqual(expect.arrayContaining([
      "Topic 4-7 is a key topic and has 0 distinct checked test questions, and a key topic needs at least 15.",
      expect.stringMatching(/^Topics 4-1, 4-2, .*, 4-20 give test questions that another frozen level already gives, and such a question counts for no topic\.$/),
    ]));

    // Level 5 has questions of its own, and topic 5-1 also gives the questions of the key topic 2-7, which would leave
    // 2-7 none of its own on the ladder.
    const crowding = await level("5", {}, (draft) => {
      const own = withOwnPrompts(draft, "L5");
      recs(own.topics)[0].test = [...recs(recs(own.topics)[0].test), { ...structuredClone(TEST_ROWS[7][0]), id: "borrowed" }];
      return own;
    });
    expect(await freeze(crowding)).toEqual({ ok: false, test: expect.any(Array), problems: [
      expect.stringMatching(/^Level 2 \(snapshot .+\), topic 2-7 is tested and has 0 test questions that no other topic of the ladder gives, and it needs at least 15\. This level gives the same questions\.$/),
    ] });

    // A level frozen again is not checked against its own earlier snapshot, and a level with questions of its own and
    // links to tested topics freezes, with a link to a level that is not frozen yet.
    expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
    expect(await freeze(await level("3", { 5: ["2-9"], 8: ["2-11", "1-20"] }, (draft) => withOwnPrompts(draft, "L3b")))).toMatchObject({ ok: true });
  }, 180_000);

  it("refuses a write when another level was frozen while the level was checked, and the freeze run again sees that level", async () => {
    const { store } = makeStore();
    const freeze = (target: BankStore, levelId: string) => freezeLevel(target, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    // Level 3 builds on 2-10 while Level 2 is not frozen yet; Level 2 is frozen with 2-10 untested between the checks
    // of Level 3 and its write.
    const two = await namedLevel(store, "2", {}, untestedTen);
    const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
    let raced = false;
    const racing: BankStore = { ...store, writeSnapshot: async (write) => {
      if (!raced) {
        raced = true;
        expect(await freeze(store, two)).toMatchObject({ ok: true });
      }
      return store.writeSnapshot(write);
    } };
    const conflict = `bank level ${three}: another level was frozen while this level was being checked; retry the freeze`;
    expect(await freeze(racing, three)).toEqual({ ok: false, problems: [conflict] });
    expect(await store.readSnapshots(three)).toEqual([]);
    // A write that names no other frozen level is refused the same way; one with no list is not checked against them.
    expect(await store.writeSnapshot({ ...flaggedWriteOf(await store.readLevel(three), 1), expectedOtherSnapshots: [] })).toEqual({ ok: false, problem: conflict });
    // Run again, the freeze reads the frozen Level 2 and refuses the link to its untested topic.
    expect(await freeze(store, three)).toEqual({ ok: false, test: expect.any(Array), problems: ["Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics."] });
  }, 120_000);

  it("refuses a write when another frozen level moved to another place on the ladder while the level was checked", async () => {
    const { store } = makeStore();
    const freeze = (target: BankStore, levelId: string) => freezeLevel(target, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(store, two)).toMatchObject({ ok: true });
    const three = await namedLevel(store, "3", {}, (draft) => withOwnPrompts(draft, "L3"));
    let moved = false;
    const moving: BankStore = { ...store, writeSnapshot: async (write) => {
      if (!moved) {
        moved = true;
        const rows = await store.readLevel(two);
        expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, position: 40 }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
      }
      return store.writeSnapshot(write);
    } };
    expect(await freeze(moving, three)).toEqual({ ok: false, problems: [`bank level ${three}: another level was frozen while this level was being checked; retry the freeze`] });
    expect(await store.readSnapshots(three)).toEqual([]);
    // Run again, the freeze reads Level 2 at its new place and writes.
    expect(await freeze(store, three)).toMatchObject({ ok: true });
  }, 120_000);

  it("refuses to freeze a renamed level again when a frozen level above builds on a topic of its old name", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
    const three = await namedLevel(store, "3", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toMatchObject({ ok: true });

    const rows = await store.readLevel(two);
    expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, display_name: "1" }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
    expect(await freeze(two)).toEqual({ ok: false, test: expect.any(Array), problems: [
      "Topic 3-5 of the frozen Level 3 builds on 2-7, which this level would no longer have: a topic builds only on tested topics.",
    ] });
    expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(two), 2))).toEqual({ ok: false, problem:
      `bank level ${two}: these builds-on links of other frozen levels point to a topic that this snapshot leaves untested or does not have: 3-5 -> 2-7` });
    expect((await store.readSnapshots(two)).map((s) => s.version)).toEqual([1]);
  }, 120_000);
});
