import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { MakeBookResult } from "./make-book";
import { runV2NextBooks, V2_BOOK_RESERVE_MS, V2_BOOKS_PER_RUN, type V2ClaimItem, type V2NextBookPhaseDeps } from "./next-book-claims";

// The day-7 phase of the next v2 book (UNI-260): which claims it gives to makeBook, its budget and its counts.
const item = (n: number): V2ClaimItem => ({
  claimId: `claim-${n}`, workbookId: `book-${n}`, parentId: `parent-${n}`, childId: `child-${n}`, claimedAt: `2026-12-0${n}T10:00:00.000Z`,
});
const PUBLISHED: MakeBookResult = { status: "published", requestKey: "k", workbookIds: ["w"], notice: "none" };

function phase(items: V2ClaimItem[], answers: MakeBookResult[], o: { left?: number } = {}) {
  const make = vi.fn(async () => answers.shift() ?? PUBLISHED);
  const deps: V2NextBookPhaseDeps = { reader: { due: async () => items }, make, time: { now: () => 0, endAt: o.left ?? 60_000 } };
  return { deps, make };
}

describe("the day-7 v2 phase", () => {
  it("is off with no deps", async () => {
    expect(await runV2NextBooks(null)).toEqual({ status: "off" });
  });

  it("ends with readFailed and makes nothing when the claims cannot be read", async () => {
    const make = vi.fn();
    const result = await runV2NextBooks({ reader: { due: async () => { throw new Error("read"); } }, make, time: { now: () => 0, endAt: 60_000 } });
    expect(result).toMatchObject({ status: "ran", readFailed: true, due: 0, built: 0 });
    expect(make).not.toHaveBeenCalled();
  });

  it("gives each claim's book to makeBook as the source, oldest first, and builds at most one book a run", async () => {
    const { deps, make } = phase([item(1), item(2)], []);
    expect(await runV2NextBooks(deps)).toMatchObject({ due: 2, built: V2_BOOKS_PER_RUN, outcomes: { published: 1 } });
    expect(make.mock.calls).toEqual([["child-1", { sourceWorkbookId: "book-1" }]]);
  });

  it("goes past answers that built nothing, and counts a failed publish as a build", async () => {
    const { deps, make } = phase([item(1), item(2), item(3), item(4)], [
      { status: "superseded" }, { status: "refused", reason: "results-behind", problems: [] }, { status: "failed", step: "publish", problems: [] },
    ]);
    expect(await runV2NextBooks(deps)).toMatchObject({ due: 4, built: 1, outOfTime: false, outcomes: { superseded: 1, "refused:results-behind": 1, "failed:publish": 1 } });
    expect(make).toHaveBeenCalledTimes(3);
  });

  it("skips a read-only existing replay, but counts a recovered lost-reply build toward the per-run limit", async () => {
    const { deps, make } = phase([item(1), item(2), item(3)], [
      { status: "existing", requestKey: "k1", workbookIds: ["w1"], notice: "none", built: false },
      { status: "existing", requestKey: "k2", workbookIds: ["w2"], notice: "none", built: true },
    ]);
    expect(await runV2NextBooks(deps)).toMatchObject({ due: 3, built: V2_BOOKS_PER_RUN, outOfTime: false, outcomes: { existing: 2 } });
    expect(make.mock.calls).toEqual([["child-1", { sourceWorkbookId: "book-1" }], ["child-2", { sourceWorkbookId: "book-2" }]]);
  });

  it("reads no claim and starts no book when the v1 step left less than the reserve", async () => {
    const due = vi.fn(async () => [item(1)]);
    const { deps, make } = phase([item(1)], []);
    const result = await runV2NextBooks({ ...deps, reader: { due }, time: { now: () => 0, endAt: V2_BOOK_RESERVE_MS - 1 } });
    expect(result).toEqual({ status: "ran", due: 0, built: 0, outOfTime: true, readFailed: false, outcomes: {} });
    expect(due).not.toHaveBeenCalled();
    expect(make).not.toHaveBeenCalled();
  });

  it("starts no book when the claim read used the time down to under the reserve", async () => {
    let now = 0;
    const { deps, make } = phase([item(1)], []);
    const reader = { due: async () => { now = 20_000; return [item(1)]; } };
    const result = await runV2NextBooks({ ...deps, reader, time: { now: () => now, endAt: V2_BOOK_RESERVE_MS + 10_000 } });
    expect(result).toMatchObject({ due: 1, built: 0, outOfTime: true });
    expect(make).not.toHaveBeenCalled();
  });

  it("starts no book with less than the reserve left", async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 120_000 }), async (left) => {
      const { deps, make } = phase([item(1)], []);
      const result = await runV2NextBooks({ ...deps, time: { now: () => 0, endAt: left } });
      expect(make.mock.calls.length).toBe(left >= V2_BOOK_RESERVE_MS ? 1 : 0);
      expect(result).toMatchObject({ outOfTime: left < V2_BOOK_RESERVE_MS });
    }));
  });

  it("holds counts only, never a child, parent or workbook id", async () => {
    const { deps } = phase([item(1)], [{ status: "refused", reason: "plan", problems: ["child-1 book-1"] }]);
    const text = JSON.stringify(await runV2NextBooks(deps));
    for (const id of ["child-1", "parent-1", "book-1", "claim-1"]) expect(text).not.toContain(id);
  });
});
