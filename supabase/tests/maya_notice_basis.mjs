import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";

const CHANGE = "20261222200000_maya_notice_basis.sql";
const VOICE = "20261222180000_maya_memory_notice.sql";
const NOW = "2026-12-22", MEMORY = "2026-12-20", OLD = "2026-11-12";
const VERSION_CHECK = `$sql$if p_notice is distinct from '${MEMORY}' or p_version is null then return null; end if;$sql$`;
const NEW_VERSION_CHECK = `$sql$if p_notice is null or p_notice not in ('${MEMORY}','${NOW}') or p_version is null then return null; end if;$sql$`;

export default async function checkMayaNoticeBasis({ db: host, migration }) {
  for (const order of ["voice first", "voice last"]) {
    const database = "maya_notice_basis_test";
    const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database });
    const db = connect(), peer = connect();
    await host.query(`create database ${database}`);
    try {
      await Promise.all([db.connect(), peer.connect()]);
      await check(db, peer, migration, order);
    } finally {
      await Promise.allSettled([db.end(), peer.end()]);
      await host.query(`drop database ${database} with (force)`);
    }
  }
}

const voiceNotice = (migration) => existsSync(new URL(`../migrations/${VOICE}`, import.meta.url)) ? migration(VOICE)
  : `do $m$ begin execute replace(pg_get_functiondef('public.read_maya_memory(uuid,uuid,text,text,jsonb)'::regprocedure),
      ${VERSION_CHECK}, ${NEW_VERSION_CHECK}); end $m$`;

async function install(db, migration) {
  await db.query(`
    create schema if not exists auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function public.is_admin() returns boolean language sql stable as $$ select false $$;
    create table parents (id uuid primary key, deletion_requested_at timestamptz);
    create table children (id uuid primary key, parent_id uuid references parents on delete cascade, grade smallint default 3,
      learning_updated_at timestamptz, learning_styles text[], unique(id,parent_id));
    create table workbooks (id uuid primary key, parent_id uuid, child_id uuid, status text, printed_revision text, generator text default 'v1');
    create table workbook_item_answers (workbook_id uuid, parent_id uuid, child_id uuid, printed_revision text, page_id uuid, page_number int,
      question_number int, item_id text, sheet_id text, snapshot_id text, attempt int, prompt text, unique(page_id,question_number));
    create table child_profiles (child_id uuid, parent_id uuid, profile jsonb);
    create table workbook_pages (id uuid primary key, workbook_id uuid, parent_id uuid, page_number int, unique(workbook_id,page_number));
    create table workbook_questions (page_id uuid, workbook_id uuid, parent_id uuid, question_number int, package jsonb, schema_version int, teaching jsonb,
      unique(page_id,question_number));
    create table maya_calls (id uuid primary key, parent_id uuid, child_id uuid, kind text, status text, live jsonb,
      created_at timestamptz default clock_timestamp(), ended_at timestamptz, child_turns int default 1, mishearing_corrections int default 0,
      flag text, safety_flag boolean default false, outcome_reason text default 'solved', assistance text default 'guided', highest_hint int,
      learning_event_id uuid, workbook_id uuid, workbook_page int default 1, workbook_question int default 1, package_hash text, unique(id,parent_id,child_id));
    create table learning_events (id uuid primary key, parent_id uuid, child_id uuid, source text, evidence_kind text, evidence_id text,
      workbook_id uuid, workbook_page int, workbook_question int, result text, hints int, stuck_step text);
    create table scan_mark_changes (item_id uuid, parent_id uuid, child_id uuid, to_version int, previous jsonb, unique(item_id,to_version));
    create table scan_marking_items (id uuid, parent_id uuid, child_id uuid, workbook_id uuid, printed_revision text, page_id uuid, expected jsonb,
      observation jsonb, evidence_at timestamptz, result_version int, event_id uuid);
  `);
  const section = async (file, pattern) => {
    const sql = migration(file).match(pattern)?.[0];
    assert(sql, "Missing notice fixture dependency in " + file);
    await db.query(sql);
  };
  await section("20261011_add_family_deletion.sql", /create function public\.assert_family_writable[\s\S]*?\$\$;/);
  await db.query(`create function public.fence_family_write() returns trigger language plpgsql as
    $$ begin perform public.assert_family_writable(new.parent_id); return new; end $$`);
  await section("20261104_add_child_plan_states.sql", /create table public\.child_plan_states \([\s\S]*?\n\);/);
  await db.query(`alter table child_plan_states drop constraint child_plan_states_kind_check;
    alter table child_plan_states add constraint child_plan_states_kind_check
      check (kind in ('not_started','free_month','paying','payment_failed','ending','ended','paused'))`);
  await db.query(migration("20261105_add_maya_notice_acceptances.sql"));
  await db.query(migration("20261220032853_maya_memory.sql"));
}

