import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const SPECIFIER = /["'`]((?:\.{1,2}|@)\/[^"'`\n]*|\.{1,2})["'`]/g;
const LISTING_MS = 1000;
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;

function read(reader, fallback) {
  try {
    return reader();
  } catch {
    return fallback;
  }
}

export function importTargets(repo = REPO, now = Date.now) {
  const listings = new Map();
  const names = (dir) => {
    const known = listings.get(dir);
    if (known && now() - known.at < LISTING_MS) return known.names;
    const found = read(() => readdirSync(dir), []);
    listings.set(dir, { at: now(), names: found });
    return found;
  };
  return (id, sourceCode) => {
    const from = dirname(id.split("?")[0]);
    const targets = new Set();
    for (const [, specifier] of sourceCode.matchAll(SPECIFIER)) {
      const path = specifier.split("?")[0];
      const base = path.startsWith("@/") ? join(repo, "src", path.slice(2)) : resolve(from, path);
      const stem = basename(base);
      const siblings = names(dirname(base)).filter((name) => name === stem || name.startsWith(`${stem}.`));
      const indexes = siblings.includes(stem) ? names(base).filter((name) => name.startsWith("index.")) : [];
      targets.add(`${path}>${siblings}>${indexes}`);
    }
    return [...targets].join("|");
  };
}

export function dropOldEntries(dir, now = Date.now()) {
  for (const name of read(() => readdirSync(dir), [])) {
    const file = join(dir, name);
    if (now - read(() => statSync(file).mtimeMs, now) > MAX_AGE_MS) read(() => rmSync(file, { force: true }));
  }
}

// External (Windows): two runs renaming onto one cache file fail with EPERM, so one run owns the cache and others go without. SQLite frees the lock when the owner exits.
export function claim(file) {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN IMMEDIATE");
    return db;
  } catch (error) {
    db.close();
    if (error.errcode !== 5) throw error;
    return null;
  }
}

export function diskCache({ repo = REPO, onCi = process.env.GITHUB_ACTIONS === "true" } = {}) {
  const owner = onCi ? null : claim(join(repo, ".vitest-local", "modules.sqlite"));
  if (!owner) return { plugins: [], experimental: {} };
  const dir = join(repo, ".vitest-local", "modules");
  dropOldEntries(dir);
  const shared = read(() => realpathSync(join(repo, "node_modules")), "")
    + ["tsconfig.json", "tsconfig.base.json"].map(file => read(() => readFileSync(join(repo, file), "utf8"), "")).join("");
  const targets = importTargets(repo);
  return {
    plugins: [{
      name: "unica-disk-cache-key",
      api: { owner },
      configureVitest({ experimental_defineCacheKeyGenerator: defineKey }) {
        defineKey(({ id, sourceCode }) => shared + targets(id, sourceCode));
      },
    }],
    experimental: { fsModuleCache: true, fsModuleCachePath: dir },
  };
}
