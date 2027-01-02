import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { classifyScope } from "./pr-scope.mjs";
import { RUNS_ALONE } from "./unit-receipts.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const WORKFLOW_PATH = path.join(ROOT, ".github/workflows/ci.yml");
const SUMMARY_SCRIPT = path.join(ROOT, ".github/scripts/engine-summary.mjs");
const CPU_TEST = "src/lib/workbook-v2/checks/book-cpu.test.ts";
const BASH = process.platform === "win32"
  ? path.join(path.dirname(execFileSync("git", ["var", "GIT_SHELL_PATH"], { encoding: "utf8" }).trim()), "bash.exe")
  : "bash";

function runBash(script, env) {
  const result = spawnSync(BASH, ["-e", "-c", script], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  if (result.error) throw result.error;
  assert.ok(result.status === 0 || result.status === 1, result.stderr || `Unexpected shell exit ${result.status}`);
  return result.status;
}

function readWorkflow() {
  return readFileSync(WORKFLOW_PATH, "utf8");
}

function getJobBlock(workflow, name) {
  const jobs = workflow.split(/\n(?=  [a-z-]+:\n)/);
  return jobs.find((j) => j.startsWith(`  ${name}:\n`)) ?? null;
}

function walkTests(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTests(full, out);
    else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      out.push(path.relative(ROOT, full).split(path.sep).join("/"));
    }
  }
  return out.sort();
}

