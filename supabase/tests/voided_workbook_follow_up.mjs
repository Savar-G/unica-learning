// UNI-407 follow-up: 20261213235959_voided_workbook_follow_up on PostgreSQL 17, after 20261213222847_admin_workbook_controls.
// No hosted URL, password or key, and no real family: every row is synthetic. It builds the minimal schema of
// scripts/admin-workbook-controls/fixture.sql and scripts/voided-workbook-follow-up/fixture.sql, adds the functions the
// follow-up patches or calls with their bodies from their migrations, applies 20261213222847, then
//   * reproduces the two review findings of #1750 on that schema: admin_production_books does not read the v2 Book 1 that
//     replaces voided v1 Books 1 and 2 (P1), and a voided book still takes a comment and an edit (P2);
//   * applies the follow-up twice (it must be safe to apply twice): the edit left queued on the book voided before it is
//     stopped once, and each gate is patched once;
//   * runs scripts/voided-workbook-follow-up/hosted.sql, the rolled-back probe the coordinator also runs on the hosted
//     database, checks that every step passed and that no synthetic row is left;
//   * checks the v2 Book 1 case, which the hosted probe leaves out (a hosted v2 row needs a frozen bank snapshot).
// Registered in scripts/database-tests.json (first-book fixture): it runs in one transaction that it rolls back, in place
// of the fixture's stand-in schemas, so nothing is left for the next test. On its own, on in-process PGlite:
// PGLITE_MODULE=<path to @electric-sql/pglite/dist/index.js> node supabase/tests/voided_workbook_follow_up.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const file = (path) => readFileSync(resolve(ROOT, path), "utf8");
const migration = (name) => file(`supabase/migrations/${name}`);
const PRIOR = "20261213222847_admin_workbook_controls.sql";
const UNDER_TEST = "20261213235959_voided_workbook_follow_up.sql";
const PROBE = "scripts/voided-workbook-follow-up/hosted.sql";

/** The text from `start` (included) up to `end` (excluded, or the end of the file). */
const slice = (text, start, end) => {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `missing ${start}`);
  const to = end === undefined ? text.length : text.indexOf(end, from);
  assert.ok(to > from, `missing ${end}`);
  return text.slice(from, to);
};

/** A script's own transaction as a savepoint, so it runs inside the caller's transaction and never commits it. */
function nested(text, name) {
  assert.equal(text.match(/^begin;$/gm)?.length, 1, `${name} opens one transaction`);
  const end = text.match(/^(commit|rollback);$/gm);
  assert.equal(end?.length, 1, `${name} closes one transaction`);
  return text.replace(/^begin;$/m, `savepoint ${name};`)
    .replace(/^(commit|rollback);$/m, end[0] === "commit;" ? `release savepoint ${name};` : `rollback to savepoint ${name};`);
}

/** The functions 20261213222847 patches, from their migrations, as supabase/tests/admin_workbook_controls.mjs loads them. */
async function priorFunctions(db) {
  await db.exec(slice(migration("20261208183257_workbook_v2_families.sql"), "create or replace function public.is_v2_family", "-- The family admin page"));
  await db.exec(slice(migration("20261202090000_workbook_v2_issued_history.sql"), "create or replace function public.workbook_v2_history_version", "-- Keep the installed item count"));
  await db.exec(slice(migration("20261207200000_bank_test_only_freeze.sql"), "create or replace function public.bank_write_level"));
  const checkout = migration("20261207192154_report_checkout_acceptance.sql");
  await db.exec(slice(checkout, "create function public.report_checkout_start(", "create function public.report_checkout_status("));
  await db.exec(slice(checkout, "create function public.report_checkout_eligible", "-- Use the existing parent/child index"));
  await db.exec(slice(checkout, "create function public.report_checkout_latest", "create function public.report_checkout_placement"));
  await db.exec(slice(migration("20261206053039_report_rushed_retake.sql"), "create function public.report_retake_status", "create function public.start_report_retake"));
  await db.exec(slice(migration("20261206051518_report_conversion_events.sql"), "create function public.insert_report_event", "create function public.record_report_event"));
  await db.exec(slice(migration("20261212185933_workbook_start_alerts.sql"), "create function public.claim_workbook_start_alerts", "revoke all on function public.claim_workbook_start_alerts"));
}

