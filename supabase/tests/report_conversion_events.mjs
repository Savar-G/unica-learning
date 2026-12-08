// PG_BIN=/path/to/postgresql/bin node supabase/tests/report_conversion_events.mjs
// A temporary Unix-socket-only cluster. Load the real table DDL needed by the ledger, through R2 only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { Client } from "pg";

const dir = mkdtempSync("/tmp/uni369-pg-");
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
const placed = { status: "placed", start: { levelId: "six", topicId: "6-1" } };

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
  await db.query("commit");

  const family = async (test = true) => {
    const parent = randomUUID(), child = randomUUID();
    await db.query("insert into parents values ($1)", [parent]);
    await db.query("insert into children values ($1,$2)", [child, parent]);
    if (test) await db.query("insert into test_accounts(parent_id, marked_by) values ($1,$1)", [parent]);
    return { parent, child };
  };
  const attempt = ({ parent, child }, result = placed, status = "completed") => value(`
    insert into assessment_v2_attempts(access_token_hash, status, grade, seed, rules_version, rules, ladder_versions,
      resume_until, completed_at, result, parent_id, child_id, claimed_at)
    values(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      $1, 6, 7, 'probe', '{}', '[]', now(), now(), $2, $3, $4, now())
    returning id as value
  `, [status, result, parent, child]);
  const owner = await family(), other = await family(), unmarked = await family(false), staff = await family();
  const id = await attempt(owner);
  const early = await attempt(other, { ...placed, status: "early-sign" });
  const clear = await attempt(other, { status: "clear" });
  const malformed = await attempt(other, { status: "placed", start: { levelId: "six" } });
  const incomplete = await attempt(owner, placed, "in_progress");
  const unclaimed = await attempt({ parent: null, child: null });
  const unmarkedId = await attempt(unmarked);
  const staffId = await attempt(staff);
  await db.query("insert into auth.users values ($1)", [staff.parent]);
  await db.query("insert into admin_users(user_id,email,name) values ($1,'staff@example.test','Sam')", [staff.parent]);

  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.query(`set role ${role}`);
    await assert.rejects(db.query("select * from report_event_keys"), { code: "42501" });
    await assert.rejects(db.query("delete from report_events"), { code: "42501" });
    await assert.rejects(db.query("select nextval('report_events_id_seq')"), { code: "42501" });
    await assert.rejects(db.query("select insert_report_event(null,null,null,now())"), { code: "42501" });
    if (role !== "service_role") {
      await assert.rejects(db.query("select * from report_events"), { code: "42501" });
      await assert.rejects(db.query(sqlKey, [owner.parent, id]), { code: "42501" });
      await assert.rejects(db.query(sqlEvent, [owner.parent, id, "report_viewed"]), { code: "42501" });
    }
    await db.query("reset role");
  }
  assert.equal(await value("select count(*)::int as value from pg_class where relname in ('report_event_keys','report_events') and relrowsecurity"), 2);
  console.log("PASS RLS and grants restrict client, service-role and internal writer access");

  await peer.query("set role service_role");
  const key = (f, a) => value(sqlKey, [f.parent, a], peer);
  const event = (f, k, e = "report_viewed") => value(sqlEvent, [f.parent, k, e], peer);
  for (const [f, a] of [[other, id], [owner, incomplete], [owner, unclaimed], [unmarked, unmarkedId], [staff, staffId]]) {
    assert.equal(await key(f, a), null);
  }
  await db.query("set role service_role");
  const [reportKey, sameKey] = await Promise.all([key(owner, id), value(sqlKey, [owner.parent, id])]);
  assert(reportKey && reportKey !== id && reportKey !== owner.child);
  assert.equal(sameKey, reportKey);
  assert.equal(await event(other, reportKey), false);
  assert.equal(await event(owner, reportKey, null), false);
  assert.equal(await event(owner, reportKey, "report_plan_started"), false);
  const writes = await Promise.all([event(owner, reportKey), value(sqlEvent, [owner.parent, reportKey, "report_viewed"])]);
  assert.deepEqual(writes.sort(), [false, true]);
  assert.equal(await event(owner, reportKey, "report_call_clicked"), true);
  assert.equal(await event(owner, reportKey, "report_call_clicked"), true);
  assert.equal(await value("select count(*)::int as value from report_events where report_key = $1", [reportKey]), 3);
  await db.query("reset role");

  const timed = (time) => value("select insert_report_event($1,$2,'report_viewed',$3) as value", [owner.parent, reportKey, time]);
  await db.query("set time zone 'Pacific/Honolulu'");
  assert.equal(await timed("2020-01-01T23:59:58Z"), true);
  assert.equal(await timed("2020-01-01T23:59:59Z"), false);
  assert.equal(await timed("2020-01-02T00:00:00Z"), true);
  await db.query("delete from test_accounts where parent_id = $1", [owner.parent]);
  assert.equal(await key(owner, id), null);
  assert.equal(await event(owner, reportKey, "report_call_clicked"), false);
  console.log("PASS ownership, test and staff gates, concurrent UUID allocation, concurrent and UTC-day view dedupe, repeat clicks");

  await db.query("insert into card_setups(parent_id,child_id,plan,price) values ($1,$2,'one',1)", [other.parent, other.child]);
  const earlyKey = await key(other, early);
  const cohort = (k, eventName = "report_viewed") => value(`
    select jsonb_build_array(status,modifiers) as value from report_events where report_key=$1 and event=$2
  `, [k, eventName]);
  assert.equal(await event(other, earlyKey), true);
  assert.deepEqual(await cohort(earlyKey), ["early-sign", []], "an unsaved setup does not exclude a report");
  await db.query("update card_setups set card_saved_at=now() where child_id=$1", [other.child]);
  await db.query("insert into child_bank_state(parent_id,child_id,level_id,start_sheet_id) values ($1,$2,'six','sheet-1')", [other.parent, other.child]);
  assert.equal(await event(other, earlyKey, "report_call_clicked"), true);
  assert.deepEqual(await cohort(earlyKey, "report_call_clicked"), ["early-sign", ["already-has-plan", "start-written"]]);
  for (const a of [clear, malformed]) {
    const k = await key(other, a);
    assert.equal(await event(other, k), true);
    assert.equal((await cohort(k))[0], "clear");
  }
  assert.deepEqual(await cohort(reportKey), ["placed", []]);

  const planFamily = await family(), bookFamily = await family();
  await db.query("insert into child_plan_states(parent_id,child_id,kind,read_at) values ($1,$2,'paying',now())", [planFamily.parent, planFamily.child]);
  await db.query("insert into workbooks(id,parent_id,child_id,number,levels) values (gen_random_uuid(),$1,$2,1,array[6])", [bookFamily.parent, bookFamily.child]);
  for (const f of [planFamily, bookFamily]) {
    const k = await key(f, await attempt(f));
    assert.equal(await event(f, k), true);
    assert.deepEqual(await cohort(k), ["placed", ["already-has-plan"]]);
  }
  await db.query("delete from children where id = $1", [other.child]);
  assert.equal(await value("select count(*)::int as value from report_events where report_key=$1", [earlyKey]), 0);
  console.log("PASS pre-R7 placement and saved-card cohort, previously written start, and deletion cascade");
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (started) {
    await Promise.allSettled([db.end(), peer.end()]);
    pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  }
  rmSync(dir, { recursive: true, force: true });
});
