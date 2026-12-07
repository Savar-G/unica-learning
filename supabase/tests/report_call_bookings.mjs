// PG_BIN=/path/to/postgresql/bin node supabase/tests/report_call_bookings.mjs
// A temporary Unix-socket-only cluster. Load the real table DDL needed by the ledger, through R2, then apply the core and booking migrations.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { Client } from "pg";
import { REPORT_EVENTS } from "../../src/lib/report-events.ts";

const dir = mkdtempSync("/tmp/uni377-pg-");
const data = path.join(dir, "data");
const bin = process.env.PG_BIN ?? "/opt/homebrew/bin";
const db = new Client({ host: dir, port: 5432, database: "postgres", user: "fixture_owner" });
const peer = new Client({ host: dir, port: 5432, database: "postgres", user: "fixture_owner" });
const pg = (cmd, args) => {
  const result = spawnSync(path.join(bin, cmd), args, { encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
};
const migration = (name) => readFileSync(path.join(import.meta.dirname, "../migrations", name), "utf8");
const table = (file, name) => {
  const ddl = migration(file).match(new RegExp(`create table public\\.${name} \\([\\s\\S]*?\\n\\);`))?.[0];
  assert(ddl, name);
  return ddl;
};
const value = async (sql, args, conn = db) => (await conn.query(sql, args)).rows[0].value;
const sqlKey = "select report_event_key_for($1, $2) as value";
const sqlEvent = "select record_report_event($1, $2, $3) as value";
const sqlBooking = "select record_report_call_booking($1, $2) as value";

let started = false;
async function run() {
  pg("initdb", ["-D", data, "-A", "trust", "--no-locale", "-U", "fixture_owner"]);
  pg("pg_ctl", ["-D", data, "-l", path.join(dir, "pg.log"), "-o", `-F -k ${dir} -c listen_addresses=''`, "-w", "start"]);
  started = true;
  await Promise.all([db.connect(), peer.connect()]);
  await Promise.all([db, peer].map((client) => client.query("set statement_timeout = '5s'")));
  await db.query(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create table parents (id uuid primary key);
    create table children (id uuid primary key, parent_id uuid references parents, unique (id, parent_id));
    create table reports (id uuid primary key);
    ${table("20261011_add_admin_area.sql", "admin_users")}
    ${table("20261012_add_test_accounts.sql", "test_accounts")}
    ${table("20261011_add_report_card_waitlist.sql", "card_setups")}
    ${table("20261029_add_workbooks.sql", "workbooks")}
    ${table("20261104_add_child_plan_states.sql", "child_plan_states")}
    ${table("20261127205443_child_sheet_results.sql", "child_bank_state")}
    ${table("20261204171000_assessment_v2_attempts.sql", "assessment_v2_attempts")}
  `);
  const r2 = migration("20261205230338_workbook_start_once.sql").split("-- 1. The attempt's start decision.")[1]?.split("-- 2.")[0];
  assert(r2);
  await db.query(r2);
  await db.query("begin");
  await db.query(migration("20261206051518_report_conversion_events.sql"));
  await db.query(migration("20261206052454_report_call_bookings.sql"));
  await db.query("commit");
  const eventCheck = await value(`
    select pg_get_constraintdef(oid) as value from pg_constraint
    where conrelid = 'public.report_events'::regclass and conname = 'report_events_event_check'
  `);
  assert.deepEqual([...eventCheck.matchAll(/'([^']+)'::text/g)].map((match) => match[1]).sort(), [...REPORT_EVENTS].sort());
  console.log("PASS migrated event CHECK matches the app state list");


  const family = async (status) => {
    const parent = randomUUID(), child = randomUUID();
    await db.query("insert into parents values ($1)", [parent]);
    await db.query("insert into children values ($1,$2)", [child, parent]);
    await db.query("insert into test_accounts(parent_id, marked_by) values ($1,$1)", [parent]);
    const attempt = await value(`
      insert into assessment_v2_attempts(access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
        resume_until,completed_at,result,parent_id,child_id,claimed_at)
      values(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
        'completed',6,7,'probe','{}','[]',now(),now(),$1,$2,$3,now()) returning id as value
    `, [{ status, start: status === "clear" ? null : { levelId: "six", topicId: "6-1" } }, parent, child]);
    return { parent, child, key: await value(sqlKey, [parent, attempt]) };
  };
  const first = await family("early-sign"), second = await family("clear");
  await db.query("insert into workbooks(id,parent_id,child_id,number,levels) values (gen_random_uuid(),$1,$2,1,array[6])", [first.parent, first.child]);

  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.query(`set role ${role}`);
    await assert.rejects(db.query("select * from report_call_bookings"), { code: "42501" });
    await assert.rejects(db.query("delete from report_call_bookings"), { code: "42501" });
    if (role !== "service_role") {
      await assert.rejects(db.query(sqlBooking, [first.key, "a".repeat(64)]), { code: "42501" });
    }
    await db.query("reset role");
  }
  assert.equal(await value("select relrowsecurity as value from pg_class where oid = 'report_call_bookings'::regclass"), true);
  await peer.query("set role service_role");
  const book = (key, hash) => value(sqlBooking, [key, hash], peer);
  assert.equal(await value(sqlEvent, [first.parent, first.key, "report_call_booked"], peer), false);
  assert.equal(await value(sqlEvent, [second.parent, first.key, "report_call_clicked"], peer), false);
  assert.equal(await value(sqlEvent, [first.parent, first.key, "report_call_clicked"], peer), true);
  assert.equal(await book(first.key, "invalid"), "unmatched");
  assert.equal(await book(randomUUID(), "a".repeat(64)), "unmatched");
  assert.equal(await value("select count(*)::int as value from report_call_bookings"), 0);
  console.log("PASS booking receipt ACL and RLS, page RPC restrictions, invalid and unmatched input");

  const bookedRows = (key) => db.query("select status, modifiers from report_events where report_key=$1 and event='report_call_booked'", [key]).then((r) => r.rows);
  const receipts = (key) => value("select count(*)::int as value from report_call_bookings where report_key=$1", [key]);
  const hash = "a".repeat(64);
  await db.query("set role service_role");
  const concurrent = await Promise.all([book(first.key, hash), value(sqlBooking, [first.key, hash])]);
  await db.query("reset role");
  assert.deepEqual(concurrent.sort(), ["duplicate", "recorded"]);
  assert.equal(await book(second.key, hash), "duplicate");
  assert.equal(await receipts(first.key), 1);
  assert.equal(await receipts(second.key), 0);
  assert.deepEqual(await bookedRows(first.key), [{ status: "early-sign", modifiers: ["already-has-plan"] }]);
  assert.deepEqual(await bookedRows(second.key), []);
  console.log("PASS concurrent idempotency by booking digest, report ownership and cohort classification");

  const secondHash = "b".repeat(64);
  await db.query("delete from test_accounts where parent_id=$1", [second.parent]);
  assert.equal(await book(second.key, secondHash), "unmatched");
  assert.equal(await receipts(second.key), 0);
  await db.query("insert into test_accounts(parent_id, marked_by) values ($1,$1)", [second.parent]);
  await db.query("insert into auth.users values ($1)", [second.parent]);
  await db.query("insert into admin_users(user_id,email,name) values ($1,'staff@example.test','Sam')", [second.parent]);
  assert.equal(await book(second.key, secondHash), "unmatched");
  assert.equal(await receipts(second.key), 0);
  await db.query("delete from admin_users where user_id=$1", [second.parent]);

  // A forced ledger failure must roll back the newly reserved digest, which remains retryable.
  await db.query("alter table report_events add constraint fixture_refuse_booking check (event <> 'report_call_booked') not valid");
  await assert.rejects(book(second.key, secondHash), { code: "23514" });
  assert.equal(await receipts(second.key), 0);
  assert.deepEqual(await bookedRows(second.key), []);
  await db.query("alter table report_events drop constraint fixture_refuse_booking");
  assert.equal(await book(second.key, secondHash), "recorded");
  assert.deepEqual(await bookedRows(second.key), [{ status: "clear", modifiers: [] }]);
  await db.query("delete from children where id=$1", [first.child]);
  assert.equal(await receipts(first.key), 0);
  assert.deepEqual(await bookedRows(first.key), []);
  assert.equal(await book(first.key, "c".repeat(64)), "unmatched");
  console.log("PASS stale test/staff gate, rollback and retry, and deletion cascade");
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (started) {
    await Promise.allSettled([db.end(), peer.end()]);
    pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  }
  rmSync(dir, { recursive: true, force: true });
});
