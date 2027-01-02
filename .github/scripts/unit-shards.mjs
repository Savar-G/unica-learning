import { readFileSync } from "node:fs";
import path from "node:path";

export const DEFAULT_WEIGHT_MS = 2000;

export const PINNED_SHARD_FILES = Object.freeze({
  "src/lib/workbook-book1-recovery.test.ts": 1,
  "src/lib/workbook-v2-bank/freeze-book.test.ts": 2,
  "src/lib/workbook-v2-publish/linear-working.test.ts": 2,
});

export function loadTimings(timingsPath) {
  return JSON.parse(readFileSync(timingsPath, "utf8"));
}

export function toRepoRelative(filePath, rootDir) {
  const rel = path.isAbsolute(filePath) ? path.relative(rootDir, filePath) : filePath;
  return rel.split(path.sep).join("/");
}

export function weightOf(relPath, timings, defaultWeight = DEFAULT_WEIGHT_MS) {
  const value = timings[relPath];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : defaultWeight;
}

export function planShards(items, {
  shardCount,
  timings = {},
  pinned = PINNED_SHARD_FILES,
  keyOf = (item) => item,
  defaultWeight = DEFAULT_WEIGHT_MS,
}) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new Error(`shardCount must be a positive integer, got ${shardCount}`);
  }
  const shards = Array.from({ length: shardCount }, (_, i) => ({
    index: i + 1,
    totalMs: 0,
    items: [],
  }));

  const decorated = items.map((item) => {
    const key = keyOf(item);
    return { item, key, ms: weightOf(key, timings, defaultWeight) };
  });

  decorated.sort((a, b) => b.ms - a.ms || a.key.localeCompare(b.key));

  const remaining = [];
  for (const entry of decorated) {
    const pinnedIndex = pinned[entry.key];
    if (pinnedIndex !== undefined && pinnedIndex >= 1 && pinnedIndex <= shardCount) {
      const target = shards[pinnedIndex - 1];
      target.items.push(entry.item);
      target.totalMs += entry.ms;
    } else {
      remaining.push(entry);
    }
  }

  for (const entry of remaining) {
    let lightest = shards[0];
    for (let i = 1; i < shards.length; i++) {
      if (shards[i].totalMs < lightest.totalMs) lightest = shards[i];
    }
    lightest.items.push(entry.item);
    lightest.totalMs += entry.ms;
  }

  return shards;
}

export function sortByDuration(items, {
  timings = {},
  keyOf = (item) => item,
  defaultWeight = DEFAULT_WEIGHT_MS,
}) {
  return [...items].sort((a, b) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    return weightOf(kb, timings, defaultWeight) - weightOf(ka, timings, defaultWeight) || ka.localeCompare(kb);
  });
}
