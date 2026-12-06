import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { loadSheetReview, timingOf } from "./load";
import { reviewWorld, SYNTH_SHEETS, type ReviewWorld } from "./review.fixtures";

// Opening a sheet: the view, the 3 seeds and their pages, and where the time went.

let world: ReviewWorld;
beforeEach(async () => { world = await reviewWorld(); });

describe("loadSheetReview", () => {
  it("draws a sheet on its first open and reads it from the cache on the next", async () => {
    const first = await loadSheetReview(world, SYNTH_SHEETS.stories);
    expect(first).toMatchObject({ status: "ok", drawn: { cache: "miss", problem: null } });
    if (first.status !== "ok") return;
    expect(first.seeds.map((s) => s.ok)).toEqual([true, true, true]);
    expect(first.drawn.pages).toHaveLength(6);
    const second = await loadSheetReview(world, SYNTH_SHEETS.stories);
    expect(second).toMatchObject({ status: "ok", drawn: { cache: "hit" } });
    expect(world.opened).toBe(1);
  });

  it("gives parts that add up to the total time", async () => {
    const loaded = await loadSheetReview(world, SYNTH_SHEETS.columns);
    if (loaded.status !== "ok") throw new Error("not loaded");
    const { totalMs, parts } = loaded.timing;
    expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(totalMs);
    expect(parts.renderMs).toBe(1);
  });

  it("gives parts that add up to the total when each part takes half a millisecond", async () => {
    // Reads 0, 0.5, 1, 1, 1.5, 1.5, ...: each timed part (read, plan, cache, render, store, sign) is 0.5 ms with no gap.
    let reads = 0;
    const now = () => { const i = reads++; return i === 0 ? 0 : 0.5 * (1 + Math.floor(i / 2)); };
    const loaded = await loadSheetReview({ ...world, now }, SYNTH_SHEETS.columns);
    if (loaded.status !== "ok") throw new Error("not loaded");
    const { totalMs, parts } = loaded.timing;
    expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(totalMs);
    expect(Object.values(parts).every((p) => p >= 0)).toBe(true);
  });

  it("still shows the view, comments and decision when storage fails", async () => {
    await world.comments.addComment({ level_id: "synth-sheet-review", sheet_id: SYNTH_SHEETS.columns, revision: 1, seed: null, side: null, author: "Savar", body: "Tight." });
    const loaded = await loadSheetReview({ ...world, cache: { ...world.cache, list: async () => { throw new Error("render cache list: storage is down"); } } }, SYNTH_SHEETS.columns);
    expect(loaded).toMatchObject({ status: "ok", drawn: { pages: [], problem: "The pages could not be drawn here: render cache list: storage is down" } });
    if (loaded.status !== "ok") return;
    expect(loaded.view.comments.map((c) => c.body)).toEqual(["Tight."]);
    expect(loaded.view.header.inputsHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("answers not-found for a sheet no level has", async () => {
    expect(await loadSheetReview(world, "synth-review-missing")).toEqual({ status: "not-found" });
  });
});

describe("timingOf", () => {
  it("gives whole parts of 0 or more that add up to the rounded total", () => {
    const part = fc.double({ min: 0, max: 5000, noNaN: true });
    fc.assert(fc.property(fc.tuple(part, part, part, part, part, part), part, (values, extra) => {
      const [readMs, planMs, cacheMs, renderMs, storeMs, signMs] = values;
      const { totalMs, parts } = timingOf(values.reduce((a, b) => a + b, 0) + extra, { readMs, planMs, cacheMs, renderMs, storeMs, signMs });
      expect(Object.values(parts).every((p) => Number.isInteger(p) && p >= 0)).toBe(true);
      expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(totalMs);
    }));
  });
});
