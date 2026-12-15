import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkMigrationSql, checkMigrations } from "./migration-guard.mjs";
import { inspectCallers } from "./rpc-compat.mjs";

import assert from "node:assert/strict";
import test from "node:test";

const alter = "alter table public.t add column x int;";
const lock = "set local lock_timeout = '5s';";
const both = lock + "set local statement_timeout to 15000;";
const rules = sql => checkMigrationSql("new.sql", "begin;\n" + sql, new Set(["live"])).map(v => v.rule);

for (const [label, sql] of Object.entries({
  "missing statement timeout": lock + alter,
  "another transaction": both + alter + "commit;begin;" + alter,
  "chained rollback": both + "rollback and chain;" + alter,
  "reset": both + "reset statement_timeout;" + alter,
  "session scope": both.replaceAll("local", "session") + alter,
  "unlimited": both + "set local lock_timeout='0ms';" + alter,
  "constraint rename": "alter table t rename constraint old to changed;",
  "reset all": both + "reset all;" + alter,
  "fake settings": "select $$" + both + "$$;" + alter,
  "savepoint rollback": "savepoint a;" + both + "rollback to a;" + alter,
  "default after first alter": both + alter + "set local lock_timeout=default; alter table t rename to u;",
  "function reset": both + "select set_config('lock_timeout','0',true);" + alter,
})) test("rejects " + label, () => assert.ok(rules(sql).includes("migration-alter-lock-timeout")));

test("SET LOCAL outside a transaction cannot protect DDL", () => {
  assert.deepEqual(checkMigrationSql("new.sql", both + alter).map(v => v.rule), ["migration-alter-lock-timeout"]);
});
test("restores the earlier local values on rollback to a savepoint", () => {
  assert.deepEqual(rules(both + "savepoint a; reset all; rollback to a;" + alter), []);
});
test("fails closed on malformed SQL and nested table alterations", () => {
  assert.deepEqual(rules("alter table x add"), ["migration-syntax"]);
  assert.deepEqual(rules("do $$begin " + alter + " end$$;"), ["migration-alter-lock-timeout"]);
});
test("accepts bounded batches and ignores quoted SQL, comments and unrelated resets", () => {
  const group = "begin;" + both + "reset role; /* reset all; */" + alter + "commit;";
  assert.deepEqual(rules("select $$" + alter + "$$;" + group + group), []);
});
test("deletion exception does not cover a second function", () => {
  const fn = name => "create function " + name + "() returns void language plpgsql as $$ begin perform 1 from public.parents for update; end; $$;";
  assert.deepEqual(rules("-- lock-order: deletion-only\n" + fn("worker") + fn("other")), ["migration-no-parents-for-update"]);
});
test("a note for another function does not authorize a live RPC", () => {
  const fn = name => "create or replace function " + name + "() returns int language sql as $$ select 1 $$;";
  assert.ok(rules("-- compat: other is unchanged\n" + fn("other") + fn("live")).includes("migration-rpc-compat-note"));
});

test("line notes apply to the first and later functions across UTF-8 byte boundaries", () => {
  const fn = "create or replace function live() returns void language plpgsql as $$ begin perform 1 from public.parents for update; end; $$;";
  const notes = "-- compat: café\r\n-- lock-order: deletion-only\r\n";
  const check = sql => checkMigrationSql("new.sql", sql, new Set(["live"])).map(v => v.rule);
  assert.deepEqual(check(notes + fn + "\nselect '🧪';\n" + notes + fn), []);
  const absent = ["migration-no-parents-for-update", "migration-rpc-compat-note"];
  assert.deepEqual(check("/* archived\n" + notes + "*/\n" + fn), absent);
  assert.deepEqual(check(fn.replace("begin", "\n" + notes + "begin")), absent);
});

function deployedRpc(t, name, original) {
  const root = mkdtempSync(join(tmpdir(), "rpc-base-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "supabase/migrations");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src/client.ts"), "client.rpc(\n '" + name + "', {p:3});");
  writeFileSync(join(dir, "20261010010000_original.sql"), original);
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe", env: {
    PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1",
  } });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  rmSync(join(root, "src/client.ts"));
  return sql => {
    writeFileSync(join(dir, "20261214000000_replace.sql"), sql);
    return checkMigrations(root, { migrationSqlEnforceAfter: "20261206235500" }, []).violations.map(v => v.rule);
  };
}

test("removed callers remain protected through deployment, even with a compatibility note", t => {
  const original = "create function public.live(p integer) returns jsonb language sql as $$ select jsonb_build_object('status','ready') $$;";
  const check = deployedRpc(t, "live", original);
  const replacement = "-- compat: same reply\n" + original.replace("create function", "create or replace function");
  assert.deepEqual(check(replacement), []);
  assert.deepEqual(check(replacement.replace("select", "/* return 'bogus' */ select")), []);
  assert.ok(check(replacement.replace("ready", "changed")).includes("migration-rpc-contract"));
  assert.ok(check(replacement.replace("integer", "text")).includes("migration-rpc-contract"));
  assert.ok(check(replacement.replace("returns jsonb", "returns text")).includes("migration-rpc-contract"));
  assert.ok(check("alter function public.live(int) rename to gone;").includes("migration-live-rpc-drop"));
  assert.ok(check("drop function public.live(int);").includes("migration-live-rpc-drop"));
  assert.ok(check(replacement.split("\n")[1]).includes("migration-rpc-compat-note"));
});

test("both delivery success paths must retain receipt even with the same status", t => {
  const sql = readFileSync(new URL("../supabase/migrations/20261102223812_workbook_delivery_receipts.sql", import.meta.url), "utf8");
  const check = deployedRpc(t, "confirm_workbook_delivery", sql);
  const fn = sql.slice(sql.indexOf("create function public.confirm_workbook_delivery"), sql.indexOf("revoke all on function public.confirm_workbook_delivery"));
  const replacement = "-- compat: same receipt\n" + fn.replace("create function", "create or replace function");
  assert.deepEqual(check(replacement), []);
  assert.deepEqual(check(replacement.replace("'status','confirmed','receipt',to_jsonb(r)", "'receipt',to_jsonb(r),'status','confirmed'")), []);
  assert.ok(check(replacement.replace(",'receipt',to_jsonb(r)", "")).includes("migration-rpc-contract"));
  assert.ok(check(replacement.replaceAll("'receipt'", "'record'")).includes("migration-rpc-contract"));
});

test("nested JSON keys stay tied to the reply even with commas inside expressions", t => {
  const original = "create function public.live(p int) returns json language sql as $$ select json_build_object('receipt', json_build_object('id',coalesce(p,1),'tags',array[1,2]),'status','ok') $$;";
  const check = deployedRpc(t, "live", original);
  const replacement = "-- compat: same fields\n" + original.replace("create function", "create or replace function");
  assert.deepEqual(check(replacement.replace("coalesce(p,1)", "p")), []);
  assert.ok(check(replacement.replace("'tags'", "'labels'")).includes("migration-rpc-contract"));
});
test("unmapped dynamic RPC names fail and literal branches are both protected", () => {
  const names = new Set();
  inspectCallers("src/example.ts", "client.rpc(active ? 'a' : 'b');", names);
  assert.deepEqual([...names], ["a", "b"]);
  assert.throws(() => inspectCallers("src/example.ts", "client.rpc(dynamic, args);", names), /explicitly map/);
});
