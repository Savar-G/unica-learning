import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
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

test("stopping the wrapper drains both checks before releasing the queue", {
  skip: process.platform === "win32", timeout: 10000,
}, async t => {
  const { readFileSync } = await import("node:fs");
  const { createInterface } = await import("node:readline");
  const dir = temporary(t);
  const log = join(dir, "steps");
  // Simulate a check that needs time to shut down. Report readiness through
  // a separate file because the real push runner captures child output.
  const step = cleanupMs => `
    const { appendFileSync } = require("node:fs");
    const mark = event => appendFileSync(${JSON.stringify(log)}, event + "\\n");
    const timeout = setTimeout(() => { mark("orphan"); process.exit(1); }, 3000);
    process.once("SIGTERM", () => {
      clearTimeout(timeout);
      setTimeout(() => { mark("drained"); process.exit(0); }, ${cleanupMs});
    });
    mark("ready");`;
  // One lane has a worker whose parent exits first. Its output is independent
  // of the parent pipes, so waiting for the parent's close alone is insufficient.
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
