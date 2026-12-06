// Run from this checkout with Node and local PostgreSQL binaries (PG_BIN defaults to /opt/homebrew/bin).
// The probe always creates a disposable cluster with a private Unix socket. It accepts no database URL.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import pg from "pg";

const bin = process.env.PG_BIN ?? "/opt/homebrew/bin";
const dir = mkdtempSync("/tmp/uni366-pg-");
const data = join(dir, "data");
const clients = new Set();
const sql = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const migration = sql("20261205234810_report_workbook_1_plan.sql");
const attempt = "11111111-1111-4111-8111-111111111111";
const unfinished = "11111111-1111-4111-8111-111111111112";
const parent = "22222222-2222-4222-8222-222222222222";
const child = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const otherChild = "55555555-5555-4555-8555-555555555555";
const rpcs = [
  "public.claim_report_workbook_1_plan(uuid,uuid,uuid,jsonb)",
  "public.finish_report_workbook_1_plan(uuid,uuid,uuid,timestamptz,jsonb)",
];
const plan = { test: "workbook-one" };
const replacement = { test: "new-plan" };
let started = false;

function runBin(name, args) {
  const result = spawnSync(join(bin, name), args, { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}

async function connect() {
  const db = new pg.Client({ host: dir, port: 5432, database: "postgres", user: "fixture_owner", password: "", connectionTimeoutMillis: 5000 });
  clients.add(db);
  await db.connect();
  await db.query("set statement_timeout='6s'; set deadlock_timeout='100ms'");
  return db;
}

async function value(db, query, args) {
  return (await db.query(query, args)).rows[0].value;
}

const claim = (db, id = attempt, owner = parent, ownedChild = child, previous = null) =>
  value(db, "select claim_report_workbook_1_plan($1,$2,$3,$4)::text as value", [id, owner, ownedChild, previous]);

function finish(db, lease, candidate, id = attempt, owner = parent, ownedChild = child) {
  const args = [id, owner, ownedChild, lease];
  return candidate === undefined
    ? value(db, "select finish_report_workbook_1_plan($1,$2,$3,$4) as value", args)
    : value(db, "select finish_report_workbook_1_plan($1,$2,$3,$4,$5) as value", [...args, candidate]);
}

async function fixture(db) {
  await db.query(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table parents(id uuid primary key, deletion_requested_at timestamptz);
    create table children(id uuid primary key, parent_id uuid not null references parents, unique(id,parent_id));
    create table child_deletions(child_id uuid primary key);
  `);
  const source = sql("20261204171000_assessment_v2_attempts.sql");
  const table = source.match(/create table public\.assessment_v2_attempts \([\s\S]*?\n\);/)?.[0];
  assert(table);
  await db.query(table);
  const r2 = sql("20261205230338_workbook_start_once.sql");
  const startFields = r2.slice(r2.indexOf("-- 1. The attempt's start decision."), r2.indexOf("-- 2. One open start"));
  assert(startFields.includes("add column if not exists committed_start"));
  await db.query(startFields);
  for (const [name, file] of [
    ["assert_family_writable", "20261011_add_family_deletion.sql"],
    ["child_delete_row_child", "20261105_child_delete.sql"],
    ["fence_family_write", "20261127041000_workbook_v2_publish_perf.sql"],
    ["fence_child_delete_write", "20261127041000_workbook_v2_publish_perf.sql"],
  ]) {
    const definition = sql(file).match(new RegExp(`create (?:or replace )?function public[.]${name}[(][\\s\\S]*?[$][$];`))?.[0];
    assert(definition, name);
    await db.query(definition);
  }
  await db.query("revoke all on function public.assert_family_writable(uuid) from public, anon, authenticated");
  for (const name of ["fence_family_write", "fence_child_delete_write"]) {
    await db.query(`create trigger ${name} before insert or update on public.assessment_v2_attempts for each row execute function public.${name}()`);
  }
  await db.query("grant select, update on assessment_v2_attempts to service_role");
  await db.query("insert into parents(id) values($1),($2)", [parent, other]);
  await db.query("insert into children values($1,$2),($3,$4)", [child, parent, otherChild, other]);
  await db.query(`
    insert into assessment_v2_attempts (id,access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at,committed_start,start_outcome,start_decided_at)
    values ($1,repeat('1',64),'completed',3,1,'test','{}','[]',now(),now(),'{}',$3,$4,now(),true,'written',now()),
           ($2,repeat('2',64),'in_progress',3,1,'test','{}','[]',now(),null,null,$3,$4,now(),null,null,null)
  `, [attempt, unfinished, parent, child]);
}

const startDecision = (db) => value(db,
  "select jsonb_build_array(committed_start, start_outcome, start_decided_at) as value from assessment_v2_attempts where id=$1", [attempt]);

async function rollbackProbe(db) {
  const prior = await startDecision(db);
  await db.query("begin");
  try {
    await db.query(migration);
    for (const fn of rpcs) {
      assert.equal(await value(db, "select prosecdef as value from pg_proc where oid=$1::regprocedure", [fn]), false);
      for (const role of ["anon", "authenticated", "service_role"]) {
        assert.equal(await value(db, "select has_function_privilege($1,$2,'execute') as value", [role, fn]), role === "service_role");
      }
    }
    await db.query("set local role service_role");
    assert.equal(await claim(db, attempt, other), null);
    assert.equal(await claim(db, attempt, parent, other), null);
    assert.equal(await claim(db, unfinished), null);
    const lease = await claim(db);
    assert(lease);
    assert.equal(await claim(db), null);
    assert.equal(await finish(db, lease, plan, attempt, other), false);
    assert.equal(await finish(db, lease, undefined, attempt, parent, other), false);
    assert.equal(await finish(db, lease, plan, unfinished), false);
    assert.equal(await finish(db, lease, plan), true);
    assert.equal(await finish(db, lease), false);
    assert.deepEqual(await value(db, "select workbook_1_plan as value from assessment_v2_attempts where id=$1", [attempt]), plan);
    assert.equal(await claim(db, attempt, parent, child, replacement), null);
    assert(await claim(db, attempt, parent, child, plan));
    await db.query("update assessment_v2_attempts set workbook_1_plan_claimed_at=clock_timestamp()-interval '61 seconds' where id=$1", [attempt]);
    const fresh = await claim(db);
    assert(fresh && fresh !== lease);
    assert.equal(await finish(db, lease, replacement), false);
    assert.equal(await finish(db, lease), false);
    assert.equal(await claim(db), null);
    assert.equal(await finish(db, fresh), true);
    assert(await claim(db));
    assert.deepEqual(await startDecision(db), prior);
    console.log("PASS service-only owner/completion checks, lease, compare-and-replace, expiry, and stale-writer rejection");
  } finally {
    await db.query("rollback");
  }
  for (const fn of rpcs) assert.equal(await value(db, "select to_regprocedure($1) is null as value", [fn]), true);
  assert.equal(await value(db, `select count(*)::integer as value from information_schema.columns
    where table_schema='public' and table_name='assessment_v2_attempts'
    and column_name in ('workbook_1_plan','workbook_1_plan_claimed_at')`), 0);
  assert.deepEqual(await startDecision(db), prior);
  console.log("PASS rollback removed both R3 RPCs and columns and preserved the existing R2 decision");
}

async function raceClaimRetry(db, write, change) {
  // The existing claim retry takes the parent lock before asking for the attempt.
  const claimant = await connect();
  const planner = await connect();
  await planner.query("set role service_role");
  await claimant.query("begin");
  await planner.query("begin");
  await claimant.query("select id from parents where id=$1 for update", [parent]);
  const outcome = (promise) => promise.then(() => "ok", (error) => error.code);
  const planned = outcome(write(planner));
  const deadline = Date.now() + 3000;
  while (!(await value(db, "select $1::integer=any(pg_blocking_pids($2)) as value", [claimant.processID, planner.processID]))) {
    assert(Date.now() < deadline, "The plan write did not reach the parent fence");
    await pause(20);
  }
  const retried = await outcome(change
    ? change(claimant) : claimant.query("select id from assessment_v2_attempts where id=$1 for update", [attempt]));
  await claimant.query(change && retried === "ok" ? "commit" : "rollback");
  const planning = await planned;
  await planner.query("rollback");
  await Promise.all([claimant.end(), planner.end()]);
  clients.delete(claimant);
  clients.delete(planner);
  return [planning, retried];
}

async function lockProbe(db) {
  await db.query(migration);
  const original = await raceClaimRetry(db, (planner) => planner.query(
    "update assessment_v2_attempts set workbook_1_plan_claimed_at=clock_timestamp() where id=$1", [attempt]));
  assert(original.includes("40P01"), "An attempt-first write must reproduce the original deadlock");
  console.log("PASS negative control reproduced 40P01 with an attempt-first write");

  for (const operation of ["claim", "save", "release"]) {
    const lease = operation === "claim" ? null : await claim(db);
    const write = async (planner) => {
      if (operation === "claim") assert(await claim(planner));
      else assert.equal(await finish(planner, lease, operation === "save" ? plan : undefined), true);
    };
    assert.deepEqual(await raceClaimRetry(db, write), ["ok", "ok"], operation);
    if (lease) assert.equal(await finish(db, lease), true);
    console.log(`PASS ${operation} and a parent-first claim retry both completed`);
  }

  const stateRace = await raceClaimRetry(db, async (planner) => assert.equal(await claim(planner), null),
    (claimant) => claimant.query("update assessment_v2_attempts set status='expired' where id=$1", [attempt]));
  assert.deepEqual(stateRace, ["ok", "ok"]);
  await db.query("update assessment_v2_attempts set status='completed' where id=$1", [attempt]);
  const lease = await claim(db);
  assert(lease);
  const ownerRace = await raceClaimRetry(db, async (planner) => assert.equal(await finish(planner, lease, plan), false),
    (claimant) => claimant.query("update assessment_v2_attempts set parent_id=$2,child_id=$3 where id=$1", [attempt, other, otherChild]));
  assert.deepEqual(ownerRace, ["ok", "ok"]);
  assert.equal(await finish(db, lease, undefined, attempt, other, otherChild), true);
  console.log("PASS claim rechecked completion and save rechecked ownership after waiting for the parent lock");
}

try {
  runBin("initdb", ["-D", data, "-A", "trust", "--no-locale", "-U", "fixture_owner"]);
  runBin("pg_ctl", ["-D", data, "-l", join(dir, "postgres.log"), "-o", `-F -k ${dir} -p 5432 -c listen_addresses=''`, "-w", "start"]);
  started = true;
  const db = await connect();
  await fixture(db);
  await rollbackProbe(db);
  if (process.argv.includes("--lock-order")) await lockProbe(db);
} finally {
  await Promise.all(Array.from(clients, (db) => db.end()));
  if (started) runBin("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  rmSync(dir, { recursive: true, force: true });
}