function extractExcludes(line) {
  return [...line.matchAll(/--exclude=(?:'([^']+)'|"([^"]+)"|(\S+))/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

function matchesAny(file, patterns) {
  return patterns.some((pattern) => path.posix.matchesGlob(file, pattern));
}

function extractIndentedRunBlock(jobBlock, stepName) {
  const marker = `- name: ${stepName}\n`;
  const start = jobBlock.indexOf(marker);
  assert.ok(start !== -1, `missing step "${stepName}"`);
  const after = jobBlock.slice(start);
  const runMatch = after.match(/\n(\s+)run: \|\n([\s\S]*)/);
  assert.ok(runMatch, `missing multiline run block in "${stepName}"`);
  const indent = `${runMatch[1]}  `;
  const lines = [];
  for (const line of runMatch[2].split("\n")) {
    if (line.startsWith(indent)) {
      lines.push(line.slice(indent.length));
    } else if (line.trim() === "") {
      lines.push("");
    } else {
      break;
    }
  }
  return lines.join("\n").trim();
}

test("every engine test file is owned by exactly one job in full mode and in affected mode", () => {
  const workflow = readWorkflow();
  const unitJob = getJobBlock(workflow, "unit");
  const prUnitJob = getJobBlock(workflow, "pr-unit");
  const engineJob = getJobBlock(workflow, "engine");
  assert.ok(unitJob && prUnitJob && engineJob, "all test jobs must exist in ci.yml");

  const unitTestLine = unitJob.split("\n").find((l) => l.includes("npm test --"));
  const prUnitTestLine = prUnitJob.split("\n").find((l) => l.includes("npm test --"));
  const engineTestLine = engineJob.split("\n").find((l) => l.includes("npm test --"));
  assert.ok(unitTestLine && prUnitTestLine && engineTestLine);

  const unitExcludes = extractExcludes(unitTestLine);
  const prUnitExcludes = extractExcludes(prUnitTestLine);
  // External (Vitest): CLI file arguments match substrings of paths, so directory filters must end with a slash.
  const engineTarget = engineTestLine.trim().match(/^npm test -- (\S+) --shard="\$ENGINE_SHARD" --exclude=\S+$/)?.[1];
  assert.equal(engineTarget, "src/lib/workbook-v2/");
  assert.deepEqual(extractExcludes(engineTestLine), [CPU_TEST]);
  assert.equal(engineJob.split("\n").filter((line) => line.includes(`npm test -- ${CPU_TEST}`)).length, 1);
  const aloneSteps = engineJob.split(/\n(?=      - )/).filter((step) => step.includes(RUNS_ALONE));
  assert.equal(aloneSteps.length, 1, "one engine step runs the timed book check");
  assert.match(aloneSteps[0], /\n        if: matrix\.shard == 2\n/);
  assert.ok(aloneSteps[0].includes(`\n        run: npx vitest run ${RUNS_ALONE}\n`), "the timed book check runs by itself");
  const inEngineJob = (file) => file.includes(engineTarget) || file === RUNS_ALONE;

  const allTests = [...walkTests(path.join(ROOT, "src")), "src/lib/workbook-v2-tools.test.ts", "src/lib/workbook-v2.test.ts"];
  const engineTests = walkTests(path.join(ROOT, "src/lib/workbook-v2"));
  assert.ok(engineTests.includes(CPU_TEST));
  assert.ok(engineTests.length >= 10, `expected engine test files, got ${engineTests.length}`);

  for (const file of allTests) {
    const owners = [];
    if (!matchesAny(file, unitExcludes)) owners.push("unit");
    if (inEngineJob(file)) owners.push("engine");
    assert.equal(owners.length, 1, `full mode: ${file} must have exactly 1 owner, got ${JSON.stringify(owners)}`);
    if (file.startsWith("src/lib/workbook-v2/")) {
      assert.deepEqual(owners, ["engine"]);
    }
  }

  for (const changedFiles of [
    ["src/lib/workbook-v2/build/build-book.ts"],
    ["src/lib/workbook-v2/build/build-book.ts", "src/components/referral-card.tsx"],
  ]) {
    const scope = classifyScope({ eventName: "pull_request", changedFiles });
    assert.equal(scope.mode, "affected");
    assert.equal(scope.runEngine, true);
    for (const file of engineTests) {
      const owners = [];
      if (scope.runEngine && inEngineJob(file)) owners.push("engine");
      if (scope.runPrUnit && !matchesAny(file, prUnitExcludes)) owners.push("pr-unit");
      assert.deepEqual(owners, ["engine"], `affected mode (${changedFiles.join(", ")}): ${file} must run only in engine`);
    }
  }
});

test("the required test job shell fails when engine is required and does not succeed, or runs when not required", () => {
  const workflow = readWorkflow();
  const testJob = getJobBlock(workflow, "test");
  assert.ok(testJob, "test job must exist");
  assert.match(testJob, /needs: \[[^\]]*\bengine\b[^\]]*\]/, "test job must depend on engine");
  assert.match(testJob, /RUN_ENGINE:\s*\$\{\{\s*needs\.scope\.outputs\.run_engine\s*\}\}/);
  for (const [name, job] of [["ENGINE", "engine"], ["UNIT", "unit"], ["PR_UNIT", "pr-unit"], ["SQL", "sql"], ["LINT", "lint-and-types"], ["VOICE_AND_BARS", "voice-and-bars"]]) {
    assert.equal(testJob.split(`\n          ${name}_RESULT: \${{ needs.${job}.result }}\n`).length, 2, `${name}_RESULT is the result of ${job}`);
  }

  const script = extractIndentedRunBlock(testJob, "Required CI jobs passed");
  const skipped = {
    BUILD_RESULT: "skipped", UNIT_RESULT: "skipped", PR_UNIT_RESULT: "skipped", ENGINE_RESULT: "skipped",
    SQL_RESULT: "skipped", LINT_RESULT: "skipped", VOICE_AND_BARS_RESULT: "skipped",
  };
  const off = {
    RUN_BUILD: "false", RUN_PR_UNIT: "false", RUN_ENGINE: "false", RUN_LINT: "false",
    RUN_ZONES: "false", RUN_REPORT_CHECKOUT: "false", RUN_VOICE: "false", RUN_BARS: "false",
  };
  const affected = {
    MODE: "affected", REASON: "scoped-pr", ...off, ...skipped,
    RUN_PR_UNIT: "true", PR_UNIT_RESULT: "success", RUN_ENGINE: "true", ENGINE_RESULT: "success", RUN_LINT: "true", LINT_RESULT: "success",
  };
  const full = {
    MODE: "full", ...off, ...skipped,
    RUN_ENGINE: "true", RUN_LINT: "true", RUN_ZONES: "true", RUN_REPORT_CHECKOUT: "true", RUN_VOICE: "true", RUN_BARS: "true",
    UNIT_RESULT: "success", ENGINE_RESULT: "success", SQL_RESULT: "success", LINT_RESULT: "success", VOICE_AND_BARS_RESULT: "success",
  };
  const skip = { MODE: "skip", ...off, ...skipped };
  const push = { EVENT: "push", REF: "refs/heads/main" };
  const verified = { ...skip, ...push, MODE: "verified", VERIFIED_RUN: "123", RUN_LINT: "true", LINT_RESULT: "success" };
  const passes = (env) => runBash(script, { SCOPE_RESULT: "success", ...env }) === 0;
  const refuses = (env, override) => assert.equal(passes({ ...env, ...override }), false, `${env.MODE} ${JSON.stringify(override)}`);

  for (const env of [affected, full, skip, verified]) {
    assert.equal(passes(env), true, env.MODE);
    refuses(env, { SCOPE_RESULT: "failure" });
  }

  const jobsAndFlags = [["BUILD_RESULT", ["RUN_BUILD"]], ["PR_UNIT_RESULT", ["RUN_PR_UNIT"]], ["ENGINE_RESULT", ["RUN_ENGINE"]], ["LINT_RESULT", ["RUN_LINT"]],
    ["SQL_RESULT", ["RUN_ZONES", "RUN_REPORT_CHECKOUT"]], ["VOICE_AND_BARS_RESULT", ["RUN_VOICE", "RUN_BARS"]]];
  for (const [result, flags] of jobsAndFlags) {
    const none = { ...affected, ...Object.fromEntries(flags.map((flag) => [flag, "false"])) };
    assert.equal(passes({ ...none, [result]: "skipped" }), true, `${result} not needed`);
    for (const bad of ["success", "failure", "cancelled"]) refuses(none, { [result]: bad });
    for (const flag of flags) {
      assert.equal(passes({ ...none, [flag]: "true", [result]: "success" }), true, `${flag} needs ${result}`);
      for (const bad of ["skipped", "failure", "cancelled"]) refuses(none, { [flag]: "true", [result]: bad });
      for (const value of ["", "tru", "TRUE"]) for (const outcome of ["skipped", "success"]) refuses(none, { [flag]: value, [result]: outcome });
    }
  }
  refuses(affected, { UNIT_RESULT: "success" });

  for (const result of ["UNIT_RESULT", "ENGINE_RESULT", "SQL_RESULT", "LINT_RESULT", "VOICE_AND_BARS_RESULT"]) {
    for (const bad of ["skipped", "failure", "cancelled"]) refuses(full, { [result]: bad });
    refuses(skip, { [result]: "success" });
  }
  for (const flag of ["RUN_ZONES", "RUN_REPORT_CHECKOUT", "RUN_VOICE", "RUN_BARS"]) refuses(full, { [flag]: "false" });

  refuses(full, { ...push });
  assert.equal(passes({ ...full, ...push, RUN_BUILD: "true", BUILD_RESULT: "success" }), true);
  refuses(skip, push);
  refuses(affected, push);
  for (const override of [{ EVENT: "pull_request" }, { REF: "refs/heads/topic" }, { VERIFIED_RUN: "" }, { VERIFIED_RUN: "x" },
    { LINT_RESULT: "failure" }, { RUN_LINT: "false", LINT_RESULT: "skipped" }, { UNIT_RESULT: "failure" }, { BUILD_RESULT: "cancelled" }]) refuses(verified, override);
  refuses(affected, { MODE: "bogus" });
});