/** The functions the follow-up patches or the probe calls, as their newest migrations wrote them, with their grants. */
async function functions(db) {
  const routing = migration("20261107042155_workbook_comment_routing.sql");
  const ledger = migration("20261102_workbook_edit_call_ledger.sql");
  const layout = migration("20261107051924_workbook_layout_repair_contracts.sql");
  const parts = [
    slice(migration("20261011_add_admin_area.sql"), "create function public.is_admin()", "-- Tables parents cannot read"),
    slice(migration("20261110213908_admin_production_reads.sql"), "create or replace function public.admin_production_runs()", "create or replace function public.admin_latest_draft_revisions"),
    slice(ledger, "create table public.workbook_edit_calls (", "alter table public.workbook_edit_calls enable"),
    slice(routing, "create function public.workbook_comment_route", "revoke all on function public.workbook_comment_route"),
    slice(routing, "CREATE OR REPLACE FUNCTION public.save_workbook_comment", "CREATE OR REPLACE FUNCTION public.claim_workbook_edit"),
    slice(routing, "CREATE OR REPLACE FUNCTION public.claim_workbook_edit", "CREATE OR REPLACE FUNCTION public.send_workbook_comments"),
    slice(routing, "CREATE OR REPLACE FUNCTION public.send_workbook_comments", "-- Compare task and scoring fields"),
    slice(routing, "create function public.workbook_edit_target_value", "revoke all on function public.workbook_edit_target_value"),
    slice(routing, "CREATE OR REPLACE FUNCTION public.finish_workbook_question_edit_checked", "create function public.finish_workbook_edit("),
    slice(routing, "create function public.finish_workbook_edit(", "revoke all on function public.finish_workbook_edit("),
    slice(migration("20261102_workbook_edit.sql"), "create function public.queue_workbook_edit(", "create function public.claim_workbook_edit("),
    slice(migration("20261102_workbook_edit_legacy_frame.sql"), "create or replace function public.frame_workbook_edit"),
    slice(migration("20261102_workbook_edit_recovery.sql"), "create or replace function public.checkpoint_workbook_edit", "-- Verify comment insert"),
    slice(ledger, "create function public.reserve_workbook_edit_call", "revoke all on function public.reserve_workbook_edit_call"),
    slice(ledger, "create function public.workbook_edit_call_pending()"),
    slice(layout, "create or replace function public.queue_workbook_layout_edit", "revoke all on function public.queue_workbook_layout_edit"),
    slice(layout, "create or replace function public.finish_workbook_layout_edit", "revoke all on function public.finish_workbook_layout_edit"),
    slice(migration("20261107042201_workbook_layout_review.sql"), "create function public.claim_workbook_layout_edit", "revoke all on function public.claim_workbook_layout_edit"),
  ];
  for (const part of parts) await db.exec(part);
  // The hosted grants: the admin reads to signed-in users, the edit and worker calls to the service role only, and the
  // checked question finish to no client.
  await db.exec(`
    grant all on public.workbook_edit_calls to service_role; grant select on public.workbook_edit_calls to authenticated;
    revoke execute on function public.is_admin(), public.admin_production_runs(), public.admin_production_books() from public, anon;
    grant execute on function public.is_admin(), public.admin_production_runs(), public.admin_production_books() to authenticated;
    do $grants$ declare fn text; begin
      foreach fn in array array['public.save_workbook_comment(uuid,integer,jsonb,uuid,text,boolean)', 'public.send_workbook_comments(uuid,integer,uuid,text,text)',
        'public.queue_workbook_edit(uuid,integer,integer,integer,text,text,jsonb,uuid,text,text)', 'public.claim_workbook_edit(uuid,uuid,text)',
        'public.finish_workbook_edit(uuid,uuid,jsonb,jsonb,jsonb,text)', 'public.frame_workbook_edit(uuid,uuid,jsonb)', 'public.checkpoint_workbook_edit(uuid,uuid,integer,jsonb)',
        'public.release_workbook_edit(uuid,uuid)', 'public.reserve_workbook_edit_call(uuid,uuid,integer,text,text,text)',
        'public.complete_workbook_edit_call(uuid,uuid,integer,text,text,text,integer,jsonb)', 'public.queue_workbook_layout_edit(uuid,integer,jsonb,uuid,text)',
        'public.finish_workbook_layout_edit(uuid,uuid,jsonb,jsonb,text)', 'public.claim_workbook_layout_edit(uuid,uuid)'] loop
        execute format('revoke all on function %s from public, anon, authenticated', fn);
        execute format('grant execute on function %s to service_role', fn);
      end loop;
      revoke all on function public.finish_workbook_question_edit_checked(uuid,uuid,jsonb,jsonb,jsonb,text) from public, anon, authenticated, service_role;
      revoke all on function public.workbook_comment_route(jsonb,text,text) from public, anon, authenticated;
      grant execute on function public.workbook_comment_route(jsonb,text,text) to service_role;
    end $grants$;
  `);
}

