import assert from "node:assert/strict";
import test from "node:test";
import { planFor, runChanged } from "./change-plan.mjs";

function selected(files) {
  const runs = [];
  runChanged({ base: "base", files }, ["--maxWorkers=2"], args => runs.push(args));
  return runs;
}

test("local test selection includes filesystem consumers in isolated and mixed changes", () => {
  const map = "docs/workbook-v2-levels/level-3/topic-map.json";
  const direct = selected([map]);
  assert.equal(direct.length, 2);
  assert.deepEqual(direct[0].slice(3), ["--changed=base", "--maxWorkers=2"]);
  assert.deepEqual(direct[1].slice(3), ["src/lib/admin-curriculum.test.ts", "src/lib/report-wording/wording.test.ts"]);
  for (const path of ["src/lib/other.ts", ".github/workflows/ci.yml"]) {
    const [changed, extra] = selected([path, map, map]);
    assert.deepEqual(changed.slice(3), ["--changed=base", "--maxWorkers=2"]);
    assert.deepEqual(extra, direct[1]);
  }
});

test("voice consumers, skill changes and prose each select their own checks", () => {
  assert.ok(planFor(["src/lib/family-time.ts"]).checks.includes("npm run sandbox -- bash scripts/test-family-zones.sh"));
  const voice = ["--config", "worker/maya-voice/vitest.config.mts"];
  assert.deepEqual(selected(["src/lib/board-protocol.ts"])[1].slice(3), voice);
  assert.deepEqual(selected(["worker/maya-voice/src/agent.ts"])[0].slice(3), voice);
  assert.deepEqual(selected([".agents/skills/new/SKILL.md"]), [["scripts/repo-guard.mjs"]]);
  assert.deepEqual(selected(["docs/notes.md"]), [["scripts/guide-links.mjs"]]);
  assert.deepEqual(selected(["scripts/build.mjs", "src/lib/board-protocol.ts"]).at(-1).slice(3), voice);
  assert.equal(planFor(["unrecognized"]).scope.mode, "full");
  assert.ok(planFor(["src/lib/assessment-v2/engine.ts"]).checks.includes("npm run assessment:bars"));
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
