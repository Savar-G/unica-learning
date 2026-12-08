import { beforeEach, describe, expect, it } from "vitest";
import { fullLevelDraft } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore, type MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { reviewWorld, SYNTH_LEVEL } from "@/lib/workbook-v2-review/review.fixtures";
import { chartFileName, chartPath, chartSources, chartSvg, readChart, topicPages, workingChart } from "./admin-bank-chart";

// UNI-272: the level ladder chart, checked on a synthetic level of 20 invented topics of 10 sheets ("3", level
// synth-test-chart of the freeze fixtures) and on the sheet review's synthetic level "99" (one topic of 3 sheets).

const LEVEL = "synth-test-chart";
let store: MemoryBankStore;
beforeEach(async () => {
  store = memoryBankStore();
  const imported = await importDraft(fullLevelDraft("chart"), store);
  if (!imported.ok) throw new Error(imported.problems.join("; "));
});

/** Renames a topic of the working copy, as an import of an edited draft would. */
async function renameTopic(id: string, title: string): Promise<void> {
  const rows = await store.readLevel(LEVEL);
  const topic = rows.topics.find((t) => t.id === id)!;
  const written = await store.writeLevel({ expected: rows.version, level: rows.level!, topics: [{ ...topic, title }], sheets: [], questions: [], scenarios: [], regionPacks: [] });
  if (!written.ok) throw new Error(written.problem);
}

describe("topicPages", () => {
  it("gives topic n pages (n - 1) x 20 + 1 to n x 20", () => {
    expect([1, 2, 11, 20].map(topicPages)).toEqual([{ first: 1, last: 20 }, { first: 21, last: 40 }, { first: 201, last: 220 }, { first: 381, last: 400 }]);
  });
});

describe("the chart of the working copy", () => {
  it("lists the 20 topics in order with their codes, titles and pages", async () => {
    const chart = await readChart(store, LEVEL, null);
    if (chart === "not-found") throw new Error("not found");
    expect(chart).toMatchObject({ levelId: LEVEL, levelName: "Level 3", source: "Working copy" });
    expect(chart.topics).toHaveLength(20);
    expect(chart.topics[0]).toEqual({ number: 1, code: "3-1", title: "Invented topic 1", first: 1, last: 20, sheets: 10 });
    expect(chart.topics[19]).toEqual({ number: 20, code: "3-20", title: "Invented topic 20", first: 381, last: 400, sheets: 10 });
  });

  it("follows the bank: a renamed topic shows its new title", async () => {
    await renameTopic("topic-4", "Invented topic 4, renamed");
    const chart = await readChart(store, LEVEL, null);
    if (chart === "not-found") throw new Error("not found");
    expect(chart.topics[3].title).toBe("Invented topic 4, renamed");
  });

  it("says how many sheets a short topic has", async () => {
    const world = await reviewWorld();
    const chart = workingChart(await world.bank.readLevel(SYNTH_LEVEL))!;
    expect(chart.topics).toEqual([expect.objectContaining({ code: "99-1", first: 1, last: 20, sheets: 3 })]);
    expect(chartSvg(chart)).toContain("(3 of 10 sheets)");
  });
});

describe("the chart of a snapshot", () => {
  it("is built from the topics as they were frozen, not as the working copy holds them now", async () => {
    const frozen = await freezeTestLevel(store, LEVEL, { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("; "));
    await renameTopic("topic-4", "Invented topic 4, renamed");
    const chart = await readChart(store, LEVEL, frozen.snapshotId);
    if (chart === "not-found") throw new Error("not found");
    // freezeTestLevel writes a test-only snapshot: its topics hold no sheets, so the chart says so and counts none.
    expect(chart.source).toBe("Version 1 (test only)");
    expect(chartSvg(chart)).not.toContain("of 10 sheets");
    expect(chart.topics.map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `3-${i + 1}`));
    expect(chart.topics[3].title).toBe("Invented topic 4");
    expect(chartSources(await store.readSnapshots(LEVEL))).toEqual([{ id: null, label: "Working copy" }, { id: frozen.snapshotId, label: "Version 1 (test only)" }]);
  });

  it("is not found for a snapshot of another level, an unknown snapshot or an unknown level", async () => {
    const frozen = await freezeTestLevel(store, LEVEL, { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("; "));
    expect(await readChart(store, "another-level", frozen.snapshotId)).toBe("not-found");
    expect(await readChart(store, LEVEL, "no-such-snapshot")).toBe("not-found");
    expect(await readChart(store, LEVEL, "00000000-0000-4000-8000-000000000000")).toBe("not-found");
    expect(await readChart(store, "another-level", null)).toBe("not-found");
  });
});

describe("chartSvg", () => {
  it("draws one image with a line for each topic, its text escaped", async () => {
    await renameTopic("topic-1", "Adding <tens> & \"ones\"");
    const chart = await readChart(store, LEVEL, null);
    if (chart === "not-found") throw new Error("not found");
    const svg = chartSvg(chart);
    expect(svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\"")).toBe(true);
    expect(svg).toContain("Level 3 ladder chart");
    expect(svg).toContain("Adding &lt;tens&gt; &amp; &quot;ones&quot;");
    expect(svg).toContain(">381–400<");
    expect(svg.match(/class="code"/g)).toHaveLength(20);
    expect(svg).not.toContain("of 10 sheets)");
  });

  it("cuts a long title so it never runs into the pages", async () => {
    await renameTopic("topic-2", "A".repeat(150));
    const chart = await readChart(store, LEVEL, null);
    if (chart === "not-found") throw new Error("not found");
    expect(chartSvg(chart)).toContain(`${"A".repeat(57)}…`);
  });

  it("names the file and the address of a chart", async () => {
    const chart = await readChart(store, LEVEL, null);
    if (chart === "not-found") throw new Error("not found");
    expect(chartFileName(chart)).toBe("level-3-ladder-chart-working-copy.svg");
    expect(chartPath(LEVEL, null)).toBe(`/api/admin/bank/levels/${LEVEL}/chart`);
    expect(chartPath(LEVEL, "snap 1", true)).toBe(`/api/admin/bank/levels/${LEVEL}/chart?snapshot=snap+1&download=1`);
  });
});