test("engine summary reports seconds and 15 s budget, and never fails on slow or missing time", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "unica-engine-summary-"));
  try {
    const runSummary = (name, env) => {
      const summaryFile = path.join(dir, `${name}.md`);
      const res = spawnSync(process.execPath, [SUMMARY_SCRIPT], {
        env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summaryFile, ...env },
        encoding: "utf8",
      });
      assert.equal(res.status, 0, `${name} must exit 0, stderr: ${res.stderr}`);
      return readFileSync(summaryFile, "utf8");
    };

    const fast = runSummary("fast", { DURATION_MS: "5240", TEST_OUTCOME: "success" });
    assert.match(fast, /5\.24 s/);
    assert.match(fast, /15 s/);
    assert.match(fast, /within budget/i);

    const slow = runSummary("slow", { DURATION_MS: "22400", TEST_OUTCOME: "success" });
    assert.match(slow, /22\.40 s/);
    assert.match(slow, /15 s/);
    assert.match(slow, /over budget/i);

    const failed = runSummary("failed", { DURATION_MS: "3100", TEST_OUTCOME: "failure" });
    assert.match(failed, /3\.10 s/);
    assert.match(failed, /15 s/);
    assert.match(failed, /failure/i);

    for (const [label, duration] of [["empty", ""], ["nan", "NaN"], ["negative", "-10"]]) {
      const missing = runSummary(label, { DURATION_MS: duration, TEST_OUTCOME: "skipped" });
      assert.match(missing, /15 s/);
      assert.match(missing, /not recorded/i);
    }

    const workflow = readWorkflow();
    const engineJob = getJobBlock(workflow, "engine");
    assert.ok(engineJob, "engine job must exist");
    assert.match(engineJob, /- name: Report engine test time\n\s+if: \$\{\{ always\(\) \}\}/);

    const testStepScript = extractIndentedRunBlock(engineJob, "Engine tests");
    const outPass = path.join(dir, "out-pass.txt");
    const outFail = path.join(dir, "out-fail.txt");
    writeFileSync(outPass, "");
    writeFileSync(outFail, "");

    const runWithFakeNpm = (shard, exitCode, cpuExit, outFile) => {
      const marker = path.join(dir, `called-${shard}-${exitCode}-${cpuExit}`);
      const script = [
        'npm() { printf "%s\\n" "$*" >> "$MARKER"; if [[ "$3" == "$CPU_TEST" ]]; then return "$CPU_EXIT"; fi; return "$NPM_EXIT"; }',
        '[[ $(type -t npm) == function ]] || exit 99',
        testStepScript,
      ].join("\n");
      const status = runBash(script, { GITHUB_OUTPUT: outFile, ENGINE_SHARD: `${shard}/3`, MARKER: marker, NPM_EXIT: String(exitCode), CPU_TEST, CPU_EXIT: String(cpuExit) });
      const calls = [`test -- src/lib/workbook-v2/ --shard=${shard}/3 --exclude=${CPU_TEST}`];
      if (shard === 3) calls.push(`test -- ${CPU_TEST}`);
      assert.deepEqual(readFileSync(marker, "utf8").trim().split("\n"), calls);
      return status;
    };

    assert.equal(runWithFakeNpm(1, 0, 1, outPass), 0);
    assert.match(readFileSync(outPass, "utf8"), /^duration_ms=\d+$/m);

    assert.equal(runWithFakeNpm(2, 1, 0, outFail), 1);
    assert.match(readFileSync(outFail, "utf8"), /^duration_ms=\d+$/m);
    assert.equal(runWithFakeNpm(3, 0, 0, outPass), 0);
    assert.equal(runWithFakeNpm(3, 1, 0, outFail), 1);
    assert.equal(runWithFakeNpm(3, 0, 1, outFail), 1);
    assert.equal(runWithFakeNpm(3, 1, 1, outFail), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("engine, worked equations and frozen books require pinned Typst before testing", async () => {
  const workflow = readWorkflow();
  const engineJob = getJobBlock(workflow, "engine");
  const unitJob = getJobBlock(workflow, "unit");
  const prUnitJob = getJobBlock(workflow, "pr-unit");
  assert.ok(engineJob && unitJob && prUnitJob);

  const installIndex = engineJob.indexOf("run: npm run typst:install");
  assert.ok(installIndex > engineJob.indexOf("npm ci"), "engine must install Typst after npm ci");
  assert.ok(installIndex < engineJob.indexOf("npm test -- src/lib/workbook-v2/"), "engine must install Typst before tests");
  const installStep = engineJob.slice(engineJob.indexOf("- name: Install the pinned Typst"), engineJob.indexOf("- name:", installIndex));
  assert.equal(installStep.includes("continue-on-error"), false, "Typst install in engine must be required (no continue-on-error)");

  const { PINNED_SHARD_FILES } = await import("./unit-shards.mjs");
  const owner = PINNED_SHARD_FILES["src/lib/workbook-v2-publish/linear-working.test.ts"];
  assert.equal(owner, 2);
  assert.equal(PINNED_SHARD_FILES["src/lib/workbook-v2-bank/freeze-book.test.ts"], owner);
  const install = unitJob.slice(unitJob.indexOf("- name: Install the pinned Typst"), unitJob.indexOf("npm test --"));
  assert.ok(install.includes(`if: matrix.shard == ${owner}\n`));
  assert.match(install, /npm run typst:install\s+echo "WORKBOOK_V2_REQUIRE_TYPST=1" >> "\$GITHUB_ENV"/);
  assert.doesNotMatch(install, /continue-on-error/);
  assert.equal(prUnitJob.includes("typst:install"), false, "pr-unit must not install Typst");
});

test("full, affected and dynamically selected unit tests all default to 60 seconds", () => {
  const workflow = readWorkflow();
  for (const [job, count] of [["unit", 1], ["pr-unit", 2]]) {
    const commands = getJobBlock(workflow, job).split("\n").filter((line) => line.includes("npm test --"));
    assert.equal(commands.length, count, job);
    for (const command of commands) {
      assert.match(command, /\s--testTimeout=60000(?:\s|$)/);
    }
  }
});

test("pr-unit excludes engine tests and passes with no tests", () => {
  const workflow = readWorkflow();
  const prUnitJob = getJobBlock(workflow, "pr-unit");
  assert.ok(prUnitJob);
  const line = prUnitJob.split("\n").find((l) => l.includes("--changed="));
  assert.ok(line, "pr-unit must run vitest --changed");
  assert.ok(extractExcludes(line).includes("src/lib/workbook-v2/**"), "pr-unit must exclude src/lib/workbook-v2/**");
  assert.ok(line.includes("--passWithNoTests"), "pr-unit must include --passWithNoTests");
});

test("engine job uses a dedicated tsconfig, runs fast without Chromium or DB, and checks guardrails", () => {
  const tsconfig = JSON.parse(readFileSync(path.join(ROOT, "tsconfig.engine.json"), "utf8"));
  assert.equal(tsconfig.extends, "./tsconfig.json");
  assert.ok(tsconfig.include.includes("src/lib/workbook-v2/**/*.ts"));

  const workflow = readWorkflow();
  const engineJob = getJobBlock(workflow, "engine");
  assert.ok(engineJob);
  assert.match(engineJob, /runs-on: ubuntu-24\.04/);
  assert.match(engineJob, /strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}shard: \[1, 2, 3\]\n/);
  assert.match(engineJob, /ENGINE_SHARD: \$\{\{ matrix\.shard \}\}\/3/);
  const tests = engineJob.split("\n      - ").find(step => step.includes("id: engine_tests\n"));
  assert.match(tests, /exit "\$status"\n {8}timeout-minutes: 4(?:\n|$)/, "Engine tests must finish within four minutes");
  for (const step of ["Architectural guardrails", "Engine type check", "Committed bug fixtures (with pinned Typst)", "Workbook scan conformance"]) {
    assert.ok(engineJob.includes(`- name: ${step}\n        if: matrix.shard == 1\n`), `${step} must run once`);
  }
  assert.equal(engineJob.includes("services:"), false, "engine needs no database");
  assert.equal(engineJob.includes("chromium"), false, "engine must not unpack Chromium");
  assert.match(engineJob, /fetch-depth: 1/);
  assert.match(engineJob, /cache: npm/);
  assert.match(engineJob, /run: npm run check:guard/);
  assert.match(engineJob, /run: npm run engine:typecheck/);

  const lintJob = getJobBlock(workflow, "lint-and-types");
  assert.ok(lintJob.includes("node --test .github/scripts/*.test.mjs scripts/*.test.mjs"), "lint-and-types must run engine-ci.test.mjs");
});

