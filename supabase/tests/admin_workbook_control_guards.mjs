// UNI-407 review follow-up: 20261217174700_admin_workbook_control_guards on PostgreSQL, after 20261213222847 and
// 20261213235959. No hosted URL, password or key, and no real family: every row is synthetic. On the schema of
// supabase/tests/voided_workbook_follow_up.mjs, with the numbering and approval functions from their migrations, it
//   * reproduces each review finding of #1750 on the two deployed migrations;
//   * applies the migration twice (it must be safe to apply twice) and checks its one-time repair;
//   * runs scripts/admin-workbook-controls/guards-hosted.sql and the two earlier hosted probes again after it;
//   * on a native cluster, runs the two races (leaving the v2 group during a start, and void against a repeated approval)
//     and the alert count's snapshot in separate sessions of a throwaway database, before and after the migration.
// Registered in scripts/database-tests.json (first-book fixture). On its own, on in-process PGlite (one session, no races):
// PGLITE_MODULE=<path to @electric-sql/pglite/dist/index.js> node supabase/tests/admin_workbook_control_guards.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nested } from "./admin_workbook_controls.mjs";
import { install } from "./voided_workbook_follow_up.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const file = (path) => readFileSync(resolve(ROOT, path), "utf8");
const migration = (name) => file(`supabase/migrations/${name}`);
const DEPLOYED = "20261213235959_voided_workbook_follow_up.sql";
const UNDER_TEST = "20261217174700_admin_workbook_control_guards.sql";
const CONTROLS_PROBE = "scripts/admin-workbook-controls/hosted.sql";
const PROBES = ["scripts/admin-workbook-controls/guards-hosted.sql", CONTROLS_PROBE, "scripts/voided-workbook-follow-up/hosted.sql"];
const ADMIN = "00000000-0000-4000-8000-000000000201";
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** One whole function of a migration, up to the end of its body. */
function fn(source, name) {
  const body = migration(source).match(new RegExp(`create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\nend \\$\\$;`))?.[0];
  assert.ok(body, `missing ${name} in ${source}`);
  return body;
}

/** The deployed state: both migrations, and the functions and columns only this follow-up reads. Needs an open transaction. */
async function deployed(db) {
  await install(db);
  await db.exec(`
    alter table public.workbook_runs alter column status set default 'queued', add column step text, add column attempts smallint not null default 0,
      add column lease uuid, add column heartbeat_at timestamptz, add column started_at timestamptz, add column error text,
      add column resumes smallint not null default 0, add column started_by uuid, add column started_by_email text;
  `);
  await db.exec(fn("20261127034500_workbook_v2_publish_hardening.sql", "start_workbook_run"));
  await db.exec(fn("20261127034500_workbook_v2_publish_hardening.sql", "write_workbook"));
  await db.exec(fn("20261105_workbook_print_contract_lock.sql", "apply_workbook_print_contract"));
  await db.exec(fn("20261104_workbook_print_contract.sql", "approve_workbook_draft"));
  await db.exec(fn("20261208183257_workbook_v2_families.sql", "admin_set_v2_family"));
  await db.exec("create or replace function public.assert_family_writable(uuid) returns void language sql as 'select'");
  await db.exec(nested(migration(DEPLOYED), "uni407_deployed"));
  await db.exec(`insert into auth.users(id, email) values ('${ADMIN}', 'a@example.invalid');
    insert into public.admin_users(user_id, email, name) values ('${ADMIN}', 'a@example.invalid', 'Synthetic admin')`);
}

const book = (draft, child, number = 1) => JSON.stringify({ id: draft, childId: child, number, levels: [4], pages: [] });

/** The calls the checks make, each answering the function's own result. */
function calls(db) {
  const one = async (text, args = []) => (await db.query(text, args))[0];
  const call = async (text, args) => (await one(`select ${text} as r`, args)).r;
  return {
    one,
    voidBook: (workbook) => call("public.admin_void_workbook($1, 'Moved to v2', $2, 'a@example.invalid')", [workbook, ADMIN]),
    approve: (draft, child, number) => call("public.approve_workbook_draft($1, 1, $2::jsonb, 1::smallint, $3, 'a@example.invalid')", [draft, book(draft, child, number), ADMIN]),
    startRun: (child) => call("public.start_workbook_run($1, $2, 'a@example.invalid', 2, 360)", [child, ADMIN]),
    commitStart: (attempt) => call("public.assessment_v2_commit_start($1, 'ps-7a', repeat('1', 64))", [attempt]),
    live: (snapshot, version) => call("public.admin_make_bank_level_live('guards', now() - interval '1 day', $1, $2, $3, 'a@example.invalid')", [snapshot, version, ADMIN]),
    setStart: (child) => call("public.admin_set_child_start_sheet($1, 'guards', 'P-7', 'ps-7a', repeat('1', 64), $2, 'a@example.invalid')", [child, ADMIN]),
  };
}