/** The schema and functions as they were before the follow-up, with 20261213222847 applied. Needs an open transaction. */
export async function install(db) {
  await db.exec(file("scripts/admin-workbook-controls/fixture.sql"));
  await db.exec(file("scripts/voided-workbook-follow-up/fixture.sql"));
  await priorFunctions(db);
  await functions(db);
  await db.exec(nested(migration(PRIOR), "uni407_prior"));
}

/** The checks, on `db`, inside a transaction the caller rolls back. */
async function check(db) {
  const one = async (text, args = []) => (await db.query(text, args))[0];
  await install(db);

  const P = "00000000-0000-4000-8000-000000000101", ADMIN = "00000000-0000-4000-8000-000000000102";
  const C = "00000000-0000-4000-8000-000000000103", B1 = "00000000-0000-4000-8000-000000000104", B2 = "00000000-0000-4000-8000-000000000105";
  const V2 = "00000000-0000-4000-8000-000000000106", CE = "00000000-0000-4000-8000-000000000107", WE = "00000000-0000-4000-8000-000000000108";
  const draft = (id, child) => JSON.stringify({ id, childId: child, pages: [{ number: 1, content: { kind: "day", id: "Probe" }, questions: [{ number: 1, package: { text: "Add 2 and 3.", answer: 5 } }] }] });
  await db.exec(`
    insert into auth.users(id, email) values ('${P}', 'p@example.invalid'), ('${ADMIN}', 'a@example.invalid');
    insert into public.admin_users(user_id, email, name) values ('${ADMIN}', 'a@example.invalid', 'Synthetic admin');
    insert into public.parents(id, name) values ('${P}', 'Synthetic');
    insert into public.test_accounts(parent_id) values ('${P}');
    insert into public.children(id, parent_id, first_name) values ('${C}', '${P}', 'Replaced'), ('${CE}', '${P}', 'Edited');
    insert into public.workbook_drafts(id, parent_id, child_id, number, draft) values ('${WE}', '${P}', '${CE}', 1, '${draft(WE, CE)}');
    insert into public.workbooks(id, parent_id, child_id, number, levels, status) values
      ('${B1}', '${P}', '${C}', 1, '{4}', 'approved'), ('${B2}', '${P}', '${C}', 2, '{4}', 'approved'), ('${WE}', '${P}', '${CE}', 1, '{4}', 'approved');
    insert into public.workbook_draft_revisions(draft_id, revision, parent_id, child_id, kind, content, rendering)
      values ('${WE}', 1, '${P}', '${CE}', 'generated', null, '{"pages":[]}');
  `);
  for (const id of [B1, B2, WE]) assert.equal((await one(`select public.admin_void_workbook($1, 'Moved to v2', $2, 'a@example.invalid') as r`, [id, ADMIN])).r.status, "voided");
  // The v2 Book 1 that replaces the voided v1 Books 1 and 2.
  await db.exec(`insert into public.workbooks(id, parent_id, child_id, number, levels, status, generator) values ('${V2}', '${P}', '${C}', 1, '{4}', 'draft', 'v2')`);
  const asAdmin = async (text) => {
    await db.exec(`savepoint uni407_admin; select set_config('request.jwt.claim.sub', '${ADMIN}', true); set local role authenticated;`);
    try { return (await db.query(text)).map((row) => row.id).sort(); } finally { await db.exec("rollback to savepoint uni407_admin"); }
  };
  const books = () => asAdmin(`select id from public.admin_production_books() where child_id = '${C}'`);

  // The findings, before the follow-up. P1: the floor is the voided Book 2, so the v2 Book 1 is not read.
  assert.deepEqual(await books(), [B2], "P1 reproduced: only the voided Book 2 is read, not the v2 Book 1");
  // P2: the voided book still takes a comment and an edit, and the edit stays queued for a worker.
  const comment = (await one(`select public.save_workbook_comment($1, 1, $2::jsonb, $3, 'a@example.invalid') as r`,
    [WE, JSON.stringify({ page: 1, question: 1, x: 0.5, y: 0.5, note: "Use apples" }), ADMIN])).r;
  assert.equal(comment.status, "saved", "P2 reproduced: a voided book takes a comment");
  const sent = (await one(`select public.send_workbook_comments($1, 1, $2, 'a@example.invalid', 'mac') as r`, [WE, ADMIN])).r;
  assert.equal(sent.status, "queued", "P2 reproduced: a voided book's comments are sent to the question writer");

  await db.exec(nested(migration(UNDER_TEST), "uni407_follow_up"));
  await db.exec(nested(migration(UNDER_TEST), "uni407_follow_up_again"));
  for (const [fn, text] of [["public.save_workbook_comment(uuid,integer,jsonb,uuid,text,boolean)", "UNI-407: a voided book takes no comment."],
    ["public.send_workbook_comments(uuid,integer,uuid,text,text)", "UNI-407: a voided book sends no comments"],
    ["public.finish_workbook_layout_edit(uuid,uuid,jsonb,jsonb,text)", "'printed','shipped','voided'"]]) {
    const body = (await one(`select pg_get_functiondef($1::regprocedure) as d`, [fn])).d;
    assert.equal(body.split(text).length, 2, `${fn} is patched once after two applies`);
  }
  // The edit queued on the book voided before the follow-up is stopped once, with its sent comment.
  assert.deepEqual(await one(`select status, error from public.workbook_edits where id = $1`, [sent.id]),
    { status: "failed", error: "This workbook was voided. The edit stopped." });
  assert.equal((await one(`select status from public.workbook_comments where id = $1`, [comment.id])).status, "failed");
  assert.equal((await one(`select public.claim_workbook_edit($1, gen_random_uuid(), 'mac') as r`, [sent.id])).r, false, "no worker claims it");

  const counts = async () => one(`select (select count(*) from public.parents)::int as parents, (select count(*) from public.workbooks)::int as books,
    (select count(*) from public.workbook_runs)::int as runs, (select count(*) from public.workbook_drafts)::int as drafts,
    (select count(*) from public.workbook_draft_revisions)::int as revisions, (select count(*) from public.workbook_comments)::int as comments,
    (select count(*) from public.workbook_edits)::int as edits, (select count(*) from public.workbook_audit)::int as audit`);
  const before = await counts();
  assert.ok(file(PROBE).trimEnd().endsWith("rollback;"), "the hosted probe rolls back");
  const answer = (await db.exec(nested(file(PROBE), "uni407_follow_up_probe"))).find((row) => row.status !== undefined);
  assert.equal(answer?.status, "passed");
  for (const step of ["grants and gates", "a replacement book 1 is read with the voided books and their runs", "a child with every book voided reads every book and run",
    "a child with no voided book reads from its highest book", "an open book takes comments and edits",
    "the void stops the claimed batch and names it in its audit", "no worker call goes on with a stopped batch", "a voided book refuses every comment and edit",
    "a printed book keeps its own refusals", "a voided book's running batch fails at either finish"]) {
    assert.ok(answer.checks.split(", ").includes(step), `probe step: ${step}`);
  }
  assert.deepEqual(await counts(), before, "the probe leaves no synthetic row");

  // P1 fixed: the v2 Book 1 is read with the voided books.
  assert.deepEqual(await books(), [B1, B2, V2].sort(), "the v2 Book 1 is read beside the voided v1 Books 1 and 2");
  console.log("voided_workbook_follow_up: passed", answer.checks);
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
