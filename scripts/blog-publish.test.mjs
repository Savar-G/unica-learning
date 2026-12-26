import assert from "node:assert/strict";
import test from "node:test";
import { EXIT, publish, testState } from "./blog-publish.mjs";

const HEAD = "a".repeat(40);
const BRANCH = "claude/blog-sylvan-learning-cost-bc";
const check = (id, status, conclusion = null, slug = "github-actions") => ({ id, name: "test", app: { slug }, status, conclusion });

function github({ pulls = [], checks = [[]], run, jobs, pull = {}, mergeable = [true], onMerge = () => ({ merged: true }) } = {}) {
  const calls = [];
  const logs = [];
  let poll = 0;
  const open = { number: 7, state: "open", merged: false, html_url: "https://github.test/pull/7", head: { sha: HEAD }, ...pull };
  const api = (method, path, input) => {
    calls.push([method, path, input]);
    if (method === "GET" && path.startsWith("pulls?")) return pulls;
    if (method === "POST" && path === "pulls") return open;
    if (method === "GET" && path === "pulls/7") return { mergeable: mergeable.length > 1 ? mergeable.shift() : mergeable[0], ...open };
    if (method === "GET" && path.startsWith(`commits/${HEAD}/check-runs`)) return { check_runs: checks[Math.min(poll++, checks.length - 1)] };
    if (method === "PUT" && path === "pulls/7/merge") return onMerge();
    if (method === "DELETE") throw new Error("403 branch deletion is blocked");
    if (path.startsWith("actions/runs?")) return { workflow_runs: run ? [run] : [] };
    if (path.startsWith("actions/runs/9/jobs")) {
      return { jobs: jobs ?? [
        { id: 1, name: "unit (1/8)", conclusion: "failure", steps: [{ name: "Unit tests", conclusion: "failure" }] },
        { id: 2, name: "engine", conclusion: "success", steps: [] },
        { id: 3, name: "test", conclusion: "failure", steps: [] },
      ] };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const go = (more = {}) => publish({ branch: BRANCH, head: HEAD, title: "Blog: post", body: "", api, prepare: () => calls.push(["prepare", ""]), log: (line) => logs.push(line), sleep: async () => {}, waitMs: 60_000, ...more });
  return { calls, logs, go, wrote: (method) => calls.filter((call) => call[0] === method) };
}

test("a post opens one pull request and merges the tested commit only after test passes", async () => {
  const hub = github({ checks: [[], [check(1, "in_progress")], [check(1, "completed", "success")]] });
  assert.equal(await hub.go(), EXIT.published);
  assert.deepEqual(hub.wrote("POST")[0][2], { title: "Blog: post", body: "", head: BRANCH, base: "main" });
  assert.deepEqual(hub.wrote("PUT"), [["PUT", "pulls/7/merge", { sha: HEAD, merge_method: "merge" }]]);
  assert.equal(hub.calls.filter((call) => call[1].includes("check-runs")).length, 3);
});

test("a failed check names the failed job and never merges", async () => {
  const hub = github({ checks: [[check(1, "completed", "failure")]], run: { id: 9, name: "CI", status: "completed", html_url: "https://github.test/run/9" } });
  assert.equal(await hub.go(), EXIT.failed);
  assert.deepEqual(hub.wrote("PUT"), []);
  assert.match(hub.logs.join("\n"), /unit \(1\/8\) \(failure\): Unit tests/);
  assert.doesNotMatch(hub.logs.join("\n"), /- (engine|test) /);

  const only = github({ checks: [[check(1, "completed", "failure")]], run: { id: 9, name: "CI", status: "completed" }, jobs: [{ id: 3, name: "test", conclusion: "failure", steps: [] }] });
  await only.go();
  assert.match(only.logs.join("\n"), /- test \(failure\)/);
});

test("a second attempt that is still running is not reported as the old failure", async () => {
  const hub = github({ checks: [[check(1, "completed", "failure")]], run: { id: 9, name: "CI", status: "in_progress" } });
  assert.equal(await hub.go(), EXIT.waiting);
  assert.deepEqual(hub.wrote("PUT"), []);
});

test("a later run reuses the open pull request, and a merged post is not published twice", async () => {
  const open = { number: 7, state: "open", merged_at: null, head: { sha: HEAD }, html_url: "https://github.test/pull/7" };
  const waiting = github({ pulls: [open] });
  assert.equal(await waiting.go(), EXIT.waiting);
  assert.deepEqual(waiting.wrote("POST"), []);

  const done = github({ pulls: [{ ...open, state: "closed", merged_at: "2026-12-27T18:00:00Z" }] });
  assert.equal(await done.go(), EXIT.published);
  assert.equal(done.calls.length, 1, "a merged post needs no branch on GitHub and no guard");
});

test("a conflict, a closed pull request, an untested head and a refused merge do not publish", async () => {
  const passed = [[check(1, "completed", "success")]];
  const conflict = github({ checks: passed, pull: { mergeable: false } });
  assert.equal(await conflict.go(), EXIT.conflict);
  assert.deepEqual(conflict.wrote("PUT"), []);

  const closed = github({ checks: passed, pull: { state: "closed" } });
  await assert.rejects(closed.go(), /someone closed/);

  const rejected = github({ checks: passed, pulls: [{ state: "closed", merged_at: null, head: { sha: HEAD }, html_url: "https://github.test/pull/7" }] });
  await assert.rejects(rejected.go(), /someone closed/);
  assert.equal(rejected.calls.length, 1, "a rejected post is never pushed again, even when its branch is gone");

  const unknown = github({ checks: passed, mergeable: [null, null, false] });
  assert.equal(await unknown.go(), EXIT.conflict);
  assert.deepEqual(unknown.wrote("PUT"), []);

  const moved = github({ checks: passed, pull: { head: { sha: "b".repeat(40) } } });
  assert.equal(await moved.go(), EXIT.waiting);
  assert.deepEqual(moved.wrote("PUT"), []);

  const refused = github({ checks: passed, onMerge: () => { throw new Error("405 not allowed"); } });
  await assert.rejects(refused.go(), /405/);
  assert.doesNotMatch(refused.logs.join("\n"), /PUBLISHED/);
});

test("only the newest GitHub Actions test check counts", () => {
  assert.equal(testState([check(2, "completed", "success"), check(1, "completed", "failure")]), "passed");
  assert.equal(testState([check(1, "completed", "success"), check(2, "queued")]), "pending");
  assert.equal(testState([check(1, "completed", "success", "another-app")]), "pending");
});

test("a branch that is not a blog branch is refused before GitHub is called", async () => {
  const hub = github();
  await assert.rejects(hub.go({ branch: "site/new-page" }), /not a claude\/blog/);
  assert.deepEqual(hub.calls, []);
});