/** A family with one child per id, each with an approved v1 Book 1 (the workbook's id is its draft's). */
async function family(db, parent, children, { test = true } = {}) {
  await db.exec(`insert into auth.users(id, email) values ('${parent}', 'p@example.invalid');
    insert into public.parents(id, name) values ('${parent}', 'Synthetic');
    insert into public.${test ? "test_accounts(parent_id, marked_at) values" : "workbook_v2_families(parent_id, added_at) values"} ('${parent}', now() - interval '1 day')`);
  for (const [child, draft] of children) {
    const content = JSON.stringify({ id: draft, childId: child, pages: [{ number: 1, content: { kind: "day", id: "Probe" }, questions: [{ number: 1, package: { text: "Add 2 and 3.", answer: 5 } }] }] });
    await db.exec(`insert into public.children(id, parent_id, first_name) values ('${child}', '${parent}', 'Synthetic');
      insert into public.workbook_drafts(id, parent_id, child_id, number, draft) values ('${draft}', '${parent}', '${child}', 1, '${content}');
      insert into public.workbook_draft_revisions(draft_id, revision, parent_id, child_id, kind, rendering) values ('${draft}', 1, '${parent}', '${child}', 'generated', '{"pages":[]}');
      insert into public.workbooks(id, parent_id, child_id, number, levels, status) values ('${draft}', '${parent}', '${child}', 1, '{4}', 'approved')`);
  }
}

/** A live level whose topic P-7 starts at ps-7a, and a completed attempt of the child placed there. */
async function level(db) {
  await db.exec(`insert into public.bank_levels(id, display_name, position, status) values ('guards', 'P', 900, 'draft');
    insert into public.bank_snapshots(id, level_id, version, content_hash) values ('${id(301)}', 'guards', 1, repeat('1', 64));
    insert into public.bank_snapshot_items(snapshot_id, kind, key, content) values
      ('${id(301)}', 'topic', 'topic-7', '{"code":"P-7","sheets":["ps-7a"]}'), ('${id(301)}', 'sheet', 'ps-7a', '{"id":"ps-7a"}');
    update public.bank_levels set status = 'live' where id = 'guards'`);
}
const attempt = (db, key, parent, child) => db.exec(`insert into public.assessment_v2_attempts(id, status, completed_at, claimed_at, result, parent_id, child_id)
  values ('${key}', 'completed', now() - interval '1 hour', now() - interval '1 hour', '{"status":"placed","start":{"levelId":"guards","topicId":"P-7"}}', '${parent}', '${child}')`);

