import { describe, expect, it } from "vitest";
import { fitGrids, halved, pageGrid, summed } from "@/lib/scan-page-grid";
import { toGrey, type Raster, type Transform } from "@/lib/scan-raster";
import { blankPage, curled, drawBoxOutline, drawDigit, drawQr, drawTextContent, photographed, rotatedCorners, shadowed, uprightCorners } from "@/lib/scan-synthetic";

const SAME_PLACE: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function randomly(seed: number) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}

function generalRoute(page: Raster, t: Transform, against = page) {
  const source = { width: page.width, height: page.height };
  const printed = { width: Math.floor(page.width / 2), height: Math.floor(page.height / 2), source, greySums: summed(toGrey(page), page.width, page.height) };
  return fitGrids(printed, summed(toGrey(against), against.width, against.height), against, t);
}

const sameBytes = (a: Float32Array, b: Float32Array) => a.length === b.length && Buffer.from(a.buffer).equals(Buffer.from(b.buffer));

function sheet(width: number, height: number, seed: number): Raster {
  const page = blankPage(width, height);
  drawTextContent(page, seed);
  drawQr(page, { x: width * 0.8, y: height * 0.87, width: width * 0.13, height: width * 0.13 }, `https://example.test/${seed}`);
  for (let i = 0; i < 4; i++) {
    const box = { x: width * (0.09 + (i % 2) * 0.4) + seed % 3, y: height * (0.48 + Math.floor(i / 2) * 0.18) + seed % 2, width: width * 0.25, height: height * 0.16 };
    drawBoxOutline(page, box);
    drawDigit(page, box, (seed + i) % 10);
  }
  return page;
}

function noisy(page: Raster, seed: number, amount: number): Raster {
  const next = randomly(seed);
  return { ...page, data: page.data.map((v) => Math.max(0, Math.min(255, Math.round(v + (next() - 0.5) * amount)))) };
}

function moved(page: Raster, dx: number, dy: number): Raster {
  const out = blankPage(page.width, page.height);
  for (let y = Math.max(0, dy); y < Math.min(page.height, page.height + dy); y++) for (let x = Math.max(0, dx); x < Math.min(page.width, page.width + dx); x++) {
    out.data[y * page.width + x] = page.data[(y - dy) * page.width + x - dx];
  }
  return out;
}

function turned(page: Raster, degrees: number): Raster {
  const size = { width: page.width, height: page.height };
  return photographed(page, size, rotatedCorners(uprightCorners(size, size, 12), degrees, { x: size.width / 2, y: size.height / 2 }), { background: 90, shade: 0.15 });
}

function coloured(page: Raster): Raster {
  const data = new Uint8Array(page.data.length * 3);
  page.data.forEach((v, i) => { data[i * 3] = v; data[i * 3 + 1] = Math.max(0, v - 9); data[i * 3 + 2] = 255 - v; });
  return { ...page, channels: 3, data };
}

describe("the grid of a page compared in its own place", () => {
  const sizes = [[1275, 1650], [1276, 1650], [1275, 1651], [1241, 1755], [640, 829], [333, 401]] as const;

  it("gives the general route's exact values on many printed, moved, turned, noisy and bent pages", () => {
    let compared = 0;
    for (const [index, [width, height]] of sizes.entries()) {
      const page = sheet(width, height, 11 + index * 7);
      const variants = [
        page, moved(page, 1, 0), moved(page, -3, 5), moved(page, 17, -1), turned(page, 0.4), turned(page, -2.3), turned(page, 90),
        noisy(page, 5 + index, 12), noisy(page, 50 + index, 200), curled(page, 9), shadowed(page, { x: width * 0.3, y: 0 }, { x: width * 0.6, y: height }, 0.5), coloured(page),
      ];
      for (const [n, variant] of variants.entries()) {
        const general = generalRoute(page, SAME_PLACE, variant);
        expect(sameBytes(pageGrid(variant), general.b), `size ${width}x${height}, variant ${n}, as the other page`).toBe(true);
        expect(sameBytes(pageGrid(variant), generalRoute(variant, SAME_PLACE).a), `size ${width}x${height}, variant ${n}, as the printed page`).toBe(true);
        compared++;
      }
    }
    expect(compared).toBe(sizes.length * 12);
  });

  it("gives the general route's exact values on random pixels at every small size, edges and odd sizes included", () => {
    const next = randomly(99);
    for (let width = 2; width <= 21; width++) for (let height = 2; height <= 21; height++) {
      const page: Raster = { width, height, channels: 1, data: Uint8Array.from({ length: width * height }, () => Math.floor(next() * 256)) };
      const general = generalRoute(page, SAME_PLACE);
      expect(sameBytes(pageGrid(page), general.a), `${width}x${height}`).toBe(true);
      expect(sameBytes(pageGrid(page), general.b), `${width}x${height}`).toBe(true);
    }
  });

  it("takes the general route for a page too large for the running sums", () => {
    const width = 4200, height = 4200, page: Raster = { width, height, channels: 1, data: new Uint8Array(width * height).fill(255) };
    const general = generalRoute(page, SAME_PLACE).a;
    expect(sameBytes(pageGrid(page), general)).toBe(true);
    expect(sameBytes(halved(page.data, page), general)).toBe(false);
  });
});

describe("the grid of a page beside a photo", () => {
  it("gives the general route's exact values at every photo scale, turn and tilt", () => {
    const page = noisy(sheet(641, 829, 23), 3, 60);
    const photo = noisy(sheet(900, 1100, 5), 8, 40);
    let averaged = 0, sampled = 0;
    for (const scale of [0.12, 0.3, 0.49, 0.4999999, 0.5, 0.5000001, 0.51, 0.8, 1, 1.0001, 1.7]) for (const degrees of [0, 3, 90, 181]) for (const tilt of [0, 0.00012, -0.00009]) {
      const c = Math.cos(degrees * Math.PI / 180) * scale, s = Math.sin(degrees * Math.PI / 180) * scale;
      const t: Transform = [c, -s, 120.25, s, c, 80.5, tilt, tilt / 2, 1];
      const general = generalRoute(page, t, photo).a, grid = pageGrid(page, t);
      expect(sameBytes(grid, general), `scale ${scale}, ${degrees} degrees, tilt ${tilt}`).toBe(true);
      if (sameBytes(grid, halved(page.data, page))) averaged++; else sampled++;
    }
    expect(averaged).toBeGreaterThan(20);
    expect(sampled).toBeGreaterThan(20);
  });
});
