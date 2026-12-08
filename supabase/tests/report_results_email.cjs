/* eslint-disable @typescript-eslint/no-require-imports -- standalone PostgreSQL probe */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { Client } = require("pg");
const { setTimeout: pause } = require("node:timers/promises");

const directory = mkdtempSync("/tmp/uni373-pg-");
const data = join(directory, "data");
const bin = process.env.PG_BIN ?? "/opt/homebrew/bin";
const clients = [];
let started = false;

function pg(command, args) {
  const result = spawnSync(join(bin, command), args, { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}
const migration = (name) => readFileSync(join(__dirname, "../migrations", name), "utf8");
async function connect() {
  const client = new Client({ host: directory, user: "fixture_owner", database: "postgres", port: 5432 });
  clients.push(client);
  await client.connect();
  await client.query("set statement_timeout = '5s'");
  return client;
}
const fixture = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create table parents (id uuid primary key, deletion_requested_at timestamptz);
  create table children (id uuid primary key, parent_id uuid references parents, province text, country text, unique (id, parent_id));
  create table test_accounts (parent_id uuid primary key);
  create table child_deletions (child_id uuid primary key);
  create table workbooks (id uuid default gen_random_uuid() primary key, parent_id uuid, child_id uuid, generator text, number int);
  create table child_plan_states (child_id uuid primary key, parent_id uuid, kind text);
  create table card_setups (id uuid primary key, parent_id uuid, child_id uuid unique, card_saved_at timestamptz);
  create table bank_levels (id text primary key, status text);
  create table bank_snapshots (id uuid primary key, level_id text, content_hash text, version int);
  create table bank_snapshot_items (snapshot_id uuid, key text, kind text, content jsonb);
  create table child_bank_state (child_id uuid, parent_id uuid, level_id text, start_sheet_id text, level_test_state text, pages_request text);
  create unique index child_bank_state_one_open_start on child_bank_state(child_id)
    where start_sheet_id is not null and level_test_state <> 'passed';
  create function public.record_workbook_start(uuid, uuid, text, text, text, text) returns jsonb language sql as $$ select '{}'::jsonb $$;
  insert into bank_levels values ('level1', 'live');
  insert into bank_snapshots values ('00000000-0000-4000-8000-000000000001', 'level1', 'hash1', 1);
  insert into bank_snapshot_items values
    ('00000000-0000-4000-8000-000000000001', 'topic1', 'topic', '{"code":"topic1","sheets":["sheet1"]}'),
    ('00000000-0000-4000-8000-000000000001', 'sheet1', 'sheet', '{}');
`;

async function run() {
  pg("initdb", ["-D", data, "-A", "trust", "--no-locale", "-U", "fixture_owner"]);
  pg("pg_ctl", ["-D", data, "-l", join(directory, "pg.log"), "-o", `-F -k ${directory} -c listen_addresses=''`, "-w", "start"]);
  started = true;
  const db = await connect();
  const second = await connect();
  await db.query(fixture);
  const source = migration("20261204171000_assessment_v2_attempts.sql");
  const attempts = source.match(/create table public[.]assessment_v2_attempts \([\s\S]*?\n\);/)?.[0];
  assert(attempts);
  await db.query(attempts);
  await db.query(migration("20261205230338_workbook_start_once.sql"));

  const value = async (sql, args, client = db) => (await client.query(sql, args)).rows[0]?.value;
  const placed = { status: "placed", start: { levelId: "level1", topicId: "topic1" } };
  async function family(test = true) {
    const parent = randomUUID(), child = randomUUID(), card = randomUUID();
    await db.query("insert into parents(id) values ($1)", [parent]);
    if (test) await db.query("insert into test_accounts values ($1)", [parent]);
    await db.query("insert into children values ($1,$2,'ON','CA')", [child, parent]);
    await db.query("insert into card_setups(id,parent_id,child_id) values ($1,$2,$3)", [card, parent, child]);
    const attempt = await value(`insert into assessment_v2_attempts(access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at)
      values ($1,'completed',4,7,'probe','{}','[]',now(),now(),$2,$3,$4,now()) returning id as value`,
    [randomUUID().replaceAll("-", "").repeat(2), placed, parent, child]);
    return { parent, child, card, attempt };
  }
  const functionSql = (file, name) => {
    const pattern = new RegExp(`create (?:or replace )?function public[.]${name}[(][\\s\\S]*?[$][$];`);
    const definition = migration(file).match(pattern)?.[0];
    assert(definition, name);
    return definition;
  };
  for (const [file, name] of [
    ["20261011_add_family_deletion.sql", "assert_family_writable"],
    ["20261105_child_delete.sql", "child_delete_row_child"],
    ["20261127041000_workbook_v2_publish_perf.sql", "fence_family_write"],
    ["20261127041000_workbook_v2_publish_perf.sql", "fence_child_delete_write"],
  ]) await db.query(functionSql(file, name));
  for (const fence of ["fence_family_write", "fence_child_delete_write"]) {
    await db.query(`create trigger ${fence} before insert or update on public.assessment_v2_attempts
      for each row execute function public.${fence}()`);
  }
  for (const file of [
    "20261205234810_report_workbook_1_plan.sql",
    "20261206052246_report_workbook_preview.sql",
    "20261206053039_report_rushed_retake.sql",
  ]) await db.query(migration(file));

  const resultsEmailMigration = migration("20261206054531_report_v2_results_email.sql");
  await db.query("begin");
  try {
    await db.query("lock table public.assessment_v2_attempts in access share mode");
    await second.query("begin");
    try {
      await assert.rejects(second.query(resultsEmailMigration), { code: "55P03" });
    } finally {
      await second.query("rollback");
    }
  } finally {
    await db.query("rollback");
  }
  assert.equal(await value("select to_regclass('public.assessment_v2_results_email_due_idx') as value"), null);
  assert.equal(await value("select to_regprocedure('public.due_report_v2_results_emails()') as value"), null);
  assert.equal(await value(`select count(*)::int as value from pg_attribute
    where attrelid = 'public.assessment_v2_attempts'::regclass and not attisdropped
      and attname like 'results_email_%'`), 0);
  await db.query("begin");
  await db.query(resultsEmailMigration);
  await db.query("commit");
  console.log("PASS bounded R11 DDL rolls back on lock contention and applies atomically after release");
  assert.equal(await value("select to_regclass('public.report_checkout_acceptance') as value"), null);

  const claim = (f, client = db) => value(
    "select claim_report_v2_results_email($1,$2,$3)::text as value", [f.attempt, f.parent, f.child], client);
  const admit = (f, stamp, available = null, client = db) => value(
    "select admit_report_v2_results_email($1,$2,$3,$4,$5) as value", [f.attempt, f.parent, f.child, stamp, available], client);
  const settle = (f, stamp, id = null, client = db) => value(
    "select settle_report_v2_results_email($1,$2,$3,$4,$5) as value", [f.attempt, f.parent, f.child, stamp, id], client);
  const due = () => db.query("select attempt_id from due_report_v2_results_emails()").then(({ rows }) => rows.map(row => row.attempt_id));
  const waitFor = async (waiter, holder) => {
    const deadline = Date.now() + 2_000;
    while (!(await value("select $1::int = any(pg_blocking_pids($2)) as value", [holder.processID, waiter.processID]))) {
      assert(Date.now() < deadline, "Expected the writer to wait on the held lock");
      await pause(15);
    }
  };

  const shared = await family();
  const stamps = await Promise.all([claim(shared), claim(shared, second)]);
  const [stamp] = stamps.filter(Boolean);
  assert.equal(stamps.filter(Boolean).length, 1);
  const plan = { snapshotHash: "fixture-claim", start: { code: "topic1" }, books: [] };
  await db.query("update assessment_v2_attempts set workbook_1_plan = $2 where id = $1", [shared.attempt, plan]);
  const queue = (client) => value("select queue_report_workbook_preview($1,$2,$3,$4,$5) as value",
    [shared.attempt, shared.parent, shared.child, "fixture-claim", plan], client);
  const [admitted, job] = await Promise.all([admit(shared, stamp), queue(second)]);
  assert.equal(admitted, "admitted");
  assert(job);
  assert.equal(await queue(db), job);
  assert.equal(await value("select count(*)::int as value from report_workbook_preview_admissions where attempt_id=$1", [shared.attempt]), 1);
  assert.equal(await admit(shared, stamp), "denied");
  assert.equal(await settle(shared, stamp, "fixture-message"), true);
  assert.equal(await claim(shared), null);
  console.log("PASS pre-R7: one email claim/admission and one R12 preview across concurrent requests and replays");

  const stalled = await family();
  const staleClaim = await claim(stalled);
  assert(staleClaim);
  await db.query("update assessment_v2_attempts set results_email_claimed_at = now()-interval '3 minutes' where id = $1", [stalled.attempt]);
  const retry = await claim(stalled);
  assert(retry && retry !== staleClaim);
  assert.equal(await admit(stalled, retry), "admitted");
  await db.query("update assessment_v2_attempts set results_email_claimed_at = now()-interval '3 minutes' where id = $1", [stalled.attempt]);
  assert.equal(await claim(stalled), null);
  assert(!(await due()).includes(stalled.attempt));
  console.log("PASS stale pre-transport claim recovers; ambiguous post-admission transport stays held");

  const parentFirst = await family();
  const whileParentHeld = async (write) => {
    await db.query("begin");
    let pending;
    try {
      await db.query("select id from parents where id=$1 for update", [parentFirst.parent]);
      pending = write();
      await waitFor(second, db);
      await db.query("select id from assessment_v2_attempts where id=$1 for update nowait", [parentFirst.attempt]);
    } finally {
      await db.query("rollback");
    }
    return pending;
  };
  const parentStamp = await whileParentHeld(() => claim(parentFirst, second));
  assert(parentStamp);
  assert.equal(await whileParentHeld(() => admit(parentFirst, parentStamp, null, second)), "admitted");
  assert.equal(await whileParentHeld(() => settle(parentFirst, parentStamp, "fixture-parent-first", second)), true);

  const rush = await family();
  const retake = await value("select start_report_retake($1,$2,$3,7,'probe','{}','[]') as value", [rush.parent, rush.attempt, "0".repeat(64)]);
  assert(retake);
  const rushStamp = await claim(rush);
  assert(rushStamp);
  await db.query("begin");
  let pending;
  try {
    await db.query("select pg_advisory_xact_lock(hashtextextended('report-checkout:' || $1::text, 0))", [rush.child]);
    pending = admit(rush, rushStamp, true, second);
    await waitFor(second, db);
    await db.query("update assessment_v2_attempts set status='completed', completed_at=now(), result=$2 where id=$1", [retake, placed]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    await pending?.catch(() => {});
    throw error;
  }
  assert.equal(await pending, "retake_changed");
  assert.equal(await admit(rush, rushStamp, false), "admitted");
  console.log("PASS email writes wait for the parent, and a retake completion committed under the shared lock changes admission");

  await db.query("update assessment_v2_attempts set results_email_attempts=6");
  assert.equal(await claim(await family(false)), null);
  const batch = Array.from({ length: 5 });
  for (let i = 0; i < batch.length; i++) batch[i] = await family();
  for (const deleted of batch.slice(0, 4)) await db.query("insert into child_deletions(child_id) values ($1)", [deleted.child]);
  assert.deepEqual(await due(), [batch[4].attempt]);
  assert.equal(await claim(batch[0]), null);
  const deleting = await family();
  const deletionStamp = await claim(deleting);
  await db.query("insert into child_deletions(child_id) values ($1)", [deleting.child]);
  assert.equal(await admit(deleting, deletionStamp), "denied");
  console.log("PASS pending deletions are filtered before the recovery limit and fenced again before transport");
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await Promise.all(clients.map(client => client.end()));
  if (started) pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  rmSync(directory, { recursive: true, force: true });
});
