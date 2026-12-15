// V8 reports are scoped to the changed modules. Keep the suite list small so
// agents can reproduce the same check without running every related test.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { localBudgetDir, runCheckProcess, withLocalBudget } from "./local-budget.mjs";

const placement = ["src/lib/assessment-v2/placement.test.ts", "src/lib/assessment-v2/facts.test.ts"];
const marking = ["src/lib/assessment-v2-attempt/marking.test.ts", "src/lib/assessment-v2-attempt/generated-marking.test.ts"];
const suites = new Map([
  ["src/lib/assessment-v2-attempt/marking.ts", marking],
  ["src/lib/workbook-v2/bank/pair-response.ts", marking],
  ["src/lib/workbook-v2/bank/test-rows.ts", ["src/lib/workbook-v2/bank/test-rows.test.ts", ...marking]],
  ["src/lib/assessment-v2-attempt/stored-placement.ts", ["src/lib/assessment-v2-attempt/stored-placement.test.ts"]],
  ["src/lib/workbook-v2-publish/workbook-start.ts", ["src/lib/workbook-v2-publish/workbook-start.test.ts"]],
]);

export function testsFor(file) {
  if (/^src\/lib\/assessment-v2\/[\w./-]+\.ts$/.test(file) && !/\.(?:test|fixtures|d)\.ts$/.test(file)) {
    return placement;
  }
  return suites.get(file) ?? [];
}

export function addedLines(diff) {
  const lines = new Set();
  for (const [, start, length = "1"] of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let n = 0; n < Number(length); n++) lines.add(Number(start) + n);
  }
  return lines;
}

function changes() {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd();
  const base = process.env.COVERAGE_BASE || git("merge-base", "origin/main", "HEAD");
  const diff = ["diff", "--no-ext-diff", "--no-renames", "--diff-filter=AMT"];
  const changed = new Map();
  for (const file of git(...diff, "--name-only", "-z", base, "--", "src/lib").split("\0")) {
    if (!testsFor(file).length) continue;
    const lines = addedLines(git(...diff, "-U0", "--inter-hunk-context=0", base, "--", file));
    if (lines.size) changed.set(file, lines);
  }
  for (const file of git("ls-files", "--others", "--exclude-standard", "-z", "src/lib").split("\0")) {
    if (!testsFor(file).length) continue;
    changed.set(file, new Set(readFileSync(file, "utf8").split("\n").map((_, i) => i + 1)));
  }
  return changed;
}

export function gaps(changed, report) {
  const missing = new Set();
  for (const [file, lines] of changed) {
    const entry = report[resolve(file)];
    if (!entry) throw Error("Missing coverage for " + file);
    function check(location, hits) {
      if (!Number.isInteger(hits) || hits < 0) throw Error("Missing counter for " + file);
      if (!hits && lines.has(location.start.line)) missing.add(file + ":" + location.start.line);
    }
    for (const [id, loc] of Object.entries(entry.statementMap)) check(loc, entry.s[id]);
    for (const [id, fn] of Object.entries(entry.fnMap)) check(fn.decl, entry.f[id]);
  }
  return [...missing];
}

export function coverageGroups(changed) {
  // A second edit must never bring in extra tests that hide a gap in the first.
  return Map.groupBy(changed, ([file]) => testsFor(file));
}

async function measure(tests, changed, signal) {
  const files = [...changed.keys()];
  const dir = mkdtempSync(".vitest-local/coverage-");
  try {
    const { code } = await runCheckProcess(process.execPath, [
      "node_modules/vitest/vitest.mjs", "run", ...tests,
      "--maxWorkers=2", "--coverage.enabled", "--coverage.provider=v8", "--coverage.reporter=json",
      "--coverage.reportsDirectory=" + dir, ...files.map(file => "--coverage.include=" + file),
    ], { signal });
    if (code !== 0) throw Error("Coverage tests failed");
    const missed = gaps(changed, JSON.parse(readFileSync(join(dir, "coverage-final.json"), "utf8")));
    if (missed.length) throw Error("Exercise these changed statements or functions in the focused tests\n" + missed.join("\n"));
    console.log("Covered changed statements and functions in " + files.join(", "));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function checkCoverage(changed, signal) {
  if (!changed.size) return console.log("No protected executable files changed.");
  mkdirSync(".vitest-local", { recursive: true });
  for (const [tests, entries] of coverageGroups(changed)) {
    await measure(tests, new Map(entries), signal);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await withLocalBudget(localBudgetDir(process.cwd()), signal => checkCoverage(changes(), signal));
}
