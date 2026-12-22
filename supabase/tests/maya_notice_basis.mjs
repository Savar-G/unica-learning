import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { VOICE_NOTICE } from "../../scripts/maya-voice-notice-fixture.mjs";
import { install as installPlans } from "./family_free_month.mjs";

const CHANGE = "20261222200000_maya_notice_basis.sql";
const VOICE = "20261222180000_maya_memory_notice.sql";
const NOW = "2026-12-22", MEMORY = "2026-12-20", OLD = "2026-11-12";

export default async function checkMayaNoticeBasis({ db: host, migration }) {
  for (const order of ["voice first", "voice last"]) {
    const database = "maya_notice_basis_test";
    const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database });
    const db = connect(), peer = connect();
    await host.query(`create database ${database}`);
    try {
      await Promise.all([db.connect(), peer.connect()]);
      await check(db, peer, migration, order);
      await scenarios(db, peer);
    } finally {
      await Promise.allSettled([db.end(), peer.end()]);
      await host.query(`drop database ${database} with (force)`);
    }
  }
}

const voiceNotice = (migration) => existsSync(new URL(`../migrations/${VOICE}`, import.meta.url)) ? migration(VOICE) : VOICE_NOTICE;

async function install(db, migration) {
  await installPlans(db, migration);
  await db.query(migration("20261222190000_family_free_months.sql"));
  await db.query(`
    alter table children add column grade smallint default 3, add column learning_updated_at timestamptz, add column learning_styles text[];
    alter table child_plan_states drop constraint child_plan_states_kind_check, add constraint child_plan_states_kind_check
      check (kind in ('not_started','free_month','paying','payment_failed','ending','ended','paused'));
    create table test_accounts (parent_id uuid primary key references parents on delete cascade);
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
  const carry = (off, apply = false, expect = null, live = NOW) => scalar("carry_over_maya_notice($1::uuid[],$2,$3,$4)", [off, live, apply, expect]);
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
  for (const f of ["accept_maya_notice(uuid,text,uuid,text,timestamptz,timestamptz)", "withdraw_maya_notice(uuid)", "carry_over_maya_notice(uuid[],text,boolean,integer)", "record_plan_checkout_notice(text,text)",
    "preview_plan_restart(uuid,uuid,integer,text)", "agree_plan_restart(uuid,uuid,integer,text,uuid)"]) {
    assert.equal(await scalar(`has_function_privilege('service_role','${f}','execute')`), true);
    for (const role of ["anon", "authenticated"]) assert.equal(await scalar(`has_function_privilege('${role}','${f}','execute')`), false);
  }
  for (const table of ["maya_notice_withdrawals", "maya_notice_checkouts", "maya_notice_restarts"]) {
    assert.equal(await scalar(`has_table_privilege('authenticated','${table}','select')`), false);
    assert.equal(await scalar(`has_table_privilege('service_role','${table}','insert')`), false);
  }
  assert.equal(await scalar("has_table_privilege('service_role','maya_notice_acceptances','update')"), false);

  const parent = await family(null);
  for (const [by, basis] of [[parent.p, "carried_over"], [null, "carried_over"], [null, "agreed"], [null, "plan_start"], [parent.p, "guess"]]) {
    await assert.rejects(db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by,basis) values($1,'x',$2,$3)", [parent.p, by, basis]), { code: "23514" });
  }
  const accept = (p, version, basis, shown = null, at = null, on = db) => scalar("accept_maya_notice($1,$2,$1,$3,$4,$5)", [p, version, basis, shown, at], on);
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
  await assert.rejects(accept(parent.p, NOW, "carried_over"), { code: "22023" });
  await assert.rejects(accept(parent.p, NOW, "plan_start"), { code: "22023" });
  await assert.rejects(accept(parent.p, NOW, "plan_start", ago(1)), { code: "22023" });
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
  assert.equal(await accept(parent.p, NOW, "plan_start", new Date(Date.now() + 1000), new Date()), "saved", "a plan started after the withdrawal is a new agreement");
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
  assert.deepEqual(counts, { on_plan: 10, on_plan_test: 0, on_plan_only_paused: 1, on_plan_payment_failed: 1, agreed_earlier: 6, never_agreed: 4,
    already_settled: 1, turned_off: 3, to_add: 6, to_add_test: 0, to_add_only_paused: 1, to_add_payment_failed: 1,
    to_add_memory_starts_off: 3, unknown_ids_in_list: 0, added: 0, skipped: 0 });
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

  await accept(on.never.p, NOW, "plan_start", new Date(), new Date());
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
  assert.equal(await accept(on.cleared.p, NOW, "plan_start", new Date(), new Date()), "unavailable");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [on.cleared.p]);
  await db.query("delete from parents where id = any($1)", [[on.cleared.p, on.kept.p, on.old.p]]);
  assert.equal(await scalar("(select count(*)::int from maya_notice_withdrawals where parent_id = any($1))", [[on.cleared.p, on.kept.p, on.old.p]]), 0, "nothing outlives the family");
}

async function scenarios(db, peer) {
  const scalar = async (sql, args = [], on = db) => (await on.query("select " + sql + " as value", args)).rows[0]?.value;
  const family = async (plan = null) => {
    const p = randomUUID(), c = randomUUID(), card = randomUUID();
    await db.query("insert into parents(id) values($1)", [p]);
    await db.query("insert into children(id,parent_id) values($1,$2)", [c, p]);
    await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values($1,$2,$3,$4)", [card, p, c, "cus_" + card]);
    if (plan) await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,$3,now())", [c, p, plan]);
    return { p, c, card };
  };
  const show = async (f, session, version) => {
    const o = await scalar("family_plan_offer_v2($1,$2,7999)", [f.p, f.c]);
    assert.equal(await scalar("record_plan_checkout_terms($1,$2,7999,$3,$4,$5)", [f.card, session, o.monthly_cents, o.window, o.ends_at]), true);
    if (version) await scalar("record_plan_checkout_notice($1,$2)", [session, version]);
  };
  const saveCard = (f, session, at = new Date()) => db.query("update card_setups set card_saved_at=$2, card_saved_session=$3 where id=$1", [f.card, at, session]);
  const admit = (f, purpose = "initial", generation = 1) => scalar("admit_family_plan_start($1,$2,$3,'pm',$4,7999,'')", [f.card, generation, randomUUID(), purpose]);
  const finish = (f, state = "started", generation = 1) => scalar("finish_plan_start($1,$2,$3,$4,$5,false)",
    [f.card, generation, state, state === "refused" ? null : "sub_" + randomUUID(), state === "started" ? new Date() : null]);
  const rows = async (f) => (await db.query("select * from maya_notice_acceptances where parent_id=$1 order by notice_version", [f.p])).rows;
  const agree = (f, version = NOW) => scalar("accept_maya_notice($1,$2,$1)", [f.p, version]);
  const withdraw = (f) => scalar("withdraw_maya_notice($1)", [f.p]);
  const read = (f, version = NOW, on = db) => scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, version], on);
  const choose = (f, revision, action, version = NOW) => scalar("save_maya_memory($1,$2,$3,'v1',$4,$5,'auto')", [f.p, f.c, version, revision, action]);
  const settings = async (f) => (await db.query("select * from maya_memory.settings where child_id=$1", [f.c])).rows[0];
  const carry = (apply = false, expect = null, live = NOW) => scalar("carry_over_maya_notice('{}'::uuid[],$1,$2,$3)", [live, apply, expect]);
  const preview = (f, version = NOW, generation = 2) => scalar("preview_plan_restart($1,$2,$3,$4)", [f.p, f.card, generation, version]);
  const confirm = (f, id, version = NOW, generation = 2) => scalar("agree_plan_restart($1,$2,$3,$4,$5)", [f.p, f.card, generation, version, id]);
  const started = async () => {
    const f = await family();
    await saveCard(f, "cs_" + f.card);
    await admit(f);
    await finish(f);
    return f;
  };
  const waits = async (work, waiter = db) => {
    work.catch(() => {});
    for (const end = Date.now() + 3000; Date.now() < end; await delay(10)) {
      if (await scalar("cardinality(pg_blocking_pids($1)) > 0", [waiter.processID], waiter === db ? peer : db)) return;
    }
    assert.fail("expected the other connection to wait");
  };
  const broken = async (code, run) => {
    await db.query(`create function break_agreement() returns trigger language plpgsql as $$ begin raise exception 'broken' using errcode = '${code}'; end $$;
      create trigger break_agreement before insert on maya_notice_acceptances for each row execute function break_agreement()`);
    try { await run(); } finally { await db.query("drop function break_agreement() cascade"); }
  };
  const agreedStart = { basis: "plan_start" };

  const cases = {
    "a saved card is no agreement until the plan starts, and then the original times count": async () => {
      const f = await family();
      await show(f, "cs_start", NOW);
      const clicked = new Date(Date.now() + 5);
      await saveCard(f, "cs_start", clicked);
      assert.deepEqual(await rows(f), []);
      await admit(f);
      assert.deepEqual(await rows(f), []);
      await finish(f, "refused");
      assert.deepEqual(await rows(f), [], "a refused payment is no agreement");
      await admit(f, "initial", 2);
      await delay(10);
      await finish(f, "started", 2);
      const [row] = await rows(f);
      assert.partialDeepStrictEqual(row, { ...agreedStart, notice_version: NOW, accepted_by: f.p });
      assert.equal(+row.accepted_at, +clicked);
      await finish(f, "started", 2);
      await db.query("update plan_starts set state='started' where card_setup_id=$1 and generation=2", [f.card]);
      assert.deepEqual(await rows(f), [row], "a repeat changes nothing");
    },
    "only the payment page that saved the card counts": async () => {
      const f = await family();
      await show(f, "cs_winner", MEMORY);
      await show(f, "cs_loser", NOW);
      await saveCard(f, "cs_winner");
      await admit(f);
      await finish(f);
      assert.deepEqual((await rows(f)).map((r) => r.notice_version), [MEMORY]);
      const silent = await family();
      await show(silent, "cs_silent", null);
      await show(silent, "cs_late", NOW);
      await saveCard(silent, "cs_silent");
      await admit(silent);
      await finish(silent);
      assert.deepEqual(await rows(silent), []);
    },
    "another plan found at Stripe, or a start with no page, is no agreement": async () => {
      const f = await family();
      await show(f, "cs_other", NOW);
      await saveCard(f, "cs_other");
      await admit(f);
      await finish(f, "other");
      assert.deepEqual(await rows(f), []);
      assert.deepEqual(await rows(await started()), []);
    },
    "a withdrawal between the page and the start keeps Maya off": async () => {
      const f = await family();
      await show(f, "cs_withdrawn", NOW);
      await saveCard(f, "cs_withdrawn");
      await withdraw(f);
      await admit(f);
      await finish(f);
      assert.deepEqual(await rows(f), []);
    },
    "a restart shown before a withdrawal keeps Maya off, and one shown after it does not": async () => {
      const f = await started();
      const id = await preview(f);
      await withdraw(f);
      assert.equal(await confirm(f, id), "agreed");
      await admit(f, "restart", 2);
      await finish(f, "started", 2);
      assert.deepEqual(await rows(f), []);
      await delay(5);
      assert.equal(await confirm(f, await preview(f, NOW, 3), NOW, 3), "agreed");
      await admit(f, "restart", 3);
      await finish(f, "started", 3);
      assert.deepEqual((await rows(f)).map((r) => r.basis), ["plan_start"]);
    },
    "a restart that timed out keeps the evidence, and the recovery saves it once": async () => {
      const f = await started();
      const id = await preview(f);
      assert.equal(await confirm(f, id), "agreed");
      const evidence = async () => (await db.query("select * from maya_notice_restarts where id=$1", [id])).rows[0];
      const kept = await evidence();
      assert.equal(await confirm(f, id), "agreed");
      await admit(f, "restart", 2);
      assert.deepEqual(await rows(f), [], "nothing counts before Stripe answers");
      assert.equal(await confirm(f, null), "agreed", "a check of an open restart does not need the preview");
      assert.deepEqual(await evidence(), kept);
      await finish(f, "started", 2);
      await finish(f, "started", 2);
      const [row, ...more] = await rows(f);
      assert.deepEqual(more, []);
      assert.partialDeepStrictEqual(row, agreedStart);
      assert.equal(+row.accepted_at, +kept.agreed_at);
    },
    "a restart is refused before Stripe when the parent did not see the current notice": async () => {
      const f = await started(), other = await started();
      const id = await preview(f, MEMORY);
      assert.equal(await confirm(f, id), "stale");
      assert.equal(await confirm(f, null), "stale");
      assert.equal(await confirm(f, randomUUID()), "stale");
      assert.equal(await confirm(f, id, MEMORY, 3), "stale");
      assert.equal(await confirm(other, id, MEMORY), "stale");
      assert.equal(await preview({ p: other.p, card: f.card }), null);
      assert.equal(await scalar("(select count(*)::int from maya_notice_restarts where agreed_at is not null)"), 0);
      await admit(f, "restart", 2);
      await finish(f, "started", 2);
      assert.deepEqual(await rows(f), [], "a preview that nobody confirmed is no agreement");
    },
    "a failed agreement never hides a started plan, and a lock conflict tries the whole record again": async () => {
      const f = await family();
      await show(f, "cs_broken", NOW);
      await saveCard(f, "cs_broken");
      await admit(f);
      const state = () => scalar("(select state from plan_starts where card_setup_id=$1)", [f.card]);
      await broken("40P01", async () => { await assert.rejects(finish(f), { code: "40P01" }); });
      assert.equal(await state(), "open");
      await finish(f);
      assert.equal((await rows(f)).length, 1);
      const g = await family();
      await show(g, "cs_broken_2", NOW);
      await saveCard(g, "cs_broken_2");
      await admit(g);
      await broken("P0001", async () => { assert.equal(await finish(g), true); });
      assert.deepEqual(await rows(g), []);
    },
    "a carried-over family keeps its history whatever comes first": async () => {
      const restart = async (f) => {
        assert.equal(await confirm(f, await preview(f)), "agreed");
        await admit(f, "restart", 2);
        await finish(f, "started", 2);
      };
      const steps = { restart, agree, read };
      const orders = [["restart", "read"], ["agree", "read"], ["read", "restart"], ["read", "agree"], ["restart", "agree", "read"],
        ["agree", "restart", "read"], ["read", "agree", "restart"], ["read", "restart", "agree"]];
      for (const before of [null, MEMORY]) {
        for (const order of orders) {
          const f = await started();
          await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,'paying',now())", [f.c, f.p]);
          if (before) { await agree(f, before); await read(f, before); }
          const earlier = await settings(f);
          await carry(true, 1);
          for (const step of order) await steps[step](f);
          const memory = await read(f), name = `${before ?? "never"}: ${order.join(", ")}`;
          assert.equal(memory.enabled, true, name);
          const now = await settings(f);
          assert.equal(now.cleared_at, null, `${name}: the history stays`);
          if (before) assert.deepEqual(now.agreed_at, earlier.agreed_at, name);
          await db.query("delete from parents where id=$1", [f.p]);
        }
      }
    },
    "memory waits for the parent, and a parent's own choice always wins": async () => {
      const kin = async (prepare = async () => {}) => {
        const f = await family("paying");
        await prepare(f);
        await carry(true, 1);
        return f;
      };
      const waiting = await kin();
      const first = await read(waiting);
      assert.equal(first.enabled, false);
      await agree(waiting, OLD);
      assert.equal((await read(waiting)).enabled, false, "an older notice said nothing about memory");
      const on = await choose(waiting, first.revision, "enable");
      await choose(waiting, on, "disable");
      await agree(waiting);
      assert.equal((await read(waiting)).enabled, false, "a parent who turned memory off keeps it off");
      const off = await kin(async (f) => { await agree(f, MEMORY); await choose(f, (await read(f, MEMORY)).revision, "disable", MEMORY); });
      await agree(off);
      assert.equal((await read(off)).enabled, false);
      const back = await kin();
      await read(back);
      await withdraw(back);
      await agree(back);
      assert.equal((await read(back)).enabled, true, "waiting is not a choice, so a new agreement starts memory");
    },
    "an agreement in progress and a first read cannot miss each other": async () => {
      const f = await family("paying");
      await carry(true, 1);
      await peer.query("begin");
      assert.equal((await read(f, NOW, peer)).enabled, false);
      const pending = agree(f);
      await waits(pending);
      await peer.query("commit");
      assert.equal(await pending, "saved");
      assert.equal((await read(f)).enabled, true);
    },
    "carry-over checks the plan again under its locks and reports who was skipped": async () => {
      const ends = await family("paying"), stays = await family("paying");
      await peer.query("begin");
      await peer.query("update child_plan_states set kind='ended', ends_at=now() where child_id=$1", [ends.c]);
      const pending = carry(true, 2);
      await waits(pending);
      await peer.query("commit");
      assert.partialDeepStrictEqual(await pending, { to_add: 2, added: 1, skipped: 1 });
      assert.deepEqual([(await rows(ends)).length, (await rows(stays)).length], [0, 1]);
    },
    "carry-over leaves out children and families that wait for deletion": async () => {
      const child = await family("paying"), whole = await family("paying"), queued = await family("paying");
      await db.query("insert into child_deletions(child_id) values($1)", [child.c]);
      await db.query("insert into family_deletions(parent_id) values($1)", [whole.p]);
      await db.query("update parents set deletion_requested_at=now() where id=$1", [queued.p]);
      assert.partialDeepStrictEqual(await carry(), { on_plan: 0, to_add: 0 });
    },
    "carry-over writes only while the live site uses the same notice": async () => {
      const f = await family("paying");
      for (const live of [null, MEMORY, "2027-01-01"]) await assert.rejects(carry(true, 1, live), { code: "22023" });
      assert.deepEqual(await rows(f), []);
      assert.equal((await carry(false, null, null)).to_add, 1, "counting needs no live site");
      assert.equal((await carry(true, 1)).added, 1);
    },
    "carry-over counts test, paused and unpaid families apart": async () => {
      const test = await family("paying"), both = await family("paused"), mixed = await family("paused");
      await family("payment_failed");
      const admin = await family("paying");
      await db.query("insert into test_accounts(parent_id) values($1),($2)", [test.p, both.p]);
      await db.query("insert into admin_users(user_id) values($1)", [admin.p]);
      const sibling = randomUUID();
      await db.query("insert into children(id,parent_id) values($1,$2)", [sibling, mixed.p]);
      await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,'paying',now())", [sibling, mixed.p]);
      await agree(test);
      assert.partialDeepStrictEqual(await carry(), { on_plan: 5, on_plan_test: 3, on_plan_only_paused: 1, on_plan_payment_failed: 1,
        to_add: 4, to_add_test: 2, to_add_only_paused: 1, to_add_payment_failed: 1 });
      await db.query("delete from admin_users");
    },
    "an older notice cannot read or reset memory that follows a newer one": async () => {
      const f = await family();
      await agree(f, MEMORY);
      await agree(f, NOW);
      const first = await read(f);
      assert.equal(first.enabled, true);
      const kept = await settings(f);
      assert.equal(await read(f, MEMORY), null);
      assert.deepEqual(await settings(f), kept);
      const g = await family();
      await agree(g, MEMORY);
      await agree(g, NOW);
      await peer.query("begin");
      await read(g, NOW, peer);
      const late = read(g, MEMORY);
      await waits(late);
      await peer.query("commit");
      assert.equal(await late, null);
      assert.equal((await settings(g)).notice, NOW);
    },
  };
  const failures = [];
  for (const [name, run] of Object.entries(cases)) {
    await db.query("delete from parents");
    try { await run(); } catch (error) {
      failures.push(`${name}: ${error.message.split("\n").slice(0, 6).join(" ")}`);
      for (const on of [peer, db]) await on.query("rollback").catch(() => {});
    }
  }
  assert.deepEqual(failures, []);
}
