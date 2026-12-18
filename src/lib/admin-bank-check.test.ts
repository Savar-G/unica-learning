import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { checkChoices, comparePair, goLiveView, parseBankAction, parseBankQuery } from "@/lib/admin-bank-check";
import { bankCheckView } from "@/lib/admin-bank-check-server";
import { copyToken } from "@/lib/workbook-v2-bank/bank-check";
import { approveAll, editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { synthDraft } from "@/lib/workbook-v2-bank/store.fixtures";
import type { LevelListing, SnapshotMeta } from "@/lib/workbook-v2-bank/types";

const level = (id: string, status: LevelListing["status"] = "draft"): LevelListing => ({ id, display_name: "3", position: 3, status });
const meta = (version: number): SnapshotMeta => ({
  id: `snap-${version}`, level_id: "l", version, name: `l-v${version}`, content_hash: "h", manifest_hash: "m", min_engine_version: "1", item_count: 1, frozen_by: "a", frozen_at: "2026-12-01T00:00:00Z",
});

describe("parseBankAction", () => {
  it("reads a level step, a run of sheets and a freeze", () => {
    expect(parseBankAction({ action: "check", levelId: "lv-3", copyVersion: "v1", sheets: null })).toEqual({ ok: true, action: { action: "check", levelId: "lv-3", copyVersion: "v1", sheets: null } });
    expect(parseBankAction({ action: "check", levelId: "lv-3", copyVersion: "v1", sheets: ["s-1", "s-2"] })).toEqual({ ok: true, action: { action: "check", levelId: "lv-3", copyVersion: "v1", sheets: ["s-1", "s-2"] } });
    expect(parseBankAction({ action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: 2 })).toEqual({ ok: true, action: { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: 2 } });
  });

  it.each([
    null, "x", {}, { action: "check", levelId: "lv 3", copyVersion: "v1", sheets: null }, { action: "check", levelId: "lv-3", copyVersion: "v1" }, { action: "check", levelId: "lv-3", copyVersion: "v1", sheets: [] },
    { action: "check", levelId: "lv-3", copyVersion: "v1", sheets: ["a", "a"] }, { action: "check", levelId: "lv-3", copyVersion: "v1", sheets: Array.from({ length: 11 }, (_, i) => `s${i}`) },
    { action: "check", levelId: "lv-3", copyVersion: "v1", sheets: [1] }, { action: "check", levelId: "lv-3", sheets: null }, { action: "check", levelId: "lv-3", copyVersion: "", sheets: null },
    { action: "check", levelId: "lv-3", copyVersion: 1, sheets: null }, { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1" }, { action: "freeze", levelId: "lv-3", levelName: "3", version: 1 },
    { action: "freeze", levelId: "lv-3", copyVersion: "v1", version: 1 }, { action: "freeze", levelId: "lv-3", levelName: "", copyVersion: "v1", version: 1 },
    { action: "freeze", levelId: "lv-3", levelName: 3, copyVersion: "v1", version: 1 },
    { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: 0 }, { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: 1.5 },
    { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: "1" }, { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "", version: 1 },
    { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: 1, extra: 1 }, { action: "freeze", levelId: "lv-3", levelName: "3", copyVersion: "v1", sheets: null },
    { action: "delete", levelId: "lv-3", levelName: "3", copyVersion: "v1", version: 1 },
  ])("refuses %j", (body) => {
    expect(parseBankAction(body).ok).toBe(false);
  });
});

describe("the page's choices", () => {
  it("opens the first level that is not retired unless the address names a level", () => {
    const levels = [level("old", "retired"), level("lv-3"), level("lv-4")];
    expect(parseBankQuery({}, levels)).toEqual({ levelId: "lv-3", unknownLevel: false, from: null, to: null });
    expect(parseBankQuery({ level: "lv-4", from: "2", to: "x" }, levels)).toEqual({ levelId: "lv-4", unknownLevel: false, from: 2, to: "bad" });
    expect(parseBankQuery({}, [])).toEqual({ levelId: null, unknownLevel: false, from: null, to: null });
  });

  it.each([[{ level: "missing" }], [{ level: "" }], [{ level: ["lv-3", "lv-4"] }]])("opens no level for the address %j, never the default level", (params) => {
    expect(parseBankQuery(params, [level("lv-3"), level("lv-4")])).toMatchObject({ levelId: null, unknownLevel: true });
  });

  it("compares the two versions asked for in the direction asked for, or the latest two when none is asked for", () => {
    const all = [meta(1), meta(2), meta(3)];
    expect(comparePair(all, 3, 1)).toMatchObject({ problem: null, from: 3, to: 1 });
    expect(comparePair(all, 3, 1).pair?.map((s) => s.version)).toEqual([3, 1]);
    expect(comparePair(all, null, null)).toMatchObject({ problem: null, from: 2, to: 3 });
    expect(comparePair(all, null, null).pair?.map((s) => s.version)).toEqual([2, 3]);
    expect(comparePair([meta(1)], null, null)).toEqual({ pair: null, problem: null, from: null, to: null });
  });

  it("never compares another pair than the one asked for: it says why and keeps the versions selected", () => {
    const all = [meta(1), meta(2), meta(3)];
    expect(comparePair(all, 1, 1)).toEqual({ pair: null, problem: "Version 1 is picked twice. Pick two different versions to compare.", from: 1, to: 1 });
    expect(comparePair(all, 1, 7)).toEqual({ pair: null, problem: "Version 7 of this level is not frozen. Pick two frozen versions.", from: 1, to: 7 });
    expect(comparePair(all, 2, null)).toEqual({ pair: null, problem: "Pick two versions to compare.", from: 2, to: null });
  });

  it.each([
    [{ from: "bad", to: "wrong" }, null, null], [{ from: "2", to: "x" }, 2, null], [{ from: "", to: "3" }, null, 3], [{ from: "0", to: "1" }, null, 1],
    [{ from: ["1", "bad"], to: "2" }, null, 2], [{ from: ["1", "2"], to: "3" }, null, 3], [{ from: "1", to: ["2", "3"] }, 1, null],
  ])("shows an error for the address %j and never compares the default pair", (params, from, to) => {
    const query = parseBankQuery(params, [level("lv-3")]);
    expect(comparePair([meta(1), meta(2), meta(3)], query.from, query.to)).toEqual({
      pair: null, problem: "The address must name each version once, as a version number. Pick two frozen versions to compare.", from, to,
    });
  });

  it("offers the whole level, each topic and each sheet", () => {
    const topics = [{ id: "a", code: "3-1", title: "Adding", sheets: ["a1", "a2"] }];
    const steps = [{ kind: "level" as const }, { kind: "sheets" as const, topic: "a", sheets: ["a1", "a2"] }];
    expect(checkChoices(topics, steps)).toEqual([
      { value: "level", label: "The whole level", steps },
      { value: "topic:a", label: "Topic 3-1: Adding", steps: [steps[1]] },
      { value: "sheet:a1", label: "Sheet a1 (topic 3-1)", steps: [{ kind: "sheets", topic: "a", sheets: ["a1"] }] },
      { value: "sheet:a2", label: "Sheet a2 (topic 3-1)", steps: [{ kind: "sheets", topic: "a", sheets: ["a2"] }] },
    ]);
  });

  it("names the problem of a topic with no sheet when that topic is checked alone", () => {
    const empty = { id: "e", code: "3-2", title: "Empty", sheets: [] };
    const [, topic] = checkChoices([empty], [{ kind: "level" }]);
    expect(topic).toEqual({ value: "topic:e", label: "Topic 3-2: Empty", steps: [], problems: ['Topic "e" has no sheet, and a topic needs at least 1 sheet.'] });
  });
});

describe("bankCheckView", () => {
  let store: MemoryBankStore;
  beforeEach(() => {
    store = memoryBankStore();
  });

  it("says when the bank has no level", async () => {
    expect(await bankCheckView(store, {})).toBe("empty");
  });

  it("shows an error, and no level or compare, when the address names a level that is not in the bank", async () => {
    const imported = await importDraft(synthDraft("uk"), store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    expect(await bankCheckView(store, { level: "missing", from: "1", to: "2" })).toBe("unknown-level");
  });

  it("names the level from the row its copy token covers, when it is renamed between the list and the row", async () => {
    const imported = await importDraft(synthDraft("rn"), store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const readLevels = store.readLevels;
    vi.spyOn(store, "readLevels").mockImplementationOnce(async () => {
      const list = await readLevels();
      store.tables.levels.get(imported.levelId)!.row.display_name = "4";
      return list;
    });
    const view = await bankCheckView(store, {});
    if (typeof view === "string") throw new Error(view);
    expect(view.level).toEqual({ id: imported.levelId, name: "Level 4", levelName: "4" });
    expect(view.levels).toEqual([{ id: imported.levelId, name: "Level 4" }]);
    expect(view.copyVersion).toBe(copyToken(await store.readLevel(imported.levelId)));
  });

  it("shows the freeze only when every item is approved, and names the level as families see it", async () => {
    const imported = await importDraft(synthDraft("vw"), store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const before = await bankCheckView(store, {});
    if (typeof before === "string") throw new Error(before);
    expect(before).toMatchObject({ level: { id: imported.levelId, name: "Level 3" }, topics: 1, snapshots: [], compare: null, nextVersion: 1, copyVersion: copyToken(await store.readLevel(imported.levelId)) });
    expect(before.ready.ready).toBe(false);
    expect(before.choices.map((c) => c.value)).toEqual(["level", "topic:topic-20", ...before.choices.slice(2).map((c) => c.value)]);
    await approveAll(store, imported.levelId);
    const after = await bankCheckView(store, { level: imported.levelId });
    expect(typeof after !== "string" && after.ready.ready).toBe(true);
    await editSheet(store, imported.levelId, "vw-equal-groups-1", () => {});
    const edited = await bankCheckView(store, { level: imported.levelId });
    expect(typeof edited !== "string" && edited.ready.ready).toBe(false);
  });
});

describe("goLiveView (UNI-407)", () => {
  const AT = "2026-12-13T19:00:00.000Z";
  it("offers Make live only for a draft level whose newest frozen version is a full freeze", () => {
    expect(goLiveView("draft", AT, [meta(1), meta(2)])).toEqual({ state: "ready", expected: AT, snapshotId: "snap-2", snapshotVersion: 2 });
    expect(goLiveView("draft", AT, [{ ...meta(1), scope: "full" }])).toEqual({ state: "ready", expected: AT, snapshotId: "snap-1", snapshotVersion: 1 });
  });

  it("refuses a level frozen for the placement test only, even with an older full freeze", () => {
    expect(goLiveView("draft", AT, [meta(1), { ...meta(2), scope: "test" }])).toEqual({ state: "test-only", snapshotVersion: 2 });
  });

  it("says when the level is not frozen, already live or retired", () => {
    expect(goLiveView("draft", AT, [])).toEqual({ state: "not-frozen" });
    expect(goLiveView("draft", null, [meta(1)])).toEqual({ state: "not-frozen" });
    expect(goLiveView("live", AT, [meta(1)])).toEqual({ state: "live" });
    expect(goLiveView("retired", AT, [meta(1)])).toEqual({ state: "retired" });
  });
});
