import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diskCache, dropOldEntries, importTargets } from "./vitest-disk-cache.mjs";

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "vitest-disk-cache-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src/lib/deep"), { recursive: true });
  writeFileSync(join(root, "src/lib/dep.ts"), "");
  return root;
}

test("a cached module is rebuilt when an import would resolve to another file", t => {
  const root = repository(t);
  const lib = join(root, "src/lib");
  const key = (code, file = "src/lib/user.ts") => importTargets(root)(join(root, file), code);
  const relative = 'import { a } from "./dep";', alias = 'await import("@/lib/dep")', parent = "vi.mock('../dep')";
  const before = [key(relative), key(alias), key(parent, "src/lib/deep/user.ts")];
  const now = () => [key(relative), key(alias), key(parent, "src/lib/deep/user.ts")];
  assert.deepEqual(now(), before);

  writeFileSync(join(lib, "unrelated.ts"), "");
  assert.deepEqual(now(), before);

  writeFileSync(join(lib, "dep.tsx"), "");
  now().forEach((value, i) => assert.notEqual(value, before[i]));
  rmSync(join(lib, "dep.tsx"));
  assert.deepEqual(now(), before);

  mkdirSync(join(lib, "dep"));
  renameSync(join(lib, "dep.ts"), join(lib, "dep/index.ts"));
  const moved = now();
  moved.forEach((value, i) => assert.notEqual(value, before[i]));
  renameSync(join(lib, "dep/index.ts"), join(lib, "dep/index.tsx"));
  now().forEach((value, i) => assert.notEqual(value, moved[i]));
});

test("a folder is listed once a second, not once per import", t => {
  const root = repository(t);
  let clock = 0;
  const targets = importTargets(root, () => clock);
  const key = () => targets(join(root, "src/lib/user.ts"), 'import "./dep"');
  const before = key();
  rmSync(join(root, "src/lib/dep.ts"));
  assert.equal(key(), before);
  clock = 1000;
  assert.notEqual(key(), before);
});

test("entries older than a week are dropped and CI keeps no cache", t => {
  const root = repository(t);
  const [fresh, old] = ["fresh", "old"].map(name => join(root, name));
  writeFileSync(fresh, "");
  writeFileSync(old, "");
  utimesSync(old, 0, 0);
  dropOldEntries(root);
  assert.deepEqual([existsSync(fresh), existsSync(old), existsSync(join(root, "src"))], [true, false, true]);
  assert.deepEqual(diskCache({ onCi: true }), { plugins: [], experimental: {} });
});

test("one run at a time owns the cache and the next run gets it back", t => {
  const root = mkdtempSync(join(tmpdir(), "vitest-disk-cache-"));
  const open = () => diskCache({ repo: root, onCi: false });
  const first = open();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(first.experimental.fsModuleCachePath, join(root, ".vitest-local", "modules"));
  assert.deepEqual(open(), { plugins: [], experimental: {} });
  first.plugins[0].api.owner.close();
  const next = open();
  assert.equal(next.experimental.fsModuleCache, true);
  next.plugins[0].api.owner.close();
});
