import { freezeContract, quickRenderer, flaggedWriteOf, withTestRows, namedLevel, moveLevel, editLevel, untestedTen } from "./freeze-contract.fixtures";
import { expect, it, vi } from "vitest";
import { freezeLevel } from "./freeze-level";
import { QUICK_FREEZE, withOwnPrompts } from "./freeze.fixtures";

vi.mock("@/lib/workbook-v2/checks/images", async (original) =>
  (await import("@/lib/workbook-v2/testing/skip-image-checks")).skipImageChecks(original));

freezeContract((makeStore) => {
  it("refuses to freeze a level again when a frozen level above builds on a topic it would leave untested, and the write refuses it too", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
    const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toMatchObject({ ok: true });

    await withTestRows(store, two, { 10: undefined });
    expect(await freeze(two)).toEqual({ ok: false, test: expect.any(Array), problems: [
      "Topic 3-5 of the frozen Level 3 builds on 2-10, which this level would leave untested: a topic builds only on tested topics.",
    ] });
    expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(two), 2))).toEqual({ ok: false, problem:
      `bank level ${two}: these builds-on links of other frozen levels point to a topic that this snapshot leaves untested or does not have: 3-5 -> 2-10` });
    expect((await store.readSnapshots(two)).map((s) => s.version)).toEqual([1]);
    await withTestRows(store, two, {});
    expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
  }, 120_000);

  it("refuses a link into a frozen level that was moved to this level's place on the ladder or above it", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {}, untestedTen);
    expect(await freeze(two)).toMatchObject({ ok: true });
    await moveLevel(store, two, 40);
    const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toEqual({ ok: false, problems: [
      "Topic 3-5 builds on 2-10, and the frozen Level 2 is not below this level on the ladder: a topic builds only on topics of the levels below.",
    ] });
    expect(await store.readSnapshots(three)).toEqual([]);
  }, 120_000);

  it("refuses to freeze a level moved above a frozen level that builds on it, even with the linked topic tested, and the write refuses it too", async () => {
    const { store, tables } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
    const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toMatchObject({ ok: true });

    expect(await editLevel(store, two, { position: 40 })).toMatchObject({ ok: false, problem: expect.stringContaining("3-5 -> 2-10") });
    const moved = tables.levels.get(two)!;
    moved.row = { ...moved.row, position: 40 };
    expect(await freeze(two)).toEqual({ ok: false, test: expect.any(Array), problems: [
      "Topic 3-5 of the frozen Level 3 builds on 2-10, and the frozen Level 3 is not above this level on the ladder: a topic builds only on topics of the levels below.",
    ] });
    expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(two), 2))).toEqual({ ok: false, problem:
      `bank level ${two}: these builds-on links of other frozen levels come from a level that is not above this level on the ladder: 3-5 -> 2-10` });
    expect((await store.readSnapshots(two)).map((s) => s.version)).toEqual([1]);
    await moveLevel(store, two, 2);
    expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
  }, 120_000);

  it("refuses at the write a link into a frozen level moved above this level, even to a tested topic, and keeps a link into a frozen level below by place even when its name is higher", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true });
    await moveLevel(store, two, 40);
    const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(three), 1))).toEqual({ ok: false, problem:
      `bank level ${three}: these builds-on links do not point to a tested topic of a frozen level below this level on the ladder: 3-5 -> 2-10` });
    expect(await store.readSnapshots(three)).toEqual([]);

    const four = await namedLevel(store, "4", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L4"));
    await moveLevel(store, four, 50);
    expect(await freeze(four)).toMatchObject({ ok: true });
    const one = await namedLevel(store, "1", { 5: ["4-3"] }, (draft) => withOwnPrompts(draft, "L1"));
    await moveLevel(store, one, 60);
    expect(await freeze(one)).toMatchObject({ ok: true });
  }, 120_000);

  it("refuses a move or retirement of a frozen level that would break a frozen builds-on link, and allows one that keeps every link pointing down", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true });
    const three = await namedLevel(store, "3", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toMatchObject({ ok: true });
    const fromAbove = `bank level ${two}: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: 3-5 -> 2-7`;
    const pointsDown = `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-5 -> 2-7`;

    for (const position of [3, 40]) expect(await editLevel(store, two, { position })).toEqual({ ok: false, problem: fromAbove });
    for (const position of [2, 1]) expect(await editLevel(store, three, { position })).toEqual({ ok: false, problem: pointsDown });
    expect((await store.readLevels()).map((level) => [level.display_name, level.position])).toEqual([["2", 2], ["3", 3]]);
    expect(await editLevel(store, two, { position: 1 })).toMatchObject({ ok: true });
    expect(await editLevel(store, three, { position: 30 })).toMatchObject({ ok: true });
    expect(await editLevel(store, two, { position: 29 })).toMatchObject({ ok: true });

    const retiring = `bank level ${two}: it cannot be retired while frozen levels build on it: 3-5 -> 2-7`;
    expect(await editLevel(store, two, { status: "retired" })).toEqual({ ok: false, problem: retiring });
    expect(await editLevel(store, two, { display_name: "1" })).toMatchObject({ ok: true });
    expect(await editLevel(store, two, { status: "retired" })).toEqual({ ok: false, problem: retiring });
    expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });
    expect(await editLevel(store, two, { status: "retired" })).toMatchObject({ ok: true });

    const four = await namedLevel(store, "4", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L4"));
    expect(await editLevel(store, four, { position: 0 })).toMatchObject({ ok: true });
    expect(await editLevel(store, four, { status: "retired" })).toMatchObject({ ok: true });
  }, 120_000);

  it("treats a link of a level's snapshot as its own only by the name it was frozen under, even after renames swap the names", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true });
    const three = await namedLevel(store, "3", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toMatchObject({ ok: true });
    expect(await editLevel(store, two, { display_name: "1" })).toMatchObject({ ok: true });
    expect(await editLevel(store, three, { display_name: "2" })).toMatchObject({ ok: true });
    const pointsDown = `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-5 -> 2-7`;
    expect(await editLevel(store, three, { position: 1 })).toEqual({ ok: false, problem: pointsDown });
    expect((await store.readLevels()).map((level) => [level.display_name, level.position])).toEqual([["1", 2], ["2", 3]]);
    expect(await editLevel(store, three, { position: 4 })).toMatchObject({ ok: true });
  }, 120_000);

  it("brings a frozen level back from retired only at a place, and with tested topics, that keep every frozen builds-on link", async () => {
    const { store } = makeStore();
    const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    const two = await namedLevel(store, "2", {});
    expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
    const three = await namedLevel(store, "3", { 5: ["2-7"], 6: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
    expect(await freeze(three)).toMatchObject({ ok: true });
    expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });

    await withTestRows(store, two, { 10: undefined });
    expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
    expect(await editLevel(store, two, { status: "retired" })).toMatchObject({ ok: true });
    expect(await editLevel(store, three, { status: "draft" })).toMatchObject({ ok: true });

    expect(await editLevel(store, two, { status: "draft", position: 50 })).toEqual({ ok: false, problem:
      `bank level ${two}: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: 3-5 -> 2-7, 3-6 -> 2-10` });
    expect(await editLevel(store, two, { status: "draft" })).toEqual({ ok: false, problem:
      `bank level ${two}: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: 3-6 -> 2-10` });

    await withTestRows(store, two, {});
    expect(await freeze(two)).toMatchObject({ ok: true, version: 3 });
    expect(await editLevel(store, two, { status: "draft" })).toMatchObject({ ok: true });

    expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });
    expect(await editLevel(store, three, { status: "draft", position: 1 })).toEqual({ ok: false, problem:
      `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-5 -> 2-7, 3-6 -> 2-10` });
    expect(await editLevel(store, three, { status: "draft" })).toMatchObject({ ok: true });

    expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });
    await withTestRows(store, two, { 10: undefined });
    expect(await freeze(two)).toMatchObject({ ok: true, version: 4 });
    expect(await editLevel(store, three, { status: "draft" })).toEqual({ ok: false, problem:
      `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-6 -> 2-10` });
  }, 120_000);
});
