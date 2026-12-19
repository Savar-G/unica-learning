import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkRepo } from "./repo-guard.mjs";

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
  const { runDatabaseTests } = await import("./database-tests.mjs");
  const firstBook = { query: async sql => {
    if (sql.includes("exact admitted Book 1 reservation refused")) throw Error("probe failed");
    return { command: "SELECT" };
  } };
  await assert.rejects(runDatabaseTests({ firstBook, only: "workbook_v2_first_book_exact_family.sql" }), /probe failed/);
});
