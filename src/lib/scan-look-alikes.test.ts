import sharp from "sharp";
import { expect, it } from "vitest";
import { prepareLookAlike, sheetChecker } from "@/lib/scan-calibration";
import { findLookAlikes } from "@/lib/scan-look-alikes";
import { pageGrid } from "@/lib/scan-page-grid";
import { blankPage, fillBox } from "@/lib/scan-synthetic";

async function patternedPng(width: number, height: number, rects: readonly [number, number, number, number][]): Promise<Uint8Array> {
  const shapes = rects.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#000"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/>${shapes}</svg>`;
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return new Uint8Array(buf);
}

it.each([
  [96, 100, 2, 24, -4, 0],
  [126, 100, 2, 24, 4, 0],
  [100, 96, 24, 2, 0, -4],
  [100, 126, 24, 2, 0, 4],
])("matches three of four visible cells with a near-white line shifted as far as possible from (%i, %i)", (x, y, w, h, dx, dy) => {
  const printed = blankPage(137, 137), other = blankPage(137, 137);
  printed.data.fill(255);
  other.data.fill(255);
  fillBox(printed, 0, 40, 12, 12);
  fillBox(printed, 40, 40, 12, 12);
  for (const page of [printed, other]) {
    fillBox(page, 104, 40, 12, 12);
    fillBox(page, 40, 104, 12, 12);
  }
  fillBox(printed, x, y, w, h);
  const { matches } = prepareLookAlike(printed, []);
  const check = sheetChecker({ photo: printed, printed, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
  for (const shade of [255, 254]) {
    fillBox(other, x + dx, y + dy, w, h, shade);
    const twin = check([other]).twins === 1;
    expect(twin).toBe(shade === 254);
    expect(matches?.(pageGrid(other))).toBe(twin);
  }
  fillBox(other, 104, 104, 12, 12);
  expect(check([other]).twins).toBe(0);
  expect(matches?.(pageGrid(other))).toBe(false);
});

it("reads pages concurrently up to the worker bound and keeps deterministic match order", async () => {
  const width = 400;
  const height = 400;
  const sharedPattern = await patternedPng(width, height, [
    [60, 60, 80, 14], [60, 100, 14, 80], [160, 70, 90, 16], [190, 120, 16, 90],
    [80, 220, 110, 16], [240, 210, 16, 100], [100, 300, 160, 16], [280, 70, 50, 18],
  ]);
  const blank = await patternedPng(width, height, []);
  const pages = Array.from({ length: 12 }, (_, i) => ({
    id: `page-${i}`,
    size: { width, height },
    writing: [],
  }));
  const twinIds = new Set(["page-0", "page-2", "page-5", "page-9"]);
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
    return twinIds.has(id) ? sharedPattern : blank;
  });

  const lists = await run;
  expect(maxInFlight).toBe(8);
  expect([...lists.keys()]).toEqual(pages.map((p) => p.id));
  expect(lists.get("page-0")).toEqual(["page-2", "page-5", "page-9"]);
  expect(lists.get("page-2")).toEqual(["page-0", "page-5", "page-9"]);
  expect(lists.get("page-5")).toEqual(["page-0", "page-2", "page-9"]);
  expect(lists.get("page-1")).toEqual([]);
});

it("stops starting new page reads after a worker fails", async () => {
  const png = await patternedPng(64, 64, []);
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