test("migration checks cover the whole push and compare PR merges with their first parent", () => {
  const lint = getJobBlock(readWorkflow(), "lint-and-types");
  assert.ok(lint.includes("fetch-depth: ${{ github.event_name == 'push' && github.event.commits[1].id && '0' || '2' }}"));
  assert.ok(lint.includes("MIGRATION_BASE: ${{ github.event_name == 'push' && github.event.before || 'HEAD^1' }}"));
});

test("CI job timeout-minutes ceilings never increase without an explicit budget review", () => {
  const workflow = readWorkflow();
  const ceilings = {
    scope: 3,
    unit: 12,
    "pr-unit": 12,
    engine: 8,
    sql: 8,
    "lint-and-types": 8,
    "staged-build": 12,
    "voice-and-bars": 8,
    "parent-journey": 6,
    test: 3,
  };
  for (const [jobName, maxMinutes] of Object.entries(ceilings)) {
    const block = getJobBlock(workflow, jobName);
    assert.ok(block, `CI job ${jobName} must exist`);
    const match = block.match(/^    timeout-minutes:\s*(\d+)\s*$/m);
    assert.ok(match, `CI job ${jobName} must declare job-level timeout-minutes`);
    assert.ok(
      Number(match[1]) <= maxMinutes,
      `CI job ${jobName} timeout-minutes (${match[1]}) exceeds ceiling ${maxMinutes}`,
    );
  }
});

