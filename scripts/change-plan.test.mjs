import assert from "node:assert/strict";
import test from "node:test";
import { failedTests, focusedTests, planFor, runChanged } from "./change-plan.mjs";

async function selected(files) {
  const runs = [];
  await runChanged({ base: "base", files }, ["--maxWorkers=2"], args => runs.push(args), () => ["src/lib/other.test.ts"]);
  return runs;
}

test("local test selection includes filesystem consumers in isolated and mixed changes", async () => {
  const map = "docs/workbook-v2-levels/level-3/topic-map.json";
  const direct = await selected([map]);
  assert.equal(direct.length, 2);
  assert.deepEqual(direct[0].slice(3), ["src/lib/other.test.ts", "--maxWorkers=2"]);
  assert.deepEqual(direct[1].slice(3), ["src/lib/admin-curriculum.test.ts", "src/lib/report-wording/wording.test.ts"]);
  for (const path of ["src/lib/other.ts", ".github/workflows/ci.yml"]) {
    const [changed, extra] = await selected([path, map, map]);
    assert.deepEqual(changed.slice(3), ["src/lib/other.test.ts", "--maxWorkers=2"]);
    assert.deepEqual(extra, direct[1]);
  }
});

test("voice consumers, skill changes and prose each select their own checks", async () => {
  assert.ok(planFor(["src/lib/family-time.ts"]).hosted.runFamilyZones);
  const voice = ["--config", "worker/maya-voice/vitest.config.mts"];
  assert.deepEqual((await selected(["src/lib/board-protocol.ts"]))[1].slice(3), voice);
  assert.deepEqual((await selected(["worker/maya-voice/src/agent.ts"]))[0].slice(3), voice);
  assert.deepEqual(await selected([".agents/skills/new/SKILL.md"]), [["scripts/repo-guard.mjs"]]);
  assert.deepEqual(await selected(["docs/notes.md"]), [["scripts/guide-links.mjs"]]);
  assert.deepEqual((await selected(["scripts/build.mjs", "src/lib/board-protocol.ts"])).at(-1).slice(3), voice);
  assert.equal(planFor(["unrecognized"]).scope.mode, "full");
  assert.ok(planFor(["src/lib/assessment-v2/engine.ts"]).hosted.runAssessmentBars);
});

test("the plan names the same focused coverage check as the PR workflow", () => {
  assert.ok(planFor(["src/lib/assessment-v2-attempt/marking.ts"]).checks.includes("npm run check:coverage"));
  assert.ok(!planFor(["src/lib/assessment-v2-attempt/marking.test.ts"]).checks.includes("npm run check:coverage"));
});

test("a fresh repository without the base branch gets an actionable error", async t => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const cwd = mkdtempSync(join(tmpdir(), "no-base-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [join(process.cwd(), "scripts/change-plan.mjs")], { cwd, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /git fetch origin main/);
  assert.doesNotMatch(result.stderr, /at (?:changes|execFileSync)/);
});

test("a configuration edit never starts a local full suite or a production build", async () => {
  const files = ["vitest.config.mts", ".github/workflows/ci.yml", "package.json"];
  assert.deepEqual(planFor(files).checks, ["npm run check:fast", "npm run test:changed"]);
  assert.deepEqual(await selected(files), []);
});

test("local app and voice tests default to two workers and GitHub keeps its own settings", async () => {
  const { resolveConfig } = await import("vitest/node");
  const old = process.env.GITHUB_ACTIONS;
  try {
    for (const config of ["vitest.config.mts", "worker/maya-voice/vitest.config.mts"]) {
      delete process.env.GITHUB_ACTIONS;
      assert.equal((await resolveConfig({ config, watch: false })).vitestConfig.maxWorkers, 2);
      process.env.GITHUB_ACTIONS = "true";
      assert.equal((await resolveConfig({ config, watch: false })).vitestConfig.maxWorkers, undefined);
    }
  } finally {
    if (old === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = old;
  }
});

test("large diffs prioritize changed tests and sibling tests, and tooling runs with bounded concurrency", async () => {
  const related = Array.from({ length: 100 }, (_, i) => `src/lib/case-${i}.test.ts`);
  const chosen = focusedTests(["src/lib/case-98.ts", "src/lib/case-99.test.ts"], related);
  assert.equal(chosen.length, 12);
  assert.deepEqual(chosen.slice(0, 2), related.slice(-2).reverse());
  assert.deepEqual(await selected(["scripts/change-plan.mjs", "scripts/change-plan.test.mjs"]), [
    ["--test", "--test-concurrency=2", "scripts/change-plan.test.mjs"],
  ]);
});

test("a broad edit puts recent failures and direct imports ahead of cheap indirect tests", () => {
  const cheap = Array.from({ length: 15 }, (_, i) => "src/lib/cheap-" + i + ".test.ts");
  const failed = "src/lib/yesterday.test.ts";
  const direct = "src/app/results/summary.test.ts";
  const dynamic = "src/lib/other/retry.test.ts";
  const related = [...cheap, failed, direct, dynamic];
  const chosen = focusedTests(["src/lib/work/index.ts"], related, {
    failed: new Set([failed, "src/lib/unrelated.test.ts"]),
    timings: { [cheap[14]]: 1, [direct]: 4, [dynamic]: 10, [failed]: 9000 },
    read: file => file === direct ? "import { plan } from '@/lib/work'" :
      file === dynamic ? "await import('../work/index.js')" : "",
  });
  assert.deepEqual(chosen.slice(0, 4), [failed, direct, dynamic, cheap[14]]);
  assert.equal(chosen.length, 12);
});

test("the cap holds even if more than twelve tests are edited", () => {
  const files = Array.from({ length: 15 }, (_, i) => "src/lib/edit-" + i + ".test.ts");
  const chosen = focusedTests(files, files, { failed: new Set([files[9]]), timings: {} });
  assert.equal(chosen.length, 12);
  assert.equal(chosen[0], files[9]);
});

test("last failures are optional, localized to this Vitest cache and normalized for Windows", async t => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "last-failed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(failedTests(dir).size, 0);
  const cache = join(dir, "project");
  mkdirSync(cache);
  const results = join(cache, "results.json");
  writeFileSync(results, "incomplete");
  assert.equal(failedTests(dir).size, 0);
  writeFileSync(results, JSON.stringify({ results: [
    [":src\\lib\\broken.test.ts", { failed: true }],
    [":src/lib/fixed.test.ts", { failed: false }],
  ] }));
  assert.deepEqual([...failedTests(dir)], ["src/lib/broken.test.ts"]);
});
