import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkRepo } from "./repo-guard.mjs";
import { runDatabaseTests, runFixtureGroups } from "./database-tests.mjs";

test("the guard rejects new database tests outside the disposable runner and lost registrations", t => {
  const root = mkdtempSync(join(tmpdir(), "database-tests-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" } });
  const write = (file, data) => writeFileSync(join(root, file), data);
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "supabase/tests"), { recursive: true });
  write("scripts/repo-guard-baseline.json", "{}");
  write("supabase/tests/legacy_hosted.sql", "select 1;");
  write("supabase/tests/active.sql", "select 1;");
  const register = tests => write("scripts/database-tests.json", JSON.stringify(tests));
  const active = { "active.sql": "checkout" };
  register(active);
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const issues = () => checkRepo(root, {}).violations.filter(v => v.rule === "database-test").map(v => v.file);
  assert.deepEqual(issues(), []);
  write("supabase/tests/new.sql", "select 1;");
  assert.deepEqual(issues(), ["supabase/tests/new.sql"]);
  register({ ...active, "new.sql": "first-book" });
  assert.deepEqual(issues(), []);
  register({ "new.sql": "first-book" });
  assert.deepEqual(issues(), ["supabase/tests/active.sql"]);
  rmSync(join(root, "supabase/tests/active.sql"));
  assert.deepEqual(issues(), [], "retiring a test removes its registration and file together");
  write("supabase/tests/active.sql", "select 1;");
  register({ ...active, "new.sql": "unknown" });
  assert.ok(issues().length);
  register({ ...active, "new.sql": "checkout", "missing.sql": "checkout" });
  assert.ok(issues().length);
});

test("the first-book family probe runs against the publisher fixture and propagates SQL failures", async () => {
  const firstBook = { query: async sql => {
    if (sql.includes("exact admitted Book 1 reservation refused")) throw Error("probe failed");
    return { command: "SELECT" };
  } };
  await assert.rejects(runDatabaseTests({ firstBook, only: "workbook_v2_first_book_exact_family.sql" }), /probe failed/);
});

test("independent databases overlap while each shared connection keeps registration order", async () => {
  const started = [];
  const gate = Promise.withResolvers();
  const done = runFixtureGroups({
    "first.sql": "checkout", "other.sql": "first-book", "next.sql": "checkout",
    "a.mjs": "isolated", "b.mjs": "isolated", "last.sql": "first-book",
  }, async name => {
    started.push(name);
    await gate.promise;
  });
  assert.deepEqual(started, ["first.sql", "other.sql", "a.mjs", "b.mjs"]);
  gate.resolve();
  await done;
  assert.deepEqual(started.slice(4), ["next.sql", "last.sql"]);
});

test("errors wait for sibling cleanup and a broken connection runs no further tests", async () => {
  const calls = [];
  const done = runFixtureGroups({ "bad.sql": "checkout", "later.sql": "checkout", "own.mjs": "isolated" }, async name => {
    calls.push(name);
    if (name === "bad.sql") throw Error("checkout failed");
    await new Promise(resolve => setImmediate(resolve));
    calls.push("cleaned up");
    throw Error("isolated failed");
  });
  await assert.rejects(done, error => {
    assert.deepEqual(error.errors.map(e => e.message), ["checkout failed", "isolated failed"]);
    return true;
  });
  assert.deepEqual(calls, ["bad.sql", "own.mjs", "cleaned up"]);
  await assert.rejects(runFixtureGroups({ "unsafe.sql": "isolated" }, assert.fail), /Invalid database test/);
});