test("the jobs that hold several checks run each one under its own flag, with no weaker settings", () => {
  const workflow = readWorkflow();
  const steps = (job) => getJobBlock(workflow, job).split(/\n {6}- /).slice(1);
  const guarded = (job, command, condition) => {
    const step = steps(job).find((text) => text.includes(command));
    assert.ok(step, `${job} must run ${command}`);
    assert.ok(step.includes(`\n        if: ${condition}\n`), `${command} must run when ${condition}`);
    return step;
  };
  guarded("sql", "npm run test:family-zones", "needs.scope.outputs.run_family_zones == 'true'");
  guarded("sql", "generate-family-zones.mjs --check", "needs.scope.outputs.run_family_zones == 'true'");
  const checkout = guarded("sql", "npm run test:report-checkout", "needs.scope.outputs.run_report_checkout == 'true'");
  assert.match(checkout, /^        timeout-minutes: [12]$/m, "checkout database tests must finish within two minutes");
  guarded("sql", "workbook_v2_completed_retry.sh", "needs.scope.outputs.mode == 'full'");
  for (const command of ["npm run check:guard", "npx oxlint worker/maya-voice/src", "npm run voice:typecheck", "npm run voice:test"]) {
    guarded("voice-and-bars", command, "needs.scope.outputs.run_voice_worker == 'true'");
  }
  guarded("voice-and-bars", "npm run assessment:bars\n", "needs.scope.outputs.run_assessment_bars == 'true'");
  for (const job of ["sql", "voice-and-bars"]) {
    for (const weaker of ["continue-on-error", "--children", "--seeds", "--fuzz", "|| true", "matrix:"]) {
      assert.equal(getJobBlock(workflow, job).includes(weaker), false, `${job} must not use ${weaker}`);
    }
  }
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["assessment:bars"], "node scripts/assessment-bars.mjs");
});

