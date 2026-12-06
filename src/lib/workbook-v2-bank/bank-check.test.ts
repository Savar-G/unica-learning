// The bank check of the admin tool: the steps of a whole level, the check of a sheet or a topic (the freeze's content
// checks, then checkBank), the level step (every check of a full level that draws nothing), and when a level may freeze.
// The drawings use the fake renderer, which draws the page model; the pinned Typst runs in freeze-level.test.ts.
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { checkLevel, checkSheet, copyToken, draftPart, freezeReadiness, levelDraft, levelSteps, MOST_SHEETS_A_STEP, sheetStep, topicSteps, topicsOf, type CheckStep } from "./bank-check";
import { approveAll, editSheet, fullLevelDraft, LOW_CAPACITY_AT, sheetIdOf } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore, type MemoryBankStore } from "./memory-store";
import { synthDraft } from "./store.fixtures";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
/** One seed and no sampled figures: the check runs every rule, on fewer questions. */
const QUICK = { seeds: 1, figureSamples: 0 };

let store: MemoryBankStore;
beforeEach(() => {
  store = memoryBankStore();
});

async function storedDraft(draft: Rec): Promise<{ levelId: string; draft: Rec }> {
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  const coded = levelDraft(await store.readLevel(imported.levelId));
  if (!coded) throw new Error("no level");
  return { levelId: imported.levelId, draft: coded };
}

const sheetsStep = (draft: Rec, ids: string[]) => {
  const step = sheetStep(draft, ids);
  if (!step.ok) throw new Error(step.problem);
  return step.step;
};

describe("the steps of a whole-level check", () => {
  const topicsArb = fc.array(fc.integer({ min: 0, max: 3 * MOST_SHEETS_A_STEP }), { minLength: 0, maxLength: 8 }).map((counts) => ({
    topics: counts.map((n, t) => ({ id: `t${t}`, code: `3-${t + 1}`, title: `Topic ${t + 1}`, sheets: Array.from({ length: n }, (_, s) => `t${t}-s${s}`) })),
  }));

  it("start with the level step, then cover every sheet once, in order, in runs of one topic and at most the most a step takes", () => {
    fc.assert(fc.property(topicsArb, (draft) => {
      const [first, ...rest] = levelSteps(draft);
      expect(first).toEqual({ kind: "level" });
      const runs = rest as Extract<CheckStep, { kind: "sheets" }>[];
      expect(runs.flatMap((r) => r.sheets)).toEqual(draft.topics.flatMap((t) => t.sheets));
      for (const run of runs) {
        expect(run.sheets.length).toBeGreaterThan(0);
        expect(run.sheets.length).toBeLessThanOrEqual(MOST_SHEETS_A_STEP);
        expect(run.sheets.every((id) => id.startsWith(`${run.topic}-`))).toBe(true);
        expect(sheetStep(draft, run.sheets)).toEqual({ ok: true, step: run });
      }
    }));
  });

  it("take only sheets of one topic, one after another", () => {
    const draft = { topics: [{ id: "a", code: "3-1", title: "A", sheets: ["a1", "a2", "a3"] }, { id: "b", code: "3-2", title: "B", sheets: ["b1"] }] };
    expect(sheetStep(draft, ["a2", "a3"])).toEqual({ ok: true, step: { kind: "sheets", topic: "a", sheets: ["a2", "a3"] } });
    expect(sheetStep(draft, ["a1", "a3"])).toMatchObject({ ok: false });
    expect(sheetStep(draft, ["a3", "b1"])).toMatchObject({ ok: false });
    expect(sheetStep(draft, ["c1"])).toEqual({ ok: false, problem: 'The level has no sheet "c1".' });
    expect(sheetStep(draft, [])).toMatchObject({ ok: false });
    expect(topicSteps({ id: "e", code: "3-3", title: "E", sheets: [] })).toEqual([]);
  });

  it("check a part of the level with only its sheets and the topics that hold them", () => {
    const part = draftPart({ level: { id: "l" }, questions: [{ id: "q" }], topics: [{ id: "a", sheets: ["a1", "a2"] }, { id: "b", sheets: ["b1"] }], sheets: [{ id: "a1" }, { id: "a2" }, { id: "b1" }] }, new Set(["a2"]));
    expect(part).toEqual({ level: { id: "l" }, questions: [{ id: "q" }], topics: [{ id: "a", sheets: ["a2"] }], sheets: [{ id: "a2" }] });
  });
});