/** The single-session checks, on `db`, inside a transaction the caller rolls back. */
async function check(db) {
  const { one, voidBook, approve, startRun, live, setStart } = calls(db);
  await deployed(db);
  const P = id(1), NUM = id(2), STOP = id(3), KEEP = id(4), PAST = id(5);
  const B_NUM = id(12), B_STOP = id(13), B_KEEP = id(14), B_PAST = id(15), D_SAME = id(16);
  await family(db, P, [[NUM, B_NUM], [STOP, B_STOP], [KEEP, B_KEEP], [PAST, B_PAST]]);
  await level(db);
  await db.exec(`insert into public.workbook_drafts(id, parent_id, child_id, number, draft) values ('${D_SAME}', '${P}', '${KEEP}', 1, '{}');
    insert into public.workbook_draft_revisions(draft_id, revision, parent_id, child_id, kind, rendering) values ('${D_SAME}', 1, '${P}', '${KEEP}', 'generated', '{"pages":[]}');
    insert into public.child_bank_state(child_id, parent_id, level_id, start_sheet_id, level_test_state, created_at) values
      ('${PAST}', '${P}', 'guards', 'ps-7a', 'passed', now() - interval '1 day'), ('${PAST}', '${P}', 'guards-next', 'qs-1a', 'not-due', now())`);
  assert.equal((await voidBook(B_NUM)).status, "voided");
  const undone = async (run) => {
    await db.exec("savepoint uni407_undone");
    try { return await run(); } finally { await db.exec("rollback to savepoint uni407_undone"); }
  };
  const nextNumber = () => undone(async () => (await one("select number from public.workbook_runs where id = $1", [(await startRun(NUM)).run])).number);
  const sameNumber = async () => (await undone(() => approve(D_SAME, KEEP))).reason;
  const stale = async () => {
    await db.exec(`insert into public.bank_snapshots(id, level_id, version, content_hash) values ('${id(302)}', 'guards', 2, repeat('2', 64))`);
    return live(id(301), 1);
  };

  // The findings, on the deployed migrations.
  assert.equal(await nextNumber(), 2, "reproduced: the v1 run after a voided Book 1 is numbered 2");
  assert.equal(await sameNumber(), "a value is already used (workbooks_child_number_open_key)", "reproduced: the reason names the new index");
  assert.equal((await undone(stale)).status, "already", "reproduced: a request for version 1 answers already while version 2 is the newest");
  assert.equal((await setStart(PAST)).status, "already", "reproduced: a start already passed answers already");
  // A void whose running batch was checkpointed as pending leaves its comment pending, and so it is before the repair.
  const sent = {};
  for (const draft of [B_STOP, B_KEEP]) {
    const save = async (note) => (await one(`select public.save_workbook_comment($1, 1, $2::jsonb, $3, 'a@example.invalid') as r`,
      [draft, JSON.stringify({ page: 1, question: 1, x: 0.5, y: 0.5, note }), ADMIN])).r.id;
    const comment = await save("Use apples");
    const batch = (await one("select public.send_workbook_comments($1, 1, $2, 'a@example.invalid', 'mac') as r", [draft, ADMIN])).r.id;
    sent[draft] = { batch, comment, unsent: await save("Use pears") };
    await db.query("select public.claim_workbook_edit($1, $2, 'mac')", [batch, id(401)]);
    assert.equal((await one(`select public.checkpoint_workbook_edit($1, $2, 1, '{"pending":true}') as r`, [batch, id(401)])).r, true);
  }
  const comment = (key) => one("select status, error from public.workbook_comments where id = $1", [key]);
  await db.query("select public.finish_workbook_edit($1, $2, '{}', '{}', '[]', 'Too many tries.')", [sent[B_KEEP].batch, id(401)]);
  assert.equal((await voidBook(B_STOP)).status, "voided");
  assert.equal((await comment(sent[B_STOP].comment)).status, "pending", "reproduced: the stopped comment is pending again");

  await db.exec(nested(migration(UNDER_TEST), "uni407_guards"));
  await db.exec(nested(migration(UNDER_TEST), "uni407_guards_again"));
  for (const name of ["assessment_v2_commit_start", "approve_workbook_draft", "workbook_edit_call_pending"]) {
    const body = (await one("select pg_get_functiondef(oid) as d from pg_proc where proname = $1", [name])).d;
    assert.equal(body.split("-- UNI-407: ").length - 1, name === "assessment_v2_commit_start" ? 2 : 1, `${name} is patched once after two applies`);
  }
  assert.equal(await nextNumber(), 1, "a voided Book 1 frees number 1");
  assert.equal(await sameNumber(), "the child already has workbook 1");
  const refused = await undone(stale);
  assert.equal(refused.status, "refused");
  assert.match(refused.reason, /frozen again .*version 2/);
  assert.equal((await live(id(301), 1)).status, "already", "a retry of the newest version succeeds");
  assert.equal((await setStart(PAST)).code, "has-start");
  assert.deepEqual(await comment(sent[B_STOP].comment), { status: "failed", error: "This workbook was voided. The edit stopped." }, "the repair fails the stopped comment");
  assert.equal((await comment(sent[B_STOP].unsent)).status, "pending", "a comment never sent is not repaired");
  assert.equal((await comment(sent[B_KEEP].comment)).status, "pending", "a live book keeps its pending retry");
  // First approval and reapproval after an edit keep working.
  await db.exec(`update public.workbooks set status = 'draft' where id = '${B_KEEP}'`);
  assert.deepEqual(await approve(B_KEEP, KEEP), { status: "approved", workbookId: B_KEEP });
  assert.equal((await approve(id(999), KEEP)).reason, "the draft is not known");

  const counts = () => one(`select (select count(*) from public.parents)::int as parents, (select count(*) from public.workbooks)::int as books,
    (select count(*) from public.workbook_runs)::int as runs, (select count(*) from public.workbook_comments)::int as comments,
    (select count(*) from public.workbook_audit)::int as audit, (select count(*) from public.bank_levels)::int as levels,
    (select count(*) from public.child_bank_state)::int as starts`);
  const before = await counts();
  for (const probe of PROBES) {
    const answer = (await db.exec(nested(file(probe), "uni407_guards_probe"))).find((row) => row.status !== undefined);
    assert.equal(answer?.status, "passed", probe);
    if (probe === PROBES[0]) console.log("admin_workbook_control_guards: passed", answer.checks);
  }
  assert.deepEqual(await counts(), before, "the probes leave no synthetic row");

  // A migration that finds a deployed rule missing stops.
  await db.exec("savepoint uni407_rule");
  await db.exec("create or replace function public.report_checkout_eligible(p_child uuid) returns boolean language sql as 'select true'");
  await assert.rejects(db.exec(nested(migration(UNDER_TEST), "uni407_guards_rule")), /report_checkout_eligible\(uuid\) does not hold its rule/);
  await db.exec("rollback to savepoint uni407_rule");
}

