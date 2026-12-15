// Compares a screenshot with its reviewed baseline. Baselines are per platform because font rasterising differs;
// CI (linux) owns the committed set. A missing or different image writes the actual image and a red diff for review.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// PARENT_JOURNEY_BASELINES points a local run at its own folder; only the linux set is committed.
export const BASELINES = process.env.PARENT_JOURNEY_BASELINES ?? join(dirname(fileURLToPath(import.meta.url)), "baselines", process.platform);
// A pixel differs when any channel moves more than this. The share of differing pixels must stay under MAX_SHARE.
const CHANNEL_TOLERANCE = 24;
const MAX_SHARE = 0.002;

async function raw(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Pure pixel count, exported for the tooling test. */
export function differingPixels(a, b, tolerance = CHANNEL_TOLERANCE) {
  if (a.width !== b.width || a.height !== b.height) return { count: Infinity, mask: null };
  const mask = new Uint8Array(a.width * a.height);
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    const o = i * 4;
    if (Math.abs(a.data[o] - b.data[o]) > tolerance || Math.abs(a.data[o + 1] - b.data[o + 1]) > tolerance
      || Math.abs(a.data[o + 2] - b.data[o + 2]) > tolerance || Math.abs(a.data[o + 3] - b.data[o + 3]) > tolerance) {
      mask[i] = 1;
      count++;
    }
  }
  return { count, mask };
}

export async function compareWithBaseline(name, png, outDir) {
  const baseline = join(BASELINES, `${name}.png`);
  mkdirSync(outDir, { recursive: true });
  if (process.env.PARENT_JOURNEY_UPDATE_BASELINES === "1") {
    mkdirSync(BASELINES, { recursive: true });
    writeFileSync(baseline, png);
    return { name, status: "updated" };
  }
  if (!existsSync(baseline)) {
    writeFileSync(join(outDir, `${name}.actual.png`), png);
    return { name, status: "missing", message: `no ${process.platform} baseline for ${name}; wrote ${name}.actual.png for review` };
  }
  const [expected, actual] = await Promise.all([raw(readFileSync(baseline)), raw(png)]);
  const { count, mask } = differingPixels(expected, actual);
  const share = count / (expected.width * expected.height);
  if (share <= MAX_SHARE) return { name, status: "match", share };
  writeFileSync(join(outDir, `${name}.actual.png`), png);
  if (mask) {
    const diff = Buffer.from(actual.data);
    for (let i = 0; i < mask.length; i++) {
      const o = i * 4;
      if (mask[i]) diff.set([230, 0, 0, 255], o);
      else diff[o + 3] = 64;
    }
    await sharp(diff, { raw: { width: actual.width, height: actual.height, channels: 4 } }).png().toFile(join(outDir, `${name}.diff.png`));
  }
  const size = `${expected.width}x${expected.height} vs ${actual.width}x${actual.height}`;
  return { name, status: "different", share, message: mask ? `${(share * 100).toFixed(2)}% of pixels differ` : `size changed: ${size}` };
}