describe("checkSheet", () => {
  it("passes a good topic and gives the capacity of each of its sheets", async () => {
    const { draft } = await storedDraft(synthDraft("ok"));
    const [topic] = topicsOf(draft);
    const report = await checkSheet(draft, sheetsStep(draft, topic.sheets), fakeRenderer(), QUICK);
    expect(report.problems).toEqual([]);
    expect(report.drawnSheets).toBe(topic.sheets.length);
    expect(report.capacity.map((s) => s.sheet)).toEqual(topic.sheets);
  });

  it("fails a sheet whose rows get easier down a side, in plain words, before any drawing", async () => {
    const { draft } = await storedDraft(synthDraft("easy"));
    const sheet = recs(draft.sheets)[0];
    const front = sheet.front as Rec;
    front.rows = [...recs(front.rows)].reverse();
    const report = await checkSheet(draft, sheetsStep(draft, [String(sheet.id)]), fakeRenderer(), QUICK);
    expect(report.drawnSheets).toBe(0);
    expect(report.problems.length).toBeGreaterThan(0);
    expect(report.problems.every((p) => p.includes(String(sheet.id)) && p.includes("easier than the row above it"))).toBe(true);
  });
});

describe("checkLevel", () => {
  it("passes a full level and reports the capacity of each sheet, with the warning of a row that repeats on the second attempt", async () => {
    const { draft } = await storedDraft(fullLevelDraft("lv"));
    const report = checkLevel(draft);
    expect(report).toMatchObject({ problems: [], drawnSheets: 0 });
    expect(report.capacity).toHaveLength(200);
    const low = sheetIdOf("lv", LOW_CAPACITY_AT.topic, LOW_CAPACITY_AT.sheet);
    expect(report.capacity.find((s) => s.sheet === low)?.warnings).toEqual([
      `Sheet "${low}", back side, row "few-questions": its limits allow 3 questions for 2 places, so the next attempt of the sheet repeats questions of this row.`,
    ]);
    expect(report.capacity.find((s) => s.sheet === sheetIdOf("lv", 1, 1))).toMatchObject({ warnings: [] });
  });

  it("names what a part of a level lacks and still gives the capacity of its sheets", async () => {
    const { draft } = await storedDraft(synthDraft("part"));
    const report = checkLevel(draft);
    expect(report.problems).toContain("The level has 1 topic and a full level has 20.");
    expect(report.capacity).toHaveLength(recs(draft.sheets).length);
  });
});

describe("copyToken", () => {
  it("changes with any row, also a direct edit that leaves the level's version, and not with the order of the rows", async () => {
    const { levelId } = await storedDraft(synthDraft("tk"));
    const rows = await store.readLevel(levelId);
    const token = copyToken(rows);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(copyToken({ ...rows, sheets: [...rows.sheets].reverse(), questions: [...rows.questions].reverse() })).toBe(token);
    const level = rows.level!;
    expect(copyToken({ ...rows, level: { ...level, default_region: level.default_region === null ? "ca" : null } })).not.toBe(token);
    expect(copyToken({ ...rows, topics: rows.topics.map((t, i) => (i === 0 ? { ...t, title: `${t.title}!` } : t)) })).not.toBe(token);
    expect(copyToken({ ...rows, version: "another" })).not.toBe(token);
    expect(copyToken({ ...rows, level: null, version: null })).toBeNull();
  });
});

describe("freezeReadiness", () => {
  it("is ready only when every item is approved at its current revision, as freezeLevel reads bank_reviews", async () => {
    const { levelId } = await storedDraft(synthDraft("rd"));
    const before = freezeReadiness(await store.readLevel(levelId), await store.readReviews(levelId));
    expect(before).toMatchObject({ approved: 0, ready: false });
    expect(before.problems).toHaveLength(before.items);

    const items = await approveAll(store, levelId);
    expect(freezeReadiness(await store.readLevel(levelId), await store.readReviews(levelId))).toEqual({ items, approved: items, problems: [], ready: true });

    const sheetId = String(recs(synthDraft("rd").sheets)[0].id);
    await editSheet(store, levelId, sheetId, (content) => { (content.front as Rec).instruction = "Multiply. Start with the ones digit."; });
    const after = freezeReadiness(await store.readLevel(levelId), await store.readReviews(levelId));
    expect(after).toMatchObject({ items, approved: items - 1, ready: false });
    expect(after.problems).toEqual([`Sheet "${sheetId}" was approved at revision 1 and changed to revision 2 since: approve revision 2.`]);
  });

  it("is not ready for a level that does not exist", () => {
    expect(freezeReadiness({ level: null, version: null, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] }, []).ready).toBe(false);
  });
});
