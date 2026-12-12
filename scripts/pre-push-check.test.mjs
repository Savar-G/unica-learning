import assert from "node:assert/strict";
import test from "node:test";
import { buildChecks, isDeleteOnlyPush, LOCAL_BUDGET_MS, runPrePushChecks, spawnSpec } from "./pre-push-check.mjs";

const ZERO = "0".repeat(40);
const SHA = "a".repeat(40);

test("isDeleteOnlyPush skips pure remote ref deletions and runs on normal pushes", () => {
  assert.equal(isDeleteOnlyPush(""), false);
  assert.equal(isDeleteOnlyPush(`(delete) ${ZERO} refs/heads/site/old ${SHA}\n`), true);
  assert.equal(
    isDeleteOnlyPush(`(delete) ${ZERO} refs/heads/a ${SHA}\n(delete) ${ZERO} refs/heads/b ${SHA}\n`),
    true,
  );
  assert.equal(isDeleteOnlyPush(`refs/heads/site/feat ${SHA} refs/heads/site/feat ${ZERO}\n`), false);
  assert.equal(
    isDeleteOnlyPush(`(delete) ${ZERO} refs/heads/old ${SHA}\nrefs/heads/site/new ${SHA} refs/heads/site/new ${ZERO}\n`),
    false,
  );
});

test("spawnSpec wraps Windows commands with cmd.exe and runs POSIX binaries directly", () => {
  assert.deepEqual(
    spawnSpec({ cmd: "C:\\repo\\node_modules\\.bin\\oxlint.cmd", args: ["src"], platform: "win32", comSpec: "C:\\Windows\\System32\\cmd.exe" }),
    { command: "C:\\Windows\\System32\\cmd.exe", args: ["/d", "/c", "C:\\repo\\node_modules\\.bin\\oxlint.cmd", "src"] },
  );
  assert.deepEqual(
    spawnSpec({ cmd: "/repo/node_modules/.bin/oxlint", args: ["src"], platform: "darwin" }),
    { command: "/repo/node_modules/.bin/oxlint", args: ["src"] },
  );
});

test("buildChecks covers repo-guard, Oxlint, and app, scripts, and voice-worker complete type checks", () => {
  const checks = buildChecks("/tmp/repo");
  assert.deepEqual(checks.map((c) => c.name), ["repo-guard", "shape-fingerprints", "oxlint", "app-typecheck", "scripts-typecheck", "voice-typecheck", "voice-packaging"]);
  assert.deepEqual(checks[0].steps.map((s) => s.args), [["scripts/repo-guard.mjs"]]);
  assert.deepEqual(checks[1].steps.map((s) => s.args), [["scripts/shape-fingerprint-base.mjs"]]);
  assert.deepEqual(checks[2].steps.map((s) => s.args), [["src", "worker/maya-voice/src", "scripts/workbook-worker.ts", "scripts/retention-worker.ts"]]);
  assert.deepEqual(checks[3].steps.map((s) => s.args), [["typegen"], ["--noEmit"]]);
  assert.deepEqual(checks[4].steps.map((s) => s.args), [["-p", "tsconfig.scripts.json"]]);
  assert.deepEqual(checks[5].steps.map((s) => s.args), [["-p", "worker/maya-voice/tsconfig.json"]]);
});

test("runPrePushChecks runs pipelines in parallel, preserves step order, and tracks budget", async () => {
  const order = [];
  let clock = 0;
  const checks = [
    { name: "oxlint", steps: [{ cmd: "oxlint", args: ["src"] }] },
    {
      name: "app-typecheck",
      steps: [
        { cmd: "next", args: ["typegen"] },
        { cmd: "tsgo", args: ["--noEmit"] },
      ],
    },
    { name: "voice-typecheck", steps: [{ cmd: "tsgo", args: ["-p", "worker/maya-voice/tsconfig.json"] }] },
  ];

  const summary = await runPrePushChecks({
    rootDir: "/tmp/repo",
    checks,
    now: () => (clock += 500),
    runStep: async ({ cmd, args }) => {
      order.push(`${cmd} ${args.join(" ")}`);
      return { code: 0, output: "ok" };
    },
  });

  assert.equal(summary.ok, true);
  assert.equal(summary.overBudget, false);
  assert.ok(summary.totalMs <= LOCAL_BUDGET_MS);
  assert.ok(order.indexOf("next typegen") < order.indexOf("tsgo --noEmit"));
  assert.equal(summary.results.length, 3);
});

test("runPrePushChecks stops a failing pipeline and exits non-ok with its output", async () => {
  const ran = [];
  const checks = [
    { name: "oxlint", steps: [{ cmd: "oxlint", args: ["src"] }] },
    {
      name: "app-typecheck",
      steps: [
        { cmd: "next", args: ["typegen"] },
        { cmd: "tsgo", args: ["--noEmit"] },
      ],
    },
  ];

  const summary = await runPrePushChecks({
    rootDir: "/tmp/repo",
    checks,
    runStep: async ({ cmd, args }) => {
      ran.push(cmd);
      if (cmd === "next") return { code: 2, output: "typegen failed" };
      return { code: 0, output: `${cmd} ${args.join(" ")}` };
    },
  });

  assert.equal(summary.ok, false);
  assert.ok(!ran.includes("tsgo"), "tsgo should not run when next typegen fails");
  const failed = summary.results.find((r) => r.name === "app-typecheck");
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 2);
  assert.match(failed.output, /typegen failed/);
});

test("the local gate runs the same worker dependency and packaging checks as CI", () => {
  const check = buildChecks("/tmp/repo").find(entry => entry.name === "voice-packaging");
  assert.deepEqual(check?.steps[0].args, ["run", "--config", "worker/maya-voice/vitest.config.mts", "src/packaging.test.ts"]);
});

test("a local push runs at most two pipelines at once and reports every result in order", async () => {
  const checks = Array.from({ length: 7 }, (_, i) => ({ name: String(i), steps: [{ cmd: String(i) }] }));
  let active = 0, peak = 0;
  const summary = await runPrePushChecks({
    checks,
    runStep: async ({ cmd }) => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return { code: cmd === "1" ? 1 : 0 };
    },
  });
  assert.equal(peak, 2);
  assert.equal(summary.ok, false);
  assert.deepEqual(summary.results.map(r => r.name), checks.map(c => c.name));
});
