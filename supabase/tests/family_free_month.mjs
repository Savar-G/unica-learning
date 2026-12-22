import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";

const DAY = 86_400_000;
const CHANGE = "20261222190000_family_free_months.sql";

export default async function checkFamilyFreeMonth({ db: host, migration }) {
  const database = "family_free_month_test";
  const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database });
  const db = connect(), peer = connect();
  await host.query(`create database ${database}`);
  try {
    await Promise.all([db.connect(), peer.connect()]);
    await install(db, migration);
    await check(db, peer, migration);
  } finally {
    await Promise.allSettled([db.end(), peer.end()]);
    await host.query(`drop database ${database} with (force)`);
  }
}

async function install(db, migration) {
  const section = async (file, pattern) => {
    const sql = migration(file).match(pattern)?.[0];
    assert(sql, "Missing free month fixture dependency in " + file);
    await db.query(sql);
  };
  await db.query(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.admin', true), '')::uuid $$;
    create table public.admin_users (user_id uuid primary key, email text, name text);
    create function public.is_admin() returns boolean language sql stable security definer as
      $$ select exists (select 1 from public.admin_users where user_id = auth.uid()) $$;
    create table public.parents (id uuid primary key, deletion_requested_at timestamptz, time_zone text, postal text);
    create table public.children (id uuid primary key, parent_id uuid not null references public.parents on delete cascade,
      province text, created_at timestamptz not null default now(), unique (id, parent_id));
    create table public.card_setups (id uuid primary key, parent_id uuid not null references public.parents on delete cascade,
      child_id uuid not null unique references public.children on delete cascade, price numeric not null default 79.99,
      stripe_customer_id text, card_saved_at timestamptz, card_saved_session text);
    create table public.child_deletions (child_id uuid primary key);
    create table public.family_delete_holds (parent_id uuid, lease_until timestamptz);
    create table public.child_card_updates (child_id uuid primary key, parent_id uuid, pending_plan_key text, pending_plan_card text, pending_plan_at timestamptz);
    create table public.workbook_runs (id uuid primary key);
  `);
  await section("20261011_add_family_deletion.sql", /create function public\.assert_family_writable[\s\S]*?\$\$;/);
  await db.query(`create function public.fence_family_write() returns trigger language plpgsql as
    $$ begin perform public.assert_family_writable(new.parent_id); return new; end $$;
    create function public.fence_child_delete_write() returns trigger language plpgsql as $$ begin return new; end $$;`);
  await section("20261105_plan_starts.sql", /create table public\.plan_starts \([\s\S]*?create trigger fence_family_write[\s\S]*?;/);
  await section("20261104_add_child_plan_states.sql", /create table public\.child_plan_states \([\s\S]*?\n\);/);
  await section("20261105234500_plan_controls.sql", /create table public\.child_plan_controls[\s\S]*?create function public\.plan_control_owner[\s\S]*?\$\$;/);
  for (const file of [
    "20261109032547_family_plan_pricing.sql", "20261109040516_family_plan_legacy_shape.sql",
    "20261109041204_family_plan_history_admission.sql", "20261109042134_family_plan_legacy_window.sql",
    "20261109054254_family_plan_legacy_initial_stop.sql", "20261109054614_family_plan_legacy_settlement.sql",
    "20261109054621_family_plan_preserve_deleted_history.sql", "20261109055004_family_plan_offer.sql",
  ]) await db.query(migration(file));
}

async function check(db, peer, migration) {
  const rpc = async (name, args, on = db) =>
    (await on.query(`select public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")}) value`, args)).rows[0].value;
  const family = async (count = 2) => {
    const parent = randomUUID(), children = Array.from({ length: count }, () => randomUUID()), cards = children.map(() => randomUUID());
    await db.query("insert into parents(id) values ($1)", [parent]);
    for (const [n, child] of children.entries()) {
      await db.query("insert into children(id, parent_id) values ($1, $2)", [child, parent]);
      await db.query("insert into card_setups(id, parent_id, child_id, stripe_customer_id) values ($1, $2, $3, $4)", [cards[n], parent, child, "cus_" + cards[n]]);
    }
    return { parent, children, cards };
  };
  const save = (card, session = "cs_" + randomUUID(), on = db) =>
    on.query("update card_setups set card_saved_at = now(), card_saved_session = $2 where id = $1", [card, session]);
  const admit = (card, { generation = 1, key = randomUUID(), purpose = "initial", on = db } = {}) =>
    rpc("admit_family_plan_start", [card, generation, key, "pm", purpose, 7999, ""], on);
  const finish = (card, start, state = "started", first = start.trial_end ?? new Date(Date.now() + 2000).toISOString()) =>
    rpc("finish_plan_start", [card, start.generation, state, state === "started" ? "sub_" + randomUUID() : null, state === "started" ? first : null, false]);
  const offer = (f, n = 0) => rpc("family_plan_offer_v2", [f.parent, f.children[n], 7999]);
  const page = async (f, n, session, shown) => {
    const o = shown ?? await offer(f, n);
    return rpc("record_plan_checkout_terms", [f.cards[n], session, 7999, o.monthly_cents, o.window, o.ends_at]);
  };
  const grant = async (parent) => (await db.query("select * from family_free_months where parent_id = $1", [parent])).rows[0];
  const founder = randomUUID();
  const asFounder = async (on = db) => { await on.query("select set_config('test.admin', $1, false)", [founder]); };
  const set = (parent, value, on = db) => rpc("admin_set_family_free_month", [parent, value], on);

  const saved = await family(), planned = await family(), looking = await family(), openPage = await family(), midway = await family();
  await save(saved.cards[0]);
  const early = await admit(planned.cards[0]);
  await finish(planned.cards[0], early);
  assert(early.trial_end);
  const uncertain = await admit(midway.cards[0]);

  await db.query("begin");
  await save(openPage.cards[1]);
  const applying = peer.query(migration(CHANGE));
  await blocked(db, peer);
  await db.query("commit");
  await applying;
  await db.query("insert into admin_users values ($1, 'founder@example.invalid', 'Founder')", [founder]);

  for (const f of [saved, planned, openPage, midway]) assert.equal((await grant(f.parent)).source, "earlier_offer");
  assert.equal(await grant(looking.parent), undefined);

  assert.equal((await offer(saved)).window, "new");
  const kept = await admit(saved.cards[0]);
  assert.equal(Date.parse(kept.trial_end) - Date.parse(kept.at), 30 * DAY);
  assert.equal((await admit(planned.cards[1])).trial_end, early.trial_end);
  const replayed = await admit(midway.cards[0]);
  assert.deepEqual([replayed.admitted, replayed.key, replayed.trial_end], [false, uncertain.key, uncertain.trial_end]);

  assert.equal((await rpc("family_plan_offer", [looking.parent, looking.children[0], 7999])).window, "new");
  await save(looking.cards[0]);
  assert.equal((await grant(looking.parent)).source, "checkout");
  assert((await admit(looking.cards[0])).trial_end);

  const paid = await family(3);
  assert.deepEqual(await offer(paid), { monthly_cents: 7999, window: "none", ends_at: null });
  assert.equal(await page(paid, 0, "cs_paid", { monthly_cents: 7999, window: "new", ends_at: null }), false);
  assert.equal(await page(paid, 0, "cs_paid"), true);
  assert.equal(await page(paid, 0, "cs_paid"), true);
  await save(paid.cards[0], "cs_paid");
  assert.equal(await grant(paid.parent), undefined);
  const key = randomUUID();
  const first = await admit(paid.cards[0], { key });
  assert.deepEqual([first.monthly_cents, first.trial_end, first.admitted], [7999, null, true]);
  const again = await admit(paid.cards[0], { key: randomUUID() });
  assert.deepEqual([again.key, again.trial_end, again.admitted], [key, null, false]);
  await assert.rejects(admit(paid.cards[1]), /family_start_pending/);
  assert.equal((await offer(paid, 1)).window, "unknown");
  await finish(paid.cards[0], first);
  assert.deepEqual(await offer(paid, 1), { monthly_cents: 5999, window: "ended", ends_at: null });
  const sibling = await admit(paid.cards[1]);
  assert.deepEqual([sibling.monthly_cents, sibling.trial_end], [5999, null]);
  await finish(paid.cards[1], sibling);
  assert.equal((await db.query("select ends_at from family_plan_windows where parent_id = $1", [paid.parent])).rows[0].ends_at, null);
  assert.equal((await admit(paid.cards[0], { generation: 2, purpose: "restart" })).trial_end, null);

  const refused = await family();
  const no = await admit(refused.cards[0]);
  await finish(refused.cards[0], no, "refused");
  assert.equal((await offer(refused)).window, "none");

  await assert.rejects(set(refused.parent, true), /admin_required/);
  await assert.rejects(rpc("admin_family_free_month", [refused.parent]), /admin_required/);
  await asFounder(); await asFounder(peer);

  assert.equal(await set(paid.parent, true), "plan_started");
  assert.equal(await set(refused.parent, true), "saved");
  assert.equal((await admit(refused.cards[0], { generation: 2 })).trial_end === null, false);
  assert.equal(await set(refused.parent, false), "plan_started");

  const chosen = await family();
  await page(chosen, 0, "cs_before");
  await save(chosen.cards[0], "cs_before");
  assert.equal(await set(chosen.parent, true), "saved");
  const given = await grant(chosen.parent);
  assert.deepEqual([given.source, given.granted_by, given.promised_at], ["founder", founder, null]);
  assert.equal(await set(chosen.parent, true), "saved");
  assert.deepEqual(await grant(chosen.parent), given);
  assert.equal(await set(chosen.parent, false), "saved");
  assert.equal(await set(chosen.parent, false), "saved");
  assert.equal((await offer(chosen)).window, "none");
  assert.equal((await rpc("admin_family_free_month", [chosen.parent])).taken_back_by, "Founder");
  assert.equal(await set(chosen.parent, true), "saved");

  assert.equal(await page(chosen, 1, "cs_free"), true);
  assert.equal(await set(chosen.parent, false), "saved");
  await save(chosen.cards[1], "cs_free");
  assert.equal((await offer(chosen)).window, "new");
  assert.equal(await set(chosen.parent, false), "promised");
  assert.deepEqual(await rpc("admin_family_free_month", [chosen.parent]).then((r) => [r.given, r.promised, r.plan_started]), [true, true, false]);
  const free = await admit(chosen.cards[0]);
  assert.equal(Date.parse(free.trial_end) - Date.parse(free.at), 30 * DAY);
  await finish(chosen.cards[0], free);
  const open = await offer(chosen, 1);
  assert.deepEqual([open.monthly_cents, open.window, Date.parse(open.ends_at)], [5999, "open", Date.parse(free.trial_end)]);
  assert.equal((await admit(chosen.cards[1])).trial_end, free.trial_end);

  const takenFirst = await family();
  await set(takenFirst.parent, true);
  await db.query("begin");
  assert.equal(await set(takenFirst.parent, false), "saved");
  const lateStart = admit(takenFirst.cards[0], { on: peer });
  await blocked(db, peer);
  await db.query("commit");
  assert.equal((await lateStart).trial_end, null);

  const startedFirst = await family();
  await set(startedFirst.parent, true);
  await db.query("begin");
  assert((await admit(startedFirst.cards[0])).trial_end);
  const lateTake = set(startedFirst.parent, false, peer);
  await blocked(db, peer);
  await db.query("commit");
  assert.equal(await lateTake, "plan_started");

  const paidFirst = await family();
  await db.query("begin");
  assert.equal((await admit(paidFirst.cards[0])).trial_end, null);
  const lateGive = set(paidFirst.parent, true, peer);
  await blocked(db, peer);
  await db.query("commit");
  assert.equal(await lateGive, "plan_started");
  assert.equal(await grant(paidFirst.parent), undefined);

  const twice = await family();
  assert.deepEqual(await Promise.all([set(twice.parent, true), set(twice.parent, true, peer)]), ["saved", "saved"]);
  const race = await Promise.allSettled([admit(twice.cards[0]), admit(twice.cards[1], { on: peer })]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(race.find((r) => r.status === "rejected").reason.message, /family_start_pending/);
  assert.equal((await db.query("select count(*)::int n from plan_starts where parent_id = $1", [twice.parent])).rows[0].n, 1);

  for (const role of ["anon", "authenticated"]) {
    for (const fn of ["family_plan_offer_v2(uuid,uuid,integer)", "record_plan_checkout_terms(uuid,text,integer,integer,text,timestamptz)", "has_family_free_month(uuid)"]) {
      assert.equal((await db.query("select has_function_privilege($1, 'public.' || $2, 'execute') ok", [role, fn])).rows[0].ok, false);
    }
    for (const table of ["family_free_months", "plan_checkout_terms"]) {
      assert.equal((await db.query("select has_table_privilege($1, 'public.' || $2, 'select') ok", [role, table])).rows[0].ok, false);
    }
  }
  assert.equal((await db.query("select has_table_privilege('service_role', 'public.family_free_months', 'insert') ok")).rows[0].ok, false);
}

async function blocked(holder, waiter) {
  for (const end = Date.now() + 3000; Date.now() < end; await delay(10)) {
    const { rows } = await holder.query("select $1 = any(pg_blocking_pids($2)) as blocked", [holder.processID, waiter.processID]);
    if (rows[0].blocked) return;
  }
  assert.fail("expected the second connection to wait for the first");
}