/** The two-session checks, in a throwaway database of the same native cluster. */
async function races(fixture) {
  const name = "uni407_guards";
  const clients = [];
  const connect = async () => {
    const client = new fixture.constructor({ host: fixture.host, port: fixture.port, user: fixture.user, database: name });
    clients.push(client);
    await client.connect();
    await client.query("set statement_timeout = '10s'");
    return wrap(client);
  };
  await fixture.query(`create database ${name}`);
  try {
    const [a, b, gate] = [await connect(), await connect(), await connect()];
    const pid = async (db) => (await db.query("select pg_backend_pid() as p"))[0].p;
    const [pa, pb, pg] = [await pid(a), await pid(b), await pid(gate)];
    const watch = await connect();
    /** Waits until `waiting` waits for one of `holders`. */
    const blocked = async (waiting, ...holders) => {
      for (const end = Date.now() + 5000; Date.now() < end; await new Promise((done) => setTimeout(done, 10))) {
        if ((await watch.query("select pg_blocking_pids($1) && $2::int[] as r", [waiting, holders]))[0].r) return;
      }
      assert.fail("the expected lock wait was not seen");
    };
    await a.exec("begin");
    await deployed(a);
    await level(a);
    await a.exec("commit");
    const outcome = async (key) => (await watch.query("select start_outcome as o from public.assessment_v2_attempts where id = $1", [key]))[0].o;
    const leave = async (db, parent) => {
      await db.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', false)`);
      return db.query("select public.admin_set_v2_family($1, false)", [parent]);
    };
    const member = async (parent) => (await watch.query("select public.is_v2_family($1) as r", [parent]))[0].r;

    /** A v2 family's child whose start was decided v1-child and whose book is voided since. */
    const restart = async (n) => {
      const parent = id(n), child = id(n + 1), draft = id(n + 2), key = id(n + 3);
      await family(a, parent, [[child, draft]], { test: false });
      await attempt(a, key, parent, child);
      assert.equal((await calls(a).commitStart(key)).outcome, "v1-child");
      assert.equal((await calls(a).voidBook(draft)).status, "voided");
      return { parent, child, key };
    };
    /** The family leaves while its start waits for the bank lock, after the group was read. */
    const leaveDuringStart = async (n) => {
      const f = await restart(n);
      await gate.exec("begin; select pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'))");
      const start = calls(a).commitStart(f.key);
      await blocked(pa, pg);
      let left = false;
      const leaving = leave(b, f.parent).then(() => { left = true; });
      // The old start does not hold the group row, so the family leaves at once; the new one makes it wait.
      await Promise.race([leaving, blocked(pb, pa)]);
      const early = left;
      await gate.exec("commit");
      const answer = await start;
      await leaving;
      assert.equal(await member(f.parent), false);
      return { early, outcome: answer.outcome };
    };
    /** The family is leaving, not yet committed, when its start is asked for. */
    const startDuringLeave = async (n) => {
      const f = await restart(n);
      await b.exec("begin");
      await leave(b, f.parent);
      let done = false;
      const start = calls(a).commitStart(f.key).then((r) => { done = true; return r; });
      await Promise.race([start, blocked(pa, pb)]);
      const waited = !done;
      await b.exec("commit");
      await start;
      return { waited, outcome: await outcome(f.key) };
    };
    /** A repeated approval and a void of the same approved book, the approval stopped after its first locks. */
    const approveDuringVoid = async (n) => {
      const parent = id(n), child = id(n + 1), draft = id(n + 2);
      await family(a, parent, [[child, draft]]);
      await gate.exec("begin; lock table public.workbook_draft_revisions in access exclusive mode");
      const approval = calls(a).approve(draft, child);
      await blocked(pa, pg);
      const voiding = calls(b).voidBook(draft);
      await blocked(pb, pa);
      await gate.exec("commit");
      const settled = await Promise.allSettled([approval, voiding]);
      return { codes: settled.map((s) => s.reason?.code ?? null), approval: settled[0].value, voiding: settled[1].value };
    };
    /** What one start, committed between two counts of the alert in the opening of `probe`, does to the second count. */
    const alertCounts = async (n, open) => {
      const parent = id(n), child = id(n + 1), key = id(n + 3);
      await a.exec(`insert into auth.users(id) values ('${parent}'); insert into public.parents(id) values ('${parent}');
        insert into public.workbook_v2_families(parent_id, added_at) values ('${parent}', now() - interval '1 day');
        insert into public.children(id, parent_id) values ('${child}', '${parent}')`);
      await attempt(a, key, parent, child);
      const count = async () => (await b.query("select (public.claim_workbook_start_alerts(false)->>'count')::int as n"))[0].n;
      await b.exec(open);
      const first = await count();
      assert.equal((await calls(a).commitStart(key)).outcome, "written");
      const second = await count();
      await b.exec("rollback");
      return second - first;
    };

    assert.deepEqual(await leaveDuringStart(1100), { early: true, outcome: "written" }, "reproduced: a start is written after the family left the group");
    assert.deepEqual(await startDuringLeave(1200), { waited: false, outcome: "written" }, "reproduced: a start does not wait for a removal in progress");
    const cycle = await approveDuringVoid(1300);
    assert.deepEqual(cycle.codes.filter(Boolean), ["40P01"], "reproduced: the void and the approval deadlock");
    assert.equal(await alertCounts(1400, "begin"), -1, "reproduced: another family's start changes the second count");

    for (let applied = 0; applied < 2; applied++) await a.exec(migration(UNDER_TEST));

    assert.deepEqual(await leaveDuringStart(2100), { early: false, outcome: "written" }, "the family leaves only after its start committed");
    assert.deepEqual(await startDuringLeave(2200), { waited: true, outcome: "v1-child" }, "a removal that came first leaves no start");
    const serial = await approveDuringVoid(2300);
    assert.deepEqual(serial.codes, [null, null], "the void and the approval do not deadlock");
    assert.deepEqual(serial.approval, { status: "refused", reason: "the workbook id is already used" });
    assert.equal(serial.voiding.status, "voided");
    const open = file(CONTROLS_PROBE).match(/^begin\b.*;$/m)?.[0];
    assert.equal(await alertCounts(2400, open), 0, "the controls probe counts in one snapshot");
    // Each hosted probe as it runs there: its own transaction, on a committed schema.
    for (const probe of PROBES) {
      assert.equal((await a.exec(file(probe))).find((row) => row.status !== undefined)?.status, "passed", probe);
    }
    console.log("admin_workbook_control_guards: passed races, leaving the v2 group, void against approve, one alert snapshot");
  } finally {
    await Promise.allSettled(clients.map((client) => client.end()));
    await fixture.query(`drop database if exists ${name} with (force)`);
  }
}

/** Every row of a pg answer: one result, or an array of them for a script. */
const rowsOf = (answer) => [answer].flat().flatMap((r) => r?.rows ?? []);
const wrap = (client) => ({ query: async (text, args) => rowsOf(await client.query(text, args)), exec: async (text) => rowsOf(await client.query(text)) });

/** Registered test (scripts/database-tests.json): the first-book fixture's database, with its stand-in schemas set aside. */
export default async function run({ db }) {
  await db.query("begin");
  try {
    await db.query("set local statement_timeout = '30s'");
    await db.query(`drop schema if exists workbook_ops cascade; drop schema if exists auth cascade; drop schema public cascade;
      create schema public; grant usage on schema public to anon, authenticated, service_role`);
    await check(wrap(db));
  } finally {
    await db.query("rollback");
  }
  await races(db);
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
