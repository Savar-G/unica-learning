import assert from "node:assert/strict";
import test from "node:test";
import { overruns } from "./ci-budgets.mjs";

const at = seconds => new Date(seconds * 1000).toISOString();
const step = (name, from, to) => ({ name, started_at: at(from), completed_at: at(to), conclusion: "success" });
const job = {
  id: 1, name: "unit (1/8)", created_at: at(0), started_at: at(4), completed_at: at(38),
  steps: [step("Set up job", 4, 5), step("Run npm ci", 5, 18), step("Run npm test", 18, 37)],
};
const measure = (...jobs) => overruns({ total_count: jobs.length, jobs });

test("uses the first work step, includes cleanup and reports every boundary violation", () => {
  assert.deepEqual(measure(job), []);
  const over = {
    ...job, created_at: at(-1), completed_at: at(59),
    steps: [step("Run npm ci", 4, 19), step("Full lint (ESLint)", 19, 20),
      step("Format", 20, 21), step("App type check", 21, 26), step("Run npm test", 26, 56)],
  };
  assert.deepEqual(measure(over).map(message => message.split(" / ")[1].split(" ")[0]),
    ["wait", "total", "setup", "lint", "format", "typecheck", "tests"]);
  assert.equal(measure({ ...job, completed_at: at(39) }).length, 1);
});

test("counts multiple test commands together and ignores only skipped steps", () => {
  const steps = [step("Run affected unit tests", 6, 26), step("Run dynamically-referenced consumer tests", 26, 36)];
  assert.match(measure({ ...job, steps })[0], /tests took 30s/);
  assert.deepEqual(measure({ ...job, steps: [steps[0], { ...steps[1], conclusion: "skipped" }] }), []);
});

test("missing data cannot turn green, even if the workflow is waiting for a runner", () => {
  assert.throws(() => overruns({ total_count: 2, jobs: [job] }), /truncated/);
  assert.throws(() => measure(job, job), /duplicate/);
  assert.throws(() => measure(), /Missing/);
  assert.match(measure({ ...job, started_at: null })[0], /invalid/);
  assert.match(measure({ ...job, steps: [] })[0], /invalid/);
  assert.deepEqual(measure(job, { id: 2, conclusion: "skipped" }), []);
});

test("the live gate accounts for its own elapsed time and never exempts a running producer", () => {
  const live = { ...job, name: "test", status: "in_progress", completed_at: null };
  assert.deepEqual(overruns({ total_count: 1, jobs: [live] }, 38_000), []);
  assert.match(overruns({ total_count: 1, jobs: [live] }, 39_000)[0], /elapsed/);
  assert.match(measure({ ...live, name: "unit (1/8)" })[0], /has not finished/);
});