test("the parent-journey pilot is advisory, runs for main and by hand but not for pull requests, and keeps small failure-only evidence for three days", () => {
  const workflow = readWorkflow();
  const job = getJobBlock(workflow, "parent-journey");
  assert.ok(job, "parent-journey job must exist");
  assert.match(job, /\n {4}if: github\.event_name != 'pull_request'\n/);
  assert.match(job, /timeout-minutes: 6\n/);
  assert.match(job, /runs-on: ubuntu-24\.04\n/);
  assert.doesNotMatch(getJobBlock(workflow, "test"), /parent-journey/);
  const upload = job.slice(job.indexOf("- name: Upload failure evidence"));
  assert.match(upload, /if: failure\(\)\n/);
  assert.match(upload, /retention-days: 3\n/);
  assert.match(upload, /include-hidden-files: true\n/, "the .parent-journey folder is uploaded");
  const trim = job.slice(job.indexOf("- name: Keep failure evidence under 5 MiB"), job.indexOf("- name: Upload failure evidence"));
  assert.match(trim, /if: failure\(\)\n/);
  assert.match(trim, /-gt 5242880/, "failure evidence stays under 5 MiB");
  assert.match(job, /run: node scripts\/parent-journey\/run\.mjs build\n/);
  assert.match(job, /run: node scripts\/parent-journey\/run\.mjs journey\n/);
  assert.match(job, /sha256sum -c -/);
  for (const weaker of ["continue-on-error", "|| true", "--retry=", "retry:"]) assert.equal(job.includes(weaker), false, `parent-journey must not use ${weaker}`);
});
