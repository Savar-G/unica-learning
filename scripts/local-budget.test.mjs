import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifiedRun } from "./check-receipt.mjs";
import { waitingLine, withLocalBudget } from "./local-budget.mjs";
import { runPrePushChecks } from "./pre-push-check.mjs";

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "local-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("four overlapping checks share two lanes without dropping steps", async t => {
  const budgetDir = temporary(t);
  let active = 0, peak = 0, steps = 0;
  async function runStep() {
    steps++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return { code: 0 };
  }
  const summaries = await Promise.all(Array.from({ length: 4 }, () =>
    runPrePushChecks({ rootDir: process.cwd(), runStep, budgetDir })));
  assert.equal(peak, 2);
  assert.equal(steps, 32);
  assert.ok(summaries.every(s => s.ok));
});

test("a separate process queues behind the owner and an interrupted owner frees the budget", { timeout: 10000 }, async t => {
  const dir = temporary(t);
  const url = new URL("./local-budget.mjs", import.meta.url).href;
  function launch(hold) {
    const src = `import { withLocalBudget } from ${JSON.stringify(url)};
      await withLocalBudget(process.argv[1], async () => {
        console.log("acquired");
        if (${hold}) await new Promise(resolve => setTimeout(resolve, 15000));
      });`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", src, dir]);
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
    return child;
  }
  const owner = launch(true);
  assert.match(String((await once(owner.stdout, "data"))[0]), /acquired/);
  const next = launch(false);
  const output = once(next.stdout, "data");
  const done = once(next, "exit");
  let errors = "";
  for await (const chunk of next.stderr) {
    errors += chunk;
    if (errors.includes("Waiting")) break;
  }
  assert.match(errors, /Waiting/);
  owner.kill("SIGKILL");
  assert.match(String((await output)[0]), /acquired/);
  assert.equal((await done)[0], 0);
});

test("commands with nothing to run finish while another worktree holds the budget", { timeout: 60000 }, async t => {
  const root = temporary(t);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "node_modules/.package-lock.json"), "{}");
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  await verifiedRun({ root, run: async () => ({ ok: true }), env: {} });

  const env = { ...process.env };
  for (const name of ["CI", "GITHUB_ACTIONS", "MIGRATION_BASE", "EVENT_BEFORE", "NODE_OPTIONS", "COVERAGE_BASE"]) delete env[name];
  const node = args => spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8", timeout: 20000 });
  const script = name => fileURLToPath(new URL(name, import.meta.url));
  const push = `import { runPrePushChecks } from ${JSON.stringify(new URL("./pre-push-check.mjs", import.meta.url).href)};
    const [rootDir, budgetDir, stdin] = process.argv.slice(1);
    console.log(await runPrePushChecks({ rootDir, budgetDir, stdin }));`;
  const head = git("rev-parse", "HEAD");
  await withLocalBudget(join(root, ".git"), () => {
    const coverage = node([script("./changed-coverage.mjs")]);
    assert.equal(coverage.stdout.trim(), "No protected executable files changed.", coverage.stderr);
    const tests = node([script("./change-plan.mjs"), "--run"]);
    assert.equal(tests.status, 0, tests.stderr);
    const reused = node(["--input-type=module", "-e", push, root, join(root, ".git"), `refs/heads/main ${head} refs/heads/main ${"0".repeat(40)}\n`]);
    assert.equal(reused.stdout.trim(), "null", reused.stderr);
  });
});

test("the waiting line names the worktree that holds the lock and for how long", t => {
  const dir = temporary(t);
  const file = join(dir, "local-checks-owner.json");
  assert.match(waitingLine(file), /in another worktree\. .*do not start a second one/);
  writeFileSync(file, JSON.stringify({ dir: "scan-fix", since: 1_000 }));
  assert.match(waitingLine(file, 181_000), /in scan-fix \(running for 3 min\)/);
});

test("stopping the wrapper drains both checks before releasing the queue", {
  skip: process.platform === "win32", timeout: 10000,
}, async t => {
  const { readFileSync } = await import("node:fs");
  const { createInterface } = await import("node:readline");
  const dir = temporary(t);
  const log = join(dir, "steps");
  const step = cleanupMs => `
    const { appendFileSync } = require("node:fs");
    const mark = event => appendFileSync(${JSON.stringify(log)}, event + "\\n");
    const timeout = setTimeout(() => { mark("orphan"); process.exit(1); }, 3000);
    process.once("SIGTERM", () => {
      clearTimeout(timeout);
      setTimeout(() => { mark("drained"); process.exit(0); }, ${cleanupMs});
    });
    mark("ready");`;
  const nested = `require("node:child_process").spawn(process.execPath,
    ["-e", ${JSON.stringify(step(400))}], {stdio: "ignore"});`;
  const runner = new URL("./pre-push-check.mjs", import.meta.url).href;
  const wrapper = spawn(process.execPath, ["--input-type=module", "-e", `
    import { runPrePushChecks } from ${JSON.stringify(runner)};
    import { readFileSync } from "node:fs";
    const timer = setInterval(() => {
      try {
        if (readFileSync(${JSON.stringify(log)}, "utf8") === "ready\\nready\\n") {
          clearInterval(timer);
          console.log("ready");
        }
      } catch {}
    }, 10);
    const checks = ${JSON.stringify([step(100), nested, step(100)])}.map((source, name) =>
      ({name, steps: [{cmd: process.execPath, args: ["-e", source]}]}));
    const result = await runPrePushChecks({rootDir: process.cwd(), budgetDir: process.argv[1], checks});
    if (!result.ok) process.exitCode = 1;
  `, dir]);
  t.after(() => { if (wrapper.exitCode === null && !wrapper.signalCode) wrapper.kill(); });
  const done = once(wrapper, "exit");
  const lines = createInterface({input: wrapper.stdout});
  assert.equal((await once(lines, "line"))[0], "ready");
  wrapper.kill("SIGTERM");
  const { withLocalBudget } = await import("./local-budget.mjs");
  const observed = await withLocalBudget(dir, () => readFileSync(log, "utf8"));
  assert.notEqual((await done)[0], 0);
  assert.equal(observed, "ready\nready\ndrained\ndrained\n");
});
