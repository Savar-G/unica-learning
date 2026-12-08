/* eslint-disable @typescript-eslint/no-require-imports -- standalone PostgreSQL probe */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { Client } = require("pg");
const { setTimeout: pause } = require("node:timers/promises");

const directory = mkdtempSync("/tmp/uni372-pg-");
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
  const saveCard = (f) => value(
    "update card_setups set card_saved_at = now() where id = $1 and card_saved_at is null returning (card_saved_at is not null) as value", [f.card],
  );
  const settle = (attempt) => value("select assessment_v2_commit_start($1,'sheet1','hash1') as value", [attempt]);
  const triggers = () => value(`select array(select pg_get_triggerdef(oid) from pg_trigger
    where tgrelid = 'public.card_setups'::regclass order by tgname) as value`);
  const status = (f) => value("select report_retake_status($1,$2) as value", [f.parent, f.attempt]);
  const retake = (f, client = db) => value(`select start_report_retake($1,$2,$3,7,'probe','{}','[]') as value`,
    [f.parent, f.attempt, randomUUID().replaceAll("-", "").repeat(2)], client);

  const before = await family();
  const ordinary = await settle(before.attempt);
  assert.equal(ordinary.outcome, "written");
  assert.equal(await saveCard(before), true);
  const checkoutTriggers = await triggers();
  assert.equal(await value("select to_regclass('public.report_checkout_acceptance') as value"), null);
  const retakeMigration = migration("20261206053039_report_rushed_retake.sql");
  await db.query("begin");
  try {
    await db.query("lock table public.assessment_v2_attempts in access share mode");
    await second.query("begin");
    try {
      await assert.rejects(second.query(retakeMigration), { code: "55P03" });
    } finally {
      await second.query("rollback");
    }
  } finally {
    await db.query("rollback");
  }
  assert.equal(await value(`select count(*)::int as value from pg_attribute
    where attrelid = 'public.assessment_v2_attempts'::regclass and not attisdropped
      and attname in ('retake_of', 'rushed_seen_at')`), 0);
  assert.equal(await value("select to_regclass('public.assessment_v2_one_open_or_finished_retake') as value"), null);
  assert.equal(await value("select to_regprocedure('public.report_retake_status(uuid,uuid)') as value"), null);
  await db.query("begin");
  await db.query(retakeMigration);
  await db.query("commit");
  console.log("PASS bounded R10 DDL rolls back while attempts are in use and applies atomically after release");
  const after = await family();
  assert.deepEqual(await settle(after.attempt), ordinary);
  assert.equal(await saveCard(after), true);
  assert.equal(await saveCard(after), undefined);
  assert.deepEqual(await triggers(), checkoutTriggers);
  const outsiders = await family(false);
  assert.equal(await retake(outsiders), null);
  assert.equal(await value("select has_function_privilege('authenticated', 'public.report_retake_status(uuid,uuid)', 'execute') as value"), false);
  console.log("PASS pre-R7 ordinary R2 settlement and legacy card save retain their outcomes and triggers");

  async function waitForRetake(message) {
    const deadline = Date.now() + 2_000;
    while (!(await value("select $1::int = any(pg_blocking_pids($2)) as value", [db.processID, second.processID]))) {
      assert(Date.now() < deadline, message);
      await pause(15);
    }
  }

  const settling = await family();
  let racingRetake;
  await db.query("begin");
  try {
    await db.query("select id from assessment_v2_attempts where id = $1 for update", [settling.attempt]);
    racingRetake = retake(settling, second);
    await waitForRetake("Retake did not wait for start settlement");
    assert.equal((await settle(settling.attempt)).outcome, "written");
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    await racingRetake?.catch(() => {});
    throw error;
  }
  assert(await racingRetake);
  console.log("PASS R2 settlement can lock the child while a retake waits on its source attempt");

  const sourceReport = await family();
  assert.equal((await status(sourceReport)).available, true);
  const [first, same] = await Promise.all([retake(sourceReport), retake(sourceReport, second)]);
  assert(first);
  assert.equal(first, same);
  assert.equal((await status(sourceReport)).openId, first);
  await db.query("update assessment_v2_attempts set resume_until = started_at where id = $1", [first]);
  const replacement = await retake(sourceReport);
  assert(replacement);
  assert.notEqual(replacement, first);
  await db.query("update assessment_v2_attempts set status='completed', completed_at=now(), result=$2 where id=$1", [replacement, placed]);
  assert.equal((await status(sourceReport)).latest, replacement);
  assert.equal((await status(sourceReport)).available, false);
  assert.equal(await retake(sourceReport), null);
  assert.equal(await retake({ ...sourceReport, attempt: replacement }), null);
  assert.equal((await settle(replacement)).outcome, "written");
  console.log("PASS one open retake across tabs, expired retry, one finished retake, and R2 settlement of the retake");

  const rushedWithLegacyCard = await family();
  assert.equal(await saveCard(rushedWithLegacyCard), true);
  assert.equal(await value("select start_outcome as value from assessment_v2_attempts where id = $1", [rushedWithLegacyCard.attempt]), null);
  assert.equal((await status(rushedWithLegacyCard)).available, true);
  const afterLegacySave = await retake(rushedWithLegacyCard);
  assert(afterLegacySave);
  await db.query("update assessment_v2_attempts set status='completed', completed_at=now(), result=$2 where id=$1",
    [afterLegacySave, placed]);
  assert.equal((await settle(afterLegacySave)).outcome, "v1-card");
  console.log("PASS pre-R7 legacy save leaves the deferred start open for retake; R2 then preserves the legacy card path");

  // Minimal future R7 relation only. No R7 functions, triggers, Stripe or checkout API.
  await db.query("create table public.report_checkout_acceptance(child_id uuid primary key references public.children(id), voided_at timestamptz)");
  const later = await family();
  assert.equal((await status(later)).available, true);
  await db.query("insert into public.report_checkout_acceptance values ($1,now())", [later.child]);
  assert.equal((await status(later)).available, true);
  await db.query("update public.report_checkout_acceptance set voided_at = null where child_id = $1", [later.child]);
  assert.equal((await status(later)).available, false);
  assert.equal(await retake(later), null);
  console.log("PASS a voided acceptance leaves retake available; an active acceptance refuses it");

  const crossing = await family();
  let waiting;
  await db.query("begin");
  try {
    await db.query("select pg_advisory_xact_lock(hashtextextended('report-checkout:' || $1::text, 0))", [crossing.child]);
    waiting = retake(crossing, second);
    await waitForRetake("Retake did not wait on the shared child checkout lock");
    await db.query("insert into public.report_checkout_acceptance values ($1,null)", [crossing.child]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    await waiting?.catch(() => {});
    throw error;
  }
  assert.equal(await waiting, null);
  console.log("PASS a retake waiting on the shared lock rechecks an acceptance committed by the holder");

  const checkout = await family();
  await db.query("begin");
  try {
    await db.query("select id from parents where id = $1 for share", [checkout.parent]);
    await db.query("select id from assessment_v2_attempts where id = $1 for update", [checkout.attempt]);
    waiting = retake(checkout, second);
    await waitForRetake("Retake did not wait for the checkout source attempt");
    await db.query("select id from children where id = $1 for no key update", [checkout.child]);
    await db.query("select pg_advisory_xact_lock(hashtextextended('report-checkout:' || $1::text, 0))", [checkout.child]);
    await db.query("insert into public.report_checkout_acceptance values ($1,null)", [checkout.child]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    await waiting?.catch(() => {});
    throw error;
  }
  assert.equal(await waiting, null);
  console.log("PASS checkout completion can lock the child and commit acceptance while a retake waits on the source");
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await Promise.all(clients.map(client => client.end()));
  if (started) pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  rmSync(directory, { recursive: true, force: true });
});
