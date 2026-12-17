// UNI-407: 20261213222847_admin_workbook_controls on PostgreSQL 17. No hosted URL, password or key, and no real family:
// every row is synthetic. It builds the minimal schema of scripts/admin-workbook-controls/fixture.sql (with the
// production bodies of the functions the migration patches), adds allocate_v2_workbook, is_v2_family and
// bank_write_level from their migrations, applies the migration under test twice (it must be safe to apply twice), then
//   * runs scripts/admin-workbook-controls/hosted.sql, the rolled-back probe the coordinator also runs on the hosted
//     database, and checks that every step passed and that no synthetic row is left;
//   * checks that the v2 allocator numbers a child's next book over the books that are not voided (Book 1 beside a
//     voided v1 Book 1), and that a failed audit insert leaves no void behind (one transaction).
// Registered in scripts/database-tests.json (first-book fixture): it runs in one transaction that it rolls back, in
// place of the fixture's stand-in schemas, so nothing is left for the next test. On its own, on in-process PGlite:
// PGLITE_MODULE=<path to @electric-sql/pglite/dist/index.js> node supabase/tests/admin_workbook_controls.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const file = (path) => readFileSync(resolve(ROOT, path), "utf8");
const migration = (name) => file(`supabase/migrations/${name}`);
const UNDER_TEST = "20261213222847_admin_workbook_controls.sql";
const PROBE = "scripts/admin-workbook-controls/hosted.sql";

/** The text from `start` (included) up to `end` (excluded, or the end of the file). */
const slice = (text, start, end) => {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `missing ${start}`);
  const to = end === undefined ? text.length : text.indexOf(end, from);
  assert.ok(to > from, `missing ${end}`);
  return text.slice(from, to);
};

/**
 * A script's own transaction as a savepoint, so it runs inside the caller's transaction and never commits it: its one
 * `begin;` line (with its isolation level, which a savepoint cannot set) and its one closing `commit;` or `rollback;` line.
 */
export function nested(text, name) {
  const open = /^begin(?: isolation level repeatable read)?;$/gm;
  assert.equal(text.match(open)?.length, 1, `${name} opens one transaction`);
  const end = text.match(/^(commit|rollback);$/gm);
  assert.equal(end?.length, 1, `${name} closes one transaction`);
  return text.replace(open, `savepoint ${name};`)
    .replace(/^(commit|rollback);$/m, end[0] === "commit;" ? `release savepoint ${name};` : `rollback to savepoint ${name};`);
}

/**
 * The checks, on `db`: `query(text, args)` answers the rows of one statement, `exec(text)` the rows of every statement
 * of a script. It runs inside a transaction the caller rolls back, so the migration's and the probe's own transactions
 * become savepoints (nested).
 */
