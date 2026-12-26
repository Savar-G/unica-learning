import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { MAX_PROJECT_FILES, oversizedTraces } from "./trace-guard.mjs";

function check(t, traces) {
  const root = mkdtempSync(join(tmpdir(), "trace-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".next/server"), { recursive: true });
  for (const [name, files] of Object.entries(traces)) {
    const trace = join(root, ".next/server", `${name}.nft.json`);
    mkdirSync(dirname(trace), { recursive: true });
    writeFileSync(trace, JSON.stringify({ version: 1, files }));
  }
  return oversizedTraces(root);
}

const many = (count, folder) => Array.from({ length: count }, (_, i) => `${folder}/file-${i}.ts`);

test("finds a function that would deploy too many project files, counting the shared startup files once", t => {
  const { checked, found } = check(t, {
    "instrumentation.js": many(200, "../../src"),
    "app/api/same/route.js": many(200, "../../../../../src"),
    "app/api/full/route.js": many(MAX_PROJECT_FILES - 200, "../../../../../docs"),
    "app/api/over/route.js": many(MAX_PROJECT_FILES - 199, "../../../../../docs"),
  });
  assert.equal(checked, 4);
  assert.deepEqual(found, [{ name: "app/api/over/route.js", count: MAX_PROJECT_FILES + 1 }]);
});

test("does not count installed packages or built output", t => {
  const { found } = check(t, { "instrumentation.js": [...many(5_000, "../../node_modules/next"), ...many(5_000, "chunks"), ...many(MAX_PROJECT_FILES, "../../src")] });
  assert.deepEqual(found, []);
});

test("refuses to pass when there is no build to check", t => {
  assert.throws(() => check(t, {}), /No function traces/);
});

test("the isolated production build runs the check after building", () => {
  const steps = readFileSync(new URL("./verify-build.sh", import.meta.url), "utf8").split("\n");
  assert.ok(steps.indexOf("node scripts/trace-guard.mjs") > steps.indexOf("node scripts/synthetic-build.mjs"));
});
