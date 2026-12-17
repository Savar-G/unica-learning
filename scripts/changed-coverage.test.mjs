import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { addedLines, coverageGroups, gaps, testsFor } from "./changed-coverage.mjs";

const file = "src/lib/assessment-v2-attempt/marking.ts";
test("selects bounded suites for protected logic, including new placement modules", () => {
  assert.ok(testsFor(file).includes("src/lib/assessment-v2-attempt/marking.test.ts"));
  assert.ok(testsFor("src/lib/assessment-v2/new.rule.ts").includes("src/lib/assessment-v2/placement.test.ts"));
  assert.ok(testsFor("src/lib/workbook-v2-publish/workbook-start.ts").length);
  assert.ok(testsFor("src/lib/assessment-v2-attempt/stored-placement.ts").length);
  for (const path of ["README.md", "src/lib/assessment-v2/types.d.ts", "src/lib/assessment-v2/some.test.ts", "src/lib/assessment-v2-sim/example.ts"]) {
    assert.deepEqual(testsFor(path), []);
  }
});

test("stored placement cannot supply missing coverage for placement rules", () => {
  const rules = ["src/lib/assessment-v2/rules.ts", new Set([74])];
  const engine = ["src/lib/assessment-v2/engine.ts", new Set([1])];
  const stored = ["src/lib/assessment-v2-attempt/stored-placement.ts", new Set([1])];
  const groups = coverageGroups(new Map([rules, stored, engine]));
  assert.deepEqual([...groups], [[testsFor(rules[0]), [rules, engine]], [testsFor(stored[0]), [stored]]]);
});

test("zero-context diff counts only new lines, including a one-line edit and excluding deletions", () => {
  assert.deepEqual([...addedLines("@@ -2 +2 @@\n-x\n+y\n@@ -6,2 +5,0 @@\n@@ -9,0 +8,3 @@ func")], [2, 8, 9, 10]);
});

test("reports unexecuted statements and functions even when another statement on the line ran", () => {
  const location = line => ({ start: { line } });
  const data = { statementMap: { 0: location(1), 1: location(4), 2: location(4) }, s: { 0: 0, 1: 1, 2: 0 },
    fnMap: { 0: { decl: location(6) } }, f: { 0: 0 } };
  const changed = new Map([[file, new Set([4, 5, 6])]]);
  assert.deepEqual(gaps(changed, { [resolve(file)]: data }), [file + ":4", file + ":6"]);
  assert.throws(() => gaps(changed, {}), /Missing coverage/);
  assert.throws(() => gaps(changed, { [resolve(file)]: { ...data, s: {} } }), /Missing counter/);
  data.s[2] = data.f[0] = 1;
  assert.deepEqual(gaps(changed, { [resolve(file)]: data }), []);
});

test("the required PR lint job measures the merged checkout against its first parent", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const lint = workflow.split("\n  lint-and-types:")[1].split("\n  voice-worker:")[0];
  assert.match(lint, /if: github.event_name == 'pull_request' \|\| github.event_name == 'merge_group'\s+env:\s+COVERAGE_BASE: \$\{\{ github.event.merge_group.base_sha \|\| 'HEAD\^1' \}\}\s+run: npm run check:coverage/);
});
