import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { checkDraft } from "@/lib/workbook-v2-bank/draft";
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { planReview, renderKey, reviewSnapshot, type SeedPlan } from "./render-plan";
import { reviewWorld, SYNTH_LEVEL, SYNTH_SHEETS, syntheticTopic, type ReviewWorld } from "./review.fixtures";

// The pages of one working-copy sheet, planned for 3 seeds by the book builder, and the key they are cached under.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });
const rows = () => world.bank.readLevel(SYNTH_LEVEL);

describe("the synthetic review topic", () => {
  it("is a valid draft of an invented level with three sheets", () => {
    const checked = checkDraft(syntheticTopic());
    expect(checked.ok).toBe(true);
    expect(checked.ok && checked.rows.sheets.map((s) => s.sheet_id)).toEqual(Object.values(SYNTH_SHEETS));
  });
});

describe("planReview", () => {
  it.each(Object.values(SYNTH_SHEETS))("plans both pages of %s for 3 seeds, at the page the freeze gives it", async (sheetId) => {
    const plan = planReview(await rows(), sheetId)!;
    const firstPage = 1 + 2 * Object.values(SYNTH_SHEETS).indexOf(sheetId);
    expect(plan.seeds.map((s) => s.seed)).toEqual([1, 2, 3]);
    for (const seed of plan.seeds) {
      expect(seed.ok, seed.ok ? "" : seed.problems.join("\n")).toBe(true);
      if (!seed.ok) continue;
      expect(seed.pages.map((p) => [p.side, p.page, p.sheetId])).toEqual([["front", firstPage, sheetId], ["back", firstPage + 1, sheetId]]);
      // Seed 1 starts a day: only its front page has the time log.
      expect(seed.pages.map((p) => p.captures.some((c) => c.kind === "time-log"))).toEqual([seed.seed === 1, false]);
    }
    expect(plan.renderKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gives other numbers for each seed of a sheet of columns", async () => {
    const plan = planReview(await rows(), SYNTH_SHEETS.columns)!;
    const texts = plan.seeds.map((s) => (s.ok ? JSON.stringify(s.pages.map((p) => p.regions.map((r) => r.ink))) : ""));
    expect(new Set(texts).size).toBe(3);
  });

  it("keeps the word problems only in the snapshot of a sheet with a word problem row", async () => {
    const level = await rows();
    expect(Object.keys(reviewSnapshot(level, SYNTH_SHEETS.columns)!)).not.toContain("questions");
    expect(Object.keys(reviewSnapshot(level, SYNTH_SHEETS.stories)!)).toEqual(expect.arrayContaining(["defaultRegion", "regionPacks", "scenarios", "questions"]));
  });

  it("gives no plan for a sheet the level does not have", async () => {
    expect(planReview(await rows(), "synth-review-missing")).toBeNull();
  });

  it("keeps the render key of a sheet until that sheet changes", async () => {
    const before = Object.fromEntries(Object.values(SYNTH_SHEETS).map((id) => [id, null as string | null]));
    const level = await rows();
    for (const id of Object.values(SYNTH_SHEETS)) before[id] = planReview(level, id)!.renderKey;
    expect(planReview(await rows(), SYNTH_SHEETS.columns)!.renderKey).toBe(before[SYNTH_SHEETS.columns]);
    await editSheet(world.bank, SYNTH_LEVEL, SYNTH_SHEETS.columns, (content) => {
      (content.front as { instruction: string }).instruction = "Multiply. Show the carry above the tens.";
    });
    const after = await rows();
    expect(planReview(after, SYNTH_SHEETS.columns)!.renderKey).not.toBe(before[SYNTH_SHEETS.columns]);
    expect(planReview(after, SYNTH_SHEETS.bars)!.renderKey).toBe(before[SYNTH_SHEETS.bars]);
  });
});

describe("renderKey", () => {
  const hash = fc.stringMatching(/^[0-9a-f]{64}$/);
  const seeds = fc.tuple(hash, hash, hash).map(([a, b, c]): SeedPlan[] => [a, b, c].map((inputHash, i) => ({ seed: (i + 1) as 1 | 2 | 3, ok: true, inputHash, pages: [], notices: [] })));

  it("is the same for the same inputs and differs when any seed's input differs", () => {
    fc.assert(fc.property(seeds, fc.integer({ min: 0, max: 2 }), hash, (plans, at, other) => {
      expect(renderKey(plans)).toBe(renderKey(plans.map((p) => ({ ...p }))));
      const changed = plans.map((p, i) => (i === at && p.ok ? { ...p, inputHash: other } : p));
      const same = plans[at].ok && plans[at].inputHash === other;
      expect(renderKey(changed) === renderKey(plans)).toBe(same);
    }));
  });

  it("is null when no seed planned", () => {
    expect(renderKey([{ seed: 1, ok: false, problems: ["x"] }])).toBeNull();
  });
});