async function check(db, peer, migration, order) {
  await install(db, migration);
  const scalar = async (sql, args = [], on = db) => (await on.query("select " + sql + " as value", args)).rows[0]?.value;
  const family = async (plan = "paying", grade = 3) => {
    const p = randomUUID(), c = randomUUID();
    await db.query("insert into parents(id) values($1)", [p]);
    await db.query("insert into children(id,parent_id,grade) values($1,$2,$3)", [c, p, grade]);
    if (plan) await db.query(`insert into child_plan_states(child_id,parent_id,kind,next_charge_at,ends_at,read_at)
      values($1,$2,$3,now() + interval '9 days',case $3 when 'ending' then now() + interval '9 days' when 'ended' then now() - interval '1 day' end,now())`, [c, p, plan]);
    return { p, c };
  };
  const agree = (p, version) => db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by) values($1,$2,$1)", [p, version]);
  const memory = (f, version) => scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, version]);
  const choose = (f, version, revision, action) => scalar("save_maya_memory($1,$2,$3,'v1',$4,$5,'brief')", [f.p, f.c, version, revision, action]);
  const settings = async (f) => (await db.query("select * from maya_memory.settings where child_id=$1", [f.c])).rows[0];
  const row = async (f, version = NOW) => (await db.query("select * from maya_notice_acceptances where parent_id=$1 and notice_version=$2", [f.p, version])).rows[0];
  const carry = (off, apply = false, expect = null) => scalar("carry_over_maya_notice($1::uuid[],$2,$3)", [off, apply, expect]);
  const rows = async () => JSON.stringify((await db.query(`select (select jsonb_agg(a order by parent_id, notice_version) from maya_notice_acceptances a) as a,
    (select jsonb_agg(w order by parent_id) from maya_notice_withdrawals w) as w, (select jsonb_agg(s order by child_id) from maya_memory.settings s) as s`)).rows);

  const traced = await family();
  await agree(traced.p, MEMORY);
  await memory(traced, MEMORY);
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [traced.p]);
  const before = await family();
  await agree(before.p, OLD);

  if (order === "voice first") await db.query(voiceNotice(migration));
  await db.query(migration(CHANGE));
  if (order === "voice last") await db.query(voiceNotice(migration));
  assert.equal((await scalar("(select count(*)::int from maya_notice_acceptances where basis='carried_over')")), 0, "the migration adds nobody");
  assert.equal((await row(before, OLD)).basis, "agreed", "every earlier row is a real agreement");
  assert.equal(await scalar("(select count(*)::int from maya_notice_withdrawals where parent_id=$1)", [traced.p]), 1, "the old trace becomes a mark");
  for (const f of ["accept_maya_notice(uuid,text,uuid,text,timestamptz,timestamptz)", "withdraw_maya_notice(uuid)", "carry_over_maya_notice(uuid[],boolean,integer)"]) {
    assert.equal(await scalar(`has_function_privilege('service_role','${f}','execute')`), true);
    for (const role of ["anon", "authenticated"]) assert.equal(await scalar(`has_function_privilege('${role}','${f}','execute')`), false);
  }
  assert.equal(await scalar("has_table_privilege('authenticated','maya_notice_withdrawals','select')"), false);
  assert.equal(await scalar("has_table_privilege('service_role','maya_notice_acceptances','update')"), false);

  const parent = await family(null);
  for (const [by, basis] of [[parent.p, "carried_over"], [null, "agreed"], [null, "plan_start"], [parent.p, "guess"]]) {
    await assert.rejects(db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by,basis) values($1,'x',$2,$3)", [parent.p, by, basis]), { code: "23514" });
  }
  const accept = (p, version, basis, shown = null, at = null, on = db) => scalar("accept_maya_notice($1,$2,$1,$3,$4,$5)", [p, version, basis, shown, at], on);
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
  await assert.rejects(accept(parent.p, NOW, "carried_over"), { code: "22023" });
  await assert.rejects(accept(parent.p, NOW, "plan_start"), { code: "22023" });
  assert.equal(await accept(randomUUID(), NOW, "agreed"), "unavailable");
  const saved = ago(3);
  assert.equal(await accept(parent.p, NOW, "plan_start", ago(5), saved), "saved");
  assert.equal(+(await row(parent)).accepted_at, +saved);
  const first = await row(parent);
  assert.equal(await accept(parent.p, NOW, "plan_start", ago(5), ago(1)), "saved");
  assert.equal(await accept(parent.p, NOW, "agreed"), "saved");
  assert.deepEqual(await row(parent), first, "a repeat keeps the first agreement");
  assert.equal(await row(parent, MEMORY), undefined, "only the version shown is saved");
  assert.equal((await memory(parent, NOW)).enabled, true, "starting a plan agrees to memory, as the notice says");
  assert.equal(await scalar("withdraw_maya_notice($1)", [parent.p]), true);
  assert.equal(await row(parent), undefined);
  assert.equal(await accept(parent.p, NOW, "plan_start", ago(5), saved), "withdrawn", "a repeated Stripe message cannot undo a withdrawal");
  assert.equal(await row(parent), undefined);
  await delay(5);
  assert.equal(await accept(parent.p, NOW, "plan_start", new Date(Date.now() + 1000)), "saved", "a plan started after the withdrawal is a new agreement");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [parent.p]);
  assert.equal(await accept(parent.p, NOW, "agreed"), "saved", "I agree always works again");

  const on = {
    never: await family("free_month"), old: before, off: await family(), cleared: await family("paused"), kept: await family("ending"),
    failing: await family("payment_failed"), withdrawn: await family(), listed: await family(), done: await family(), traced,
  };
  const offPlan = [await family(null), await family("ended"), await family("not_started")];
  for (const key of ["off", "cleared", "kept", "withdrawn", "done"]) await agree(on[key].p, MEMORY);
  await agree(on.done.p, NOW);
  await agree(on.listed.p, OLD);
  await choose(on.off, MEMORY, (await memory(on.off, MEMORY)).revision, "disable");
  await choose(on.cleared, MEMORY, (await memory(on.cleared, MEMORY)).revision, "clear");
  await choose(on.kept, MEMORY, (await memory(on.kept, MEMORY)).revision, "preference");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [on.withdrawn.p]);
  const choices = Object.fromEntries(await Promise.all(["off", "cleared", "kept"].map(async (key) => [key, await settings(on[key])])));

  const untouched = await rows();
  const counts = await carry([on.listed.p]);
  assert.deepEqual(counts, { on_plan: 10, agreed_earlier: 6, never_agreed: 4, already_settled: 1, turned_off: 3, to_add: 6,
    to_add_memory_starts_off: 3, unknown_ids_in_list: 0, added: 0 });
  assert.doesNotMatch(JSON.stringify(counts), /[0-9a-f]{8}-/);
  assert.equal(await rows(), untouched, "counting writes nothing");
  await assert.rejects(carry(null), { code: "22023" });
  await assert.rejects(carry([on.listed.p], true), { code: "22023" });
  await assert.rejects(carry([on.listed.p], true, 5), { code: "22023" });
  await assert.rejects(carry([on.listed.p, randomUUID()], true, 6), { code: "22023" });
  assert.equal(await rows(), untouched, "a refused run writes nothing");

  assert.equal((await carry([on.listed.p], true, 6)).added, 6);
  const after = await rows();
  for (const off of [[on.listed.p], []]) {
    const again = await carry(off, true, 0);
    assert.deepEqual([again.to_add, again.added], [0, 0]);
    assert.equal(await rows(), after, "running it twice changes nothing");
  }
  for (const key of ["never", "old", "off", "cleared", "kept", "failing"]) {
    const { basis, accepted_by: by } = await row(on[key]);
    assert.deepEqual([basis, by], ["carried_over", null], key);
  }
  assert.equal((await row(on.done)).basis, "agreed");
  for (const f of [on.withdrawn, on.listed, on.traced, ...offPlan]) assert.equal(await row(f), undefined);

  for (const key of ["never", "old", "failing"]) {
    const state = await memory(on[key], NOW);
    assert.deepEqual([state.enabled, state.notice], [false, true], `${key}: memory waits for the parent`);
    assert.ok(Number(await choose(on[key], NOW, state.revision, "enable")) > 0);
    assert.equal((await memory(on[key], NOW)).enabled, true, "the parent can still turn it on");
  }
  assert.deepEqual([(await memory(on.off, NOW)).enabled, (await memory(on.cleared, NOW)).enabled, (await memory(on.kept, NOW)).enabled], [false, true, true]);
  for (const key of ["off", "cleared", "kept"]) {
    const { enabled, preference, cleared_at: cleared, agreed_at: agreed } = await settings(on[key]);
    assert.deepEqual({ enabled, preference, cleared, agreed },
      { enabled: choices[key].enabled, preference: choices[key].preference, cleared: choices[key].cleared_at, agreed: choices[key].agreed_at }, key);
  }
  assert.ok((await settings(on.cleared)).cleared_at);
  assert.equal((await settings(on.kept)).cleared_at, null);
  assert.equal((await settings(on.kept)).preference, "brief");
  assert.equal((await memory(on.withdrawn, NOW)).notice, false);

  await accept(on.never.p, NOW, "plan_start", new Date());
  assert.deepEqual([(await row(on.never)).basis, (await row(on.never)).accepted_by], ["plan_start", on.never.p], "a real agreement replaces a carried-over row");
  await scalar("withdraw_maya_notice($1)", [on.kept.p]);
  assert.equal((await carry([], true, 0)).added, 0, "a carried-over family can turn Maya off for good");
  assert.equal(await row(on.kept), undefined);

  const raced = await family();
  await peer.query("begin");
  await scalar("withdraw_maya_notice($1)", [raced.p], peer);
  const pending = carry([], true, 1);
  for (const end = Date.now() + 3000; ; await delay(10)) {
    if (await scalar("exists(select 1 from pg_locks where locktype='advisory' and not granted)", [], peer)) break;
    assert(Date.now() < end, "carry-over must wait for the withdrawal");
  }
  await peer.query("commit");
  assert.equal((await pending).added, 0);
  assert.equal(await row(raced), undefined, "a withdrawal in progress wins");

  await db.query("update parents set deletion_requested_at=now() where id=$1", [on.cleared.p]);
  assert.equal(await accept(on.cleared.p, NOW, "plan_start", new Date()), "unavailable");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [on.cleared.p]);
  await db.query("delete from parents where id = any($1)", [[on.cleared.p, on.kept.p, on.old.p]]);
  assert.equal(await scalar("(select count(*)::int from maya_notice_withdrawals where parent_id = any($1))", [[on.cleared.p, on.kept.p, on.old.p]]), 0, "nothing outlives the family");
}
