import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { INDEX_BUDGET_MS, indexNextLookAlikeBook } from "@/lib/scan-look-alike-job";

it("keeps the default idle budget large enough for full books and inside the 10-minute lease", () => {
  expect(INDEX_BUDGET_MS).toBeGreaterThanOrEqual(3 * 60_000);
  expect(INDEX_BUDGET_MS).toBeLessThan(10 * 60_000);
});

it("ends a hung indexing turn and ignores its late claim response", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const started = Promise.withResolvers<void>();
    const lateClaim = Promise.withResolvers<Response>();
    const fetch = vi.fn(async () => {
      started.resolve();
      return lateClaim.promise;
    });
    let workerSignal: AbortSignal | undefined;
    const result = indexNextLookAlikeBook((signal) => {
      workerSignal = signal;
      return createClient<Database>("https://fixture.invalid", "synthetic-key", { global: { fetch }, db: { retry: false } });
    }, 1_000);
    const rejected = expect(result).rejects.toThrow("look-alike indexing ran out of time");
    await started.promise;
    await vi.advanceTimersByTimeAsync(1_000);
    await rejected;
    expect(workerSignal?.aborted).toBe(true);
    lateClaim.resolve(Response.json([{ book_id: "book", revision: "revision", lease_until: "2026-12-13T10:00:00Z" }]));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