async function check(db) {
  const one = async (text, args = []) => (await db.query(text, args))[0];
  await db.exec(file("scripts/admin-workbook-controls/fixture.sql"));
  await db.exec(slice(migration("20261208183257_workbook_v2_families.sql"), "create or replace function public.is_v2_family", "-- The family admin page"));
  await db.exec(slice(migration("20261202090000_workbook_v2_issued_history.sql"), "create or replace function public.workbook_v2_history_version", "-- Keep the installed item count"));
  await db.exec(slice(migration("20261207200000_bank_test_only_freeze.sql"), "create or replace function public.bank_write_level"));
  // The report and alert gates the migration patches, as their migrations wrote them.
  const checkout = migration("20261207192154_report_checkout_acceptance.sql");
  await db.exec(slice(checkout, "create function public.report_checkout_start(", "create function public.report_checkout_status("));
  await db.exec(slice(checkout, "create function public.report_checkout_eligible", "-- Use the existing parent/child index"));
  await db.exec(slice(checkout, "create function public.report_checkout_latest", "create function public.report_checkout_placement"));
  await db.exec(slice(migration("20261206053039_report_rushed_retake.sql"), "create function public.report_retake_status", "create function public.start_report_retake"));
  await db.exec(slice(migration("20261206051518_report_conversion_events.sql"), "create function public.insert_report_event", "create function public.record_report_event"));
  await db.exec(slice(migration("20261212185933_workbook_start_alerts.sql"), "create function public.claim_workbook_start_alerts", "revoke all on function public.claim_workbook_start_alerts"));

  await db.exec(nested(migration(UNDER_TEST), "uni407_migration"));
  await db.exec(nested(migration(UNDER_TEST), "uni407_migration_again"));
  const patched = (await one("select pg_get_functiondef('public.lock_printed_workbook()'::regprocedure) as d")).d;
  assert.equal(patched.split("UNI-407: a voided book is kept as history").length, 2, "the lock trigger is patched once after two applies");

  const counts = async () => one(`select (select count(*) from public.parents)::int as parents, (select count(*) from public.workbooks)::int as books,
    (select count(*) from public.workbook_audit)::int as audit, (select count(*) from public.bank_levels)::int as levels,
    (select count(*) from public.bank_level_audit)::int as level_audit, (select count(*) from public.child_bank_state)::int as starts`);
  const empty = await counts();

  assert.ok(file(PROBE).trimEnd().endsWith("rollback;"), "the hosted probe rolls back");
  const answer = (await db.exec(nested(file(PROBE), "uni407_probe"))).find((row) => row.status !== undefined);
  assert.equal(answer?.status, "passed");
  for (const step of ["grants and gates", "void refusals write nothing", "void writes its audit once", "a voided book is history and frees its number",
    "a voided book does not block the v2 start", "a saved v1-child decision is decided again after the void",
    "a voided book does not block the report gates or the start alert", "live refusals write nothing",
    "make live is bound to the frozen version the page read", "a fully frozen level goes live with its audit once",
    "start sheet refusals write nothing", "a test child start sheet with its audit once"]) {
    assert.ok(answer.checks.split(", ").includes(step), `probe step: ${step}`);
  }
  assert.deepEqual(await counts(), empty, "the probe leaves no synthetic row");

  // A function that leaves out a value the probe requires fails the probe: a missing value never passes a check.
  for (const [fn, value, missing, step] of [
    ["assessment_v2_commit_start(uuid,text,text)", "'committed', v_outcome = 'written', ", "", /v1_child_after_void/],
    ["admin_void_workbook(uuid,text,uuid,text)", "'at', v_at, 'number', w.number", "'at', v_at", /void \{/],
    ["report_retake_status(uuid,uuid)", "'available'", "'available_now'", /retake_open_book/],
    ["admin_make_bank_level_live(text,timestamp with time zone,uuid,integer,uuid,text)", ", 'snapshotVersion', v_snapshot.version);", ");", /live \{/],
  ]) {
    const body = (await one("select pg_get_functiondef($1::regprocedure) as d", [`public.${fn}`])).d;
    assert.ok(body.includes(value), `${fn} answers ${value}`);
    await db.exec("savepoint uni407_missing");
    await db.exec(body.replaceAll(value, missing));
    await assert.rejects(db.exec(nested(file(PROBE), "uni407_probe_missing")), step, `the probe passes ${fn} without ${value}`);
    await db.exec("rollback to savepoint uni407_missing");
  }

  // The v2 allocator numbers the next book over the books that are not voided.
  const P = "00000000-0000-4000-8000-000000000001";
  const C = "00000000-0000-4000-8000-000000000002";
  const V1 = "00000000-0000-4000-8000-000000000003";
  const W2 = "00000000-0000-4000-8000-000000000004";
  const ADMIN = "00000000-0000-4000-8000-000000000005";
  await db.exec(`
    insert into public.parents(id, name) values ('${P}', 'Synthetic');
    insert into public.test_accounts(parent_id) values ('${P}');
    insert into public.children(id, parent_id, first_name) values ('${C}', '${P}', 'Synthetic');
    insert into public.workbooks(id, parent_id, child_id, number, levels, status) values ('${V1}', '${P}', '${C}', 1, '{4}', 'approved');
  `);
  const allocate = async () => (await one(`select public.allocate_v2_workbook($1::jsonb) as a`, [JSON.stringify({
    childId: C, workbookId: W2, requestKey: `v2-first:${C}`, inputHash: "a".repeat(64), inputPath: `${P}/${W2}/${"a".repeat(64)}.json`,
    allocatedAt: "2026-12-13T00:00:00.000Z", allocation: {},
  })])).a;
  await db.exec("savepoint uni407_open_v1");
  assert.equal((await allocate()).workbookNumber, 2, "an open v1 Book 1 keeps the next book at number 2");
  await db.exec("rollback to savepoint uni407_open_v1");
  assert.equal((await one(`select public.admin_void_workbook($1, 'Moved to v2', $2, 'admin@example.invalid') as r`, [V1, ADMIN])).r.status, "voided");
  const allocated = await allocate();
  assert.equal(allocated.status, "allocated");
  assert.equal(allocated.workbookNumber, 1, "a voided v1 Book 1 frees number 1 for the v2 Book 1");
  // The v2 Book 1 row can take number 1 beside the voided v1 Book 1.
  await db.exec(`insert into public.workbooks(id, parent_id, child_id, number, levels, status) values ('${W2}', '${P}', '${C}', 1, '{4}', 'draft')`);

  // One transaction: when the audit insert fails, the void is rolled back with it.
  const V3 = "00000000-0000-4000-8000-000000000006";
  await db.exec(`insert into public.workbooks(id, parent_id, child_id, number, levels, status) values ('${V3}', '${P}', '${C}', 3, '{4}', 'approved')`);
  await db.exec("savepoint uni407_audit");
  await assert.rejects(db.query(`select public.admin_void_workbook($1, 'Moved to v2', $2, $3)`, [V3, ADMIN, "x".repeat(400)]), /actor_email/);
  await db.exec("rollback to savepoint uni407_audit");
  assert.equal((await one(`select status from public.workbooks where id = $1`, [V3])).status, "approved", "no void without its audit entry");
  assert.equal((await one(`select count(*)::int as n from public.workbook_audit where workbook_id = $1`, [V3])).n, 0);

  console.log("admin_workbook_controls: passed", answer.checks);
}

/** Every row of a pg answer: one result, or an array of them for a script. */
const rowsOf = (answer) => [answer].flat().flatMap((r) => r?.rows ?? []);

/** Registered test (scripts/database-tests.json): the first-book fixture's database, with its stand-in schemas set aside. */
export default async function run({ db }) {
  await db.query("begin");
  try {
    await db.query("set local statement_timeout = '30s'");
    await db.query(`drop schema if exists workbook_ops cascade; drop schema if exists auth cascade; drop schema public cascade;
      create schema public; grant usage on schema public to anon, authenticated, service_role`);
    await check({ query: async (text, args) => rowsOf(await db.query(text, args)), exec: async (text) => rowsOf(await db.query(text)) });
  } finally {
    await db.query("rollback");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const modulePath = process.env.PGLITE_MODULE ?? ".referral-tools/node_modules/@electric-sql/pglite/dist/index.js";
  const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
  const db = new PGlite();
  assert.equal((await db.query("show server_version_num")).rows[0].server_version_num.slice(0, 2), "17", "Supabase uses PostgreSQL 17");
  await db.query("begin");
  try {
    await check({ query: async (text, args) => (await db.query(text, args)).rows, exec: async (text) => (await db.exec(text)).flatMap((r) => r.rows) });
  } finally {
    await db.query("rollback");
    await db.close();
  }
}
