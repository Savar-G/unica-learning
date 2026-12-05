import { beforeEach, describe, expect, it } from "vitest";
import { loadSheetReview } from "./load";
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

  it("answers not-found for a sheet no level has", async () => {
    expect(await loadSheetReview(world, "synth-review-missing")).toEqual({ status: "not-found" });
  });
});
