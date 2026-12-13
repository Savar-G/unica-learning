import sharp from "sharp";
import { expect, it } from "vitest";
import { findLookAlikes } from "@/lib/scan-look-alikes";

async function blankPng(width: number, height: number): Promise<Uint8Array> {
  const buf = await sharp({ create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  return new Uint8Array(buf);
}

it("reads pages concurrently up to the worker bound and keeps deterministic order", async () => {
  const png = await blankPng(64, 64);
  const pages = Array.from({ length: 12 }, (_, i) => ({
    id: `page-${i}`,
    size: { width: 64, height: 64 },
    writing: [],
  }));
  let inFlight = 0;
  let maxInFlight = 0;
  const resolvers = new Map<string, () => void>();
  const started: string[] = [];

  const run = findLookAlikes(pages, async (id) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    started.push(id);
    await new Promise<void>((resolve) => {
      resolvers.set(id, resolve);
      // Release out of order once the initial batch is in flight.
      if (resolvers.size === 8) {
        for (const key of [...resolvers.keys()].reverse()) {
          resolvers.get(key)?.();
          resolvers.delete(key);
        }
      } else if (started.length > 8) {
        resolve();
        resolvers.delete(id);
      }
    });
    inFlight--;
    return png;
  });

  const lists = await run;
  expect(maxInFlight).toBe(8);
  expect([...lists.keys()]).toEqual(pages.map((p) => p.id));
});

it("stops starting new page reads after a worker fails", async () => {
  const png = await blankPng(64, 64);
  const pages = Array.from({ length: 16 }, (_, i) => ({
    id: `page-${i}`,
    size: { width: 64, height: 64 },
    writing: [],
  }));
  const readIds: string[] = [];

  await expect(findLookAlikes(pages, async (id) => {
    readIds.push(id);
    if (id === "page-0") throw new Error("read boom");
    await new Promise((r) => setTimeout(r, 10));
    return png;
  })).rejects.toThrow("read boom");

  expect(readIds.length).toBeLessThanOrEqual(8);
});
