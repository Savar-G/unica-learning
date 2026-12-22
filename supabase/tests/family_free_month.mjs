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

export async function install(db, migration) {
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
    create table public.parents (id uuid primary key, deletion_requested_at timestamptz, time_zone text, postal text, email text, source jsonb not null default '{}');
    create table public.children (id uuid primary key, parent_id uuid not null references public.parents on delete cascade,
      province text, created_at timestamptz not null default now(), unique (id, parent_id));
    create table public.card_setups (id uuid primary key, parent_id uuid not null references public.parents on delete cascade,
      child_id uuid not null unique references public.children on delete cascade, price numeric not null default 79.99,
      stripe_customer_id text, card_saved_at timestamptz, card_saved_session text);
    create table public.child_deletions (child_id uuid primary key);
    create table public.family_deletions (parent_id uuid primary key);
    create table public.card_setup_alerts (parent_id uuid, child_id uuid, card_setup_id uuid, checkout_session_id text unique, setup_intent_id text,
      v2_attempt_id uuid, reason text, detail text);
    alter table public.children add column country text;
    alter table public.card_setups add column plan text not null default 'one', add column updated_at timestamptz;
    create table public.family_delete_holds (parent_id uuid, lease_until timestamptz);
    create table public.child_card_updates (child_id uuid primary key, parent_id uuid, pending_plan_key text, pending_plan_card text, pending_plan_at timestamptz);
    create table public.workbook_runs (id uuid primary key);
  `);
  await section("20261011_add_family_deletion.sql", /create function public\.assert_family_writable[\s\S]*?\$\$;/);
  await db.query(`create function public.fence_family_write() returns trigger language plpgsql as
    $$ begin perform public.assert_family_writable(new.parent_id); return new; end $$;
    create function public.fence_child_delete_write() returns trigger language plpgsql as $$ begin return new; end $$;`);
  await section("20261209010649_assessment_waitlist.sql", /create table public\.assessment_waitlist \([\s\S]*?\n\);/);
  await section("20261105_plan_starts.sql", /create table public\.plan_starts \([\s\S]*?create trigger fence_family_write[\s\S]*?;/);
  await section("20261105_plan_starts.sql", /create function public\.team_end_plan_start[\s\S]*?end \$\$;/);
  await db.query(migration("20261105210902_plan_start_recovery_matching_key.sql"));
  await db.query("drop trigger fence_family_write on public.plan_starts; create trigger fence_plan_start_write before insert or update on public.plan_starts for each row execute function public.fence_plan_start_write()");
  await section("20261104_add_child_plan_states.sql", /create table public\.child_plan_states \([\s\S]*?\n\);/);
  await section("20261207180000_card_offer_recheck.sql", /create function public\.record_report_card_v1\([\s\S]*?end \$\$;/);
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
  const grant = async (parent) => (await db.query("select * from family_free_months where parent_id = $1 order by revoked_at is null desc, granted_at desc", [parent])).rows[0];
  const founder = randomUUID();
  const asFounder = async (on = db) => { await on.query("select set_config('test.admin', $1, false)", [founder]); };
  const set = (parent, value, on = db) => rpc("admin_set_family_free_month", [parent, value], on);

  const saved = await family(), planned = await family(), looking = await family(), openPage = await family(), midway = await family();
  await save(saved.cards[0]);
  const early = await admit(planned.cards[0]);
  await finish(planned.cards[0], early);
  assert(early.trial_end);
  const uncertain = await admit(midway.cards[0]);
  const waiting = await family(), late = await family();
  await save(waiting.cards[1]);
  await finish(late.cards[0], await admit(late.cards[0]));
  await db.query("update plan_starts set started_at = started_at - interval '2 days' where parent_id = $1", [late.parent]);
  await save(late.cards[1]);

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
  await rpc("tell_family_plan_offer", [chosen.parent, chosen.children[1], 7999]);
  assert.equal((await offer(chosen)).window, "new");
  assert.equal(await set(chosen.parent, false), "promised");
  assert.deepEqual(await rpc("admin_family_free_month", [chosen.parent]).then((r) => [r.given, r.promised, r.plan_started]), [true, true, false]);
  const free = await admit(chosen.cards[0]);
  assert.equal(Date.parse(free.trial_end) - Date.parse(free.at), 30 * DAY);
  await finish(chosen.cards[0], free);
  const open = await offer(chosen, 1);
  assert.deepEqual([open.monthly_cents, open.window, Date.parse(open.ends_at)], [5999, "open", Date.parse(free.trial_end)]);
  assert.equal((await admit(chosen.cards[1])).trial_end, free.trial_end, "a card saved without a promise shares the family's month");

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

  const complete = (f, n, session, saved = new Date().toISOString()) =>
    rpc("record_report_card_v1", [f.cards[n], "cus_" + f.cards[n], saved, "one", 79.99, session, null, true, "offered", null, null, false, null, null]);
  const days = (start) => (Date.parse(start.trial_end) - Date.parse(start.at)) / DAY;
  const history = async (parent) => (await db.query("select source, granted_by, promised_at is not null promised, revoked_by from family_free_months where parent_id = $1 order by granted_at", [parent])).rows;
  const scenarios = {
    "an old free page finished after a paid page keeps its promise": async () => {
      const f = await family();
      assert.equal(await page(f, 0, "cs_new_paid"), true);
      assert.equal((await complete(f, 0, "cs_new_paid")).recorded, true);
      const old = await complete(f, 0, "cs_old_free");
      assert.deepEqual([old.status, old.recorded], ["saved", false]);
      assert.equal(days(await admit(f.cards[0])), 30);
    },
    "a free page opened before the founder's change cannot lose its month": async () => {
      const f = await family();
      await page(f, 0, "cs_a_paid"); await complete(f, 0, "cs_a_paid");
      await set(f.parent, true);
      assert.equal(await page(f, 1, "cs_b_free"), true);
      assert.equal(await set(f.parent, false), "promised");
      const a = await admit(f.cards[0]);
      await finish(f.cards[0], a);
      await complete(f, 1, "cs_b_free");
      const b = await admit(f.cards[1]);
      assert.equal(days(b), 30);
      assert(b.trial_end >= a.trial_end);
    },
    "a page from the earlier site keeps its month after a sibling paid": async () => {
      const f = await family(3);
      await page(f, 0, "cs_paid_first"); await complete(f, 0, "cs_paid_first");
      const a = await admit(f.cards[0]);
      assert.equal(a.trial_end, null);
      await finish(f.cards[0], a);
      await complete(f, 1, "cs_earlier_site");
      assert.deepEqual([(await offer(f, 1)).window, (await offer(f, 1)).monthly_cents], ["own", 5999]);
      const no = await admit(f.cards[1]);
      assert.deepEqual([days(no), no.monthly_cents], [30, 5999]);
      await finish(f.cards[1], no, "refused");
      const b = await admit(f.cards[1], { generation: 2 });
      assert.equal(days(b), 30);
      await finish(f.cards[1], b);
      assert.equal((await offer(f, 2)).window, "ended", "a child with no promise gets no month");
      await complete(f, 2, "cs_third_earlier_site");
      assert.equal((await offer(f, 2)).window, "own", "a sibling's month never uses up a promise");
      assert.equal(days(await admit(f.cards[2])), 30);
      assert.equal(await set(f.parent, false), "plan_started");
    },
    "a parent who was told keeps the month": async () => {
      const f = await family();
      await page(f, 0, "cs_told"); await complete(f, 0, "cs_told");
      await set(f.parent, true);
      assert.equal((await offer(f)).window, "new");
      assert.equal((await grant(f.parent)).promised_at, null, "an admin's read tells the parent nothing");
      assert.equal((await rpc("tell_family_plan_offer", [f.parent, f.children[0], 7999])).window, "new");
      assert.equal(await set(f.parent, false), "promised");
      assert.equal(days(await admit(f.cards[0])), 30);
      const none = await family();
      assert.equal((await rpc("tell_family_plan_offer", [none.parent, none.children[0], 7999])).window, "none");
      assert.equal(await grant(none.parent), undefined);
    },
    "telling a parent and taking the month back wait for each other": async () => {
      const f = await family();
      await set(f.parent, true);
      await db.query("begin");
      assert.equal(await set(f.parent, false), "saved");
      const told = rpc("tell_family_plan_offer", [f.parent, f.children[0], 7999], peer);
      told.catch(() => {});
      await blocked(db, peer);
      await db.query("commit");
      assert.equal((await told).window, "none");
      await set(f.parent, true);
      await db.query("begin");
      assert.equal((await rpc("tell_family_plan_offer", [f.parent, f.children[0], 7999])).window, "new");
      const taken = set(f.parent, false, peer);
      await blocked(db, peer);
      await db.query("commit");
      assert.equal(await taken, "promised");
    },
    "every grant and every time it was taken back stays on record": async () => {
      const f = await family();
      await set(f.parent, true); await set(f.parent, false); await set(f.parent, true); await set(f.parent, false);
      await complete(f, 0, "cs_history");
      assert.deepEqual(await history(f.parent), [
        { source: "founder", granted_by: founder, promised: false, revoked_by: founder },
        { source: "founder", granted_by: founder, promised: false, revoked_by: founder },
        { source: "checkout", granted_by: null, promised: true, revoked_by: null },
      ]);
      const now = await rpc("admin_family_free_month", [f.parent]);
      assert.deepEqual([now.given, now.source, now.promised, now.taken_back_at], [true, "checkout", true, null]);
    },
    "a family's saved sign-up discount is found from its account or its waiting-list email": async () => {
      const promo = (parent) => rpc("family_signup_promo", [parent]);
      const [plain, account, waiting] = [await family(), await family(), await family()];
      await db.query("update parents set source = '{\"utm_source\":\"flyer\"}' where id = $1", [plain.parent]);
      await db.query("update parents set source = '{\"signup_promo_code\":\"STMATTHEWS\"}' where id = $1", [account.parent]);
      const { rows: [{ email }] } = await db.query("update parents set email = 'Waiting@Example.invalid' where id = $1 returning email", [waiting.parent]);
      await db.query("insert into assessment_waitlist (email, grade, promo_code) values (lower($1), 4, 'STMATTHEWS')", [email]);
      assert.deepEqual([await promo(plain.parent), await promo(account.parent), await promo(waiting.parent)], [null, "STMATTHEWS", "STMATTHEWS"]);
      for (const role of ["anon", "authenticated"]) {
        const { rows: [{ allowed }] } = await db.query("select has_function_privilege($1, 'public.family_signup_promo(uuid)', 'execute') allowed", [role]);
        assert.equal(allowed, false);
      }
    },
    "billing never charges more than a page said": async () => {
      for (const free of [false, true]) {
        const f = await family(3);
        if (free) await set(f.parent, true);
        const told = [await offer(f, 0), await offer(f, 1)];
        const b = await admit(f.cards[1]);
        await finish(f.cards[1], b);
        const a = await admit(f.cards[0]);
        assert.deepEqual([told[0].monthly_cents, told[1].monthly_cents, b.monthly_cents, a.monthly_cents], [7999, 7999, 7999, 5999]);
        await finish(f.cards[0], a);
        const quoted = (await offer(f, 2)).monthly_cents;
        await db.query("delete from children where id = $1", [f.children[1]]);
        assert((await admit(f.cards[2])).monthly_cents <= quoted);
      }
    },
  };

  const age = async (parent, days = 40) => {
    const gap = `interval '${days} days'`;
    await db.query(`update plan_starts set started_at = started_at - ${gap}, first_charge_at = first_charge_at - ${gap}, trial_end = trial_end - ${gap} where parent_id = $1`, [parent]);
    await db.query(`update family_plan_windows set started_at = started_at - ${gap}, ends_at = ends_at - ${gap} where parent_id = $1`, [parent]);
  };
  const begin = async (f, n, options) => { const start = await admit(f.cards[n], options); await finish(f.cards[n], start); return start; };
  const promises = {};
  for (const [story, before] of Object.entries({
    "nobody started": async () => {},
    "a sibling started free": async (f) => { await begin(f, 0); },
    "a sibling's free month is half over": async (f) => { await begin(f, 0); await age(f.parent, 15); },
    "a sibling's free month ended": async (f) => { await begin(f, 0); await age(f.parent); },
    "a sibling's free month ended and that child was deleted": async (f) => { await begin(f, 0); await age(f.parent); await db.query("delete from children where id = $1", [f.children[0]]); },
    "a sibling's start was refused": async (f) => { await finish(f.cards[0], await admit(f.cards[0]), "refused"); },
    "this child's own start was refused": async (f) => { await finish(f.cards[2], await admit(f.cards[2]), "refused"); },
    "the team ended this child's own start": async (f) => {
      const start = await admit(f.cards[2]);
      await age(f.parent, 2);
      assert.equal(await rpc("team_end_plan_start", [f.cards[2], start.generation, founder]), true);
    },
  })) promises[`a saved promise of 30 free days holds after: ${story}`] = async () => {
    const f = await family(3);
    await set(f.parent, true);
    assert.equal(await page(f, 2, "cs_p_" + f.cards[2]), true);
    await complete(f, 2, "cs_p_" + f.cards[2]);
    await before(f);
    assert(["new", "own"].includes((await offer(f, 2)).window), (await offer(f, 2)).window);
    const { rows: [{ n }] } = await db.query("select coalesce(max(generation), 0)::int n from plan_starts where card_setup_id = $1", [f.cards[2]]);
    const start = await admit(f.cards[2], { generation: n + 1 });
    assert.equal(start.trial_end && days(start), 30);
    await finish(f.cards[2], start);
    assert.equal((await admit(f.cards[2], { generation: n + 2, purpose: "restart" })).trial_end, null, "a promise is used once");
  };
  for (const [story, before] of Object.entries({
    "a sibling started paid": async (f) => { await begin(f, 0); },
    "a sibling started paid and another used a late promise": async (f) => { await begin(f, 0); await complete(f, 1, "cs_l_" + f.cards[1]); assert.equal(days(await begin(f, 1)), 30); },
    "that sibling's month ended": async (f) => { await begin(f, 0); await complete(f, 1, "cs_l_" + f.cards[1]); await begin(f, 1); await db.query("update plan_starts set first_charge_at = now() - interval '1 day' where card_setup_id = $1", [f.cards[1]]); },
  })) promises[`a promise from the earlier site holds after: ${story}`] = async () => {
    const f = await family(3);
    await before(f);
    await complete(f, 2, "cs_e_" + f.cards[2]);
    assert.equal((await offer(f, 2)).window, "own");
    const start = await admit(f.cards[2]);
    assert.equal(start.trial_end && days(start), 30);
  };
  Object.assign(promises, {
    "a card saved before this change keeps the promise its page made, and no other": async () => {
      await begin(waiting, 0);
      await age(waiting.parent);
      assert.equal((await offer(waiting, 1)).window, "own");
      assert.equal(days(await admit(waiting.cards[1])), 30);
      assert.equal((await offer(late, 1)).window, "open");
    },
    "a page that promised no free days gives none, whatever a sibling was promised": async () => {
      const f = await family(3);
      await begin(f, 0);
      assert.equal(await page(f, 2, "cs_n_" + f.cards[2]), true);
      await complete(f, 2, "cs_n_" + f.cards[2]);
      await complete(f, 1, "cs_l_" + f.cards[1]);
      await begin(f, 1);
      assert.equal((await offer(f, 2)).window, "ended");
      assert.equal((await admit(f.cards[2])).trial_end, null);
    },
    "a page from the earlier site opened after the family's first plan began promised no month": async () => {
      const f = await family();
      await begin(f, 0);
      await age(f.parent);
      await complete(f, 1, "cs_x_" + f.cards[1]);
      assert.equal((await offer(f, 1)).window, "ended");
    },
    "deleting the child who used a month gives the family no second one": async () => {
      for (const start of ["late", "first"]) {
        const f = await family(3);
        if (start === "late") { await begin(f, 0); await complete(f, 1, "cs_d_" + f.cards[1]); }
        else await set(f.parent, true);
        assert.equal(days(await begin(f, 1)), 30);
        await age(f.parent);
        await db.query("delete from children where id = $1", [f.children[1]]);
        assert.equal((await offer(f, 2)).window, "ended", start);
        assert.equal(await set(f.parent, true), (await grant(f.parent)) ? "saved" : "plan_started", "no new grant after a plan began");
        assert.equal((await admit(f.cards[2])).trial_end, null, start);
      }
    },
  });

  const claim = (card, { generation = 1, key = randomUUID(), token = randomUUID(), purpose = "initial", max = null, wantsFree = false, paid = false, on = db } = {}) =>
    rpc("claim_plan_start", [card, generation, key, "pm", purpose, 7999, "", token, max, wantsFree, paid], on).then((answer) => ({ ...answer, token }));
  const send = (card, start, on = db) => rpc("send_plan_start", [card, start.generation, start.token], on);
  const refuse = (card, start, on = db) => rpc("refuse_plan_start", [card, start.generation, start.token], on);
  const states = async (card) => (await db.query("select string_agg(state, ',' order by generation) states from plan_starts where card_setup_id = $1", [card])).rows[0].states;
  const wait = (card, seconds = 61) => db.query("update plan_starts set claimed_at = claimed_at - make_interval(secs => $2), started_at = started_at - make_interval(secs => $2) where card_setup_id = $1 and state = 'open'", [card, seconds]);
  const claims = {
    "a stale request cannot refuse the start another request claimed": async () => {
      const f = await family();
      await set(f.parent, true);
      assert.equal((await offer(f)).window, "new");
      await set(f.parent, false);
      const two = await claim(f.cards[0], { on: peer });
      const one = await claim(f.cards[0], { max: 7999, wantsFree: true });
      assert.deepEqual([two.claim, one.claim, one.key], ["held", "busy", two.key]);
      assert.deepEqual([await refuse(f.cards[0], one), await send(f.cards[0], one)], [false, false]);
      assert.equal(await finish(f.cards[0], { generation: 1 }, "refused"), false, "the earlier site cannot refuse it either");
      assert.equal(await send(f.cards[0], two, peer), true);
      assert.deepEqual([(await claim(f.cards[0], { generation: 2 })).claim, await states(f.cards[0])], ["busy", "open"]);
      assert.equal(await finish(f.cards[0], two), true);
      assert.equal(await states(f.cards[0]), "started");
    },
    "a sent start is refused only by the request that sent it": async () => {
      const f = await family();
      const one = await claim(f.cards[0]);
      assert.equal(await send(f.cards[0], one), true);
      assert.equal((await claim(f.cards[0])).claim, "busy");
      await wait(f.cards[0]);
      const two = await claim(f.cards[0]);
      assert.deepEqual([two.claim, two.key, two.state], ["held", one.key, "open"]);
      assert.deepEqual([await refuse(f.cards[0], one), await send(f.cards[0], one)], [false, false]);
      assert.equal(await send(f.cards[0], two), true);
      assert.equal(await refuse(f.cards[0], two), false);
      assert.equal(await states(f.cards[0]), "open");
      assert.equal(await finish(f.cards[0], two), true);
      const g = await family();
      const mine = await claim(g.cards[0]);
      await send(g.cards[0], mine);
      assert.equal(await refuse(g.cards[0], mine), true);
      assert.equal((await claim(g.cards[0], { generation: 2 })).claim, "held");
    },
    "a start nobody sent is withdrawn, and its first holder can never send it": async () => {
      const f = await family();
      const one = await claim(f.cards[0]);
      await wait(f.cards[0]);
      assert.equal((await claim(f.cards[0])).claim, "withdrawn");
      const two = await claim(f.cards[0], { generation: 2 });
      assert.deepEqual([two.claim, await send(f.cards[0], one), await send(f.cards[0], two)], ["held", false, true]);
      assert.equal(await states(f.cards[0]), "refused,open");
    },
    "a start from the earlier site counts as sent": async () => {
      const f = await family();
      const old = await admit(f.cards[0]);
      assert.equal((await claim(f.cards[0])).claim, "busy");
      await wait(f.cards[0]);
      const now = await claim(f.cards[0]);
      assert.deepEqual([now.claim, now.key, await refuse(f.cards[0], now), await finish(f.cards[0], old, "refused")], ["held", old.key, false, false]);
      assert.equal(await finish(f.cards[0], old), true);
      const g = await family();
      assert.equal(await finish(g.cards[0], await admit(g.cards[0]), "refused"), true, "until a newer request holds it, the earlier site settles its own start");
    },
    "a start the earlier site picked up is never withdrawn": async () => {
      const f = await family();
      const one = await claim(f.cards[0]);
      assert.equal((await admit(f.cards[0])).key, one.key);
      assert.equal(await refuse(f.cards[0], one), false);
      await wait(f.cards[0]);
      assert.equal((await claim(f.cards[0])).claim, "held");
      assert.equal(await states(f.cards[0]), "open");
    },
    "a start whose terms changed leaves nothing behind": async () => {
      const f = await family();
      await assert.rejects(claim(f.cards[0], { wantsFree: true }), /plan_start_offer_changed/);
      await assert.rejects(claim(f.cards[0], { max: 5999 }), /plan_start_offer_changed/);
      await set(f.parent, true);
      await assert.rejects(claim(f.cards[0], { paid: true }), /plan_start_free_month/);
      assert.equal(await states(f.cards[0]), null);
      assert.equal((await offer(f)).window, "new");
      assert.equal((await claim(f.cards[1], { max: 7999, wantsFree: true })).claim, "held");
    },
    "a sent start older than 23 hours is not sent again": async () => {
      const f = await family();
      const one = await claim(f.cards[0]);
      await send(f.cards[0], one);
      await wait(f.cards[0], 23 * 3600 + 1);
      assert.equal(await send(f.cards[0], one), false);
    },
    "sending and withdrawing one start wait for each other": async () => {
      for (const winner of ["send", "withdraw"]) {
        const f = await family();
        const one = await claim(f.cards[0]);
        await wait(f.cards[0]);
        await db.query("begin");
        const first = winner === "send" ? await send(f.cards[0], one) : await claim(f.cards[0]);
        const second = winner === "send" ? claim(f.cards[0], { on: peer }) : send(f.cards[0], one, peer);
        second.catch(() => {});
        await blocked(db, peer);
        await db.query("commit");
        if (winner === "send") assert.deepEqual([first, (await second).claim, (await second).key, await states(f.cards[0])], [true, "held", one.key, "open"]);
        else assert.deepEqual([first.claim, await second, await states(f.cards[0])], ["withdrawn", false, "refused"]);
      }
    },
    "two first claims, two takeovers and two siblings leave one start in flight": async () => {
      const f = await family();
      const pair = await Promise.all([claim(f.cards[0]), claim(f.cards[0], { on: peer })]);
      assert.deepEqual(pair.map((x) => x.claim).sort(), ["busy", "held"]);
      const holder = pair.find((x) => x.claim === "held");
      await send(f.cards[0], holder);
      await wait(f.cards[0]);
      const next = await Promise.all([claim(f.cards[0]), claim(f.cards[0], { on: peer })]);
      assert.deepEqual([next.map((x) => x.claim).sort(), new Set(next.map((x) => x.key)).size], [["busy", "held"], 1]);
      const g = await family();
      const siblings = await Promise.allSettled([claim(g.cards[0]), claim(g.cards[1], { on: peer })]);
      assert.deepEqual(siblings.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
      assert.match(siblings.find((x) => x.status === "rejected").reason.message, /family_start_pending/);
    },
    "a deleted family's start is neither sent nor withdrawn into a new one": async () => {
      const f = await family();
      const one = await claim(f.cards[0]);
      await db.query("update parents set deletion_requested_at = now() where id = $1", [f.parent]);
      await assert.rejects(send(f.cards[0], one), /family_unavailable/);
      assert.equal(await refuse(f.cards[0], one), true);
      await assert.rejects(claim(f.cards[0], { generation: 2 }), /family_unavailable/);
    },
    "a start the team ended frees the family for the next one": async () => {
      const f = await family();
      const one = await claim(f.cards[0]);
      await send(f.cards[0], one);
      await wait(f.cards[0], 24 * 3600 + 1);
      assert.equal(await rpc("team_end_plan_start", [f.cards[0], 1, founder]), true);
      assert.equal((await claim(f.cards[1])).claim, "held");
    },
  };
  Object.assign(scenarios, promises, claims);
  const only = process.env.ONLY;
  const failures = [];
  for (const [name, run] of Object.entries(scenarios)) {
    if (only && !name.includes(only)) continue;
    try { await run(); } catch (error) { failures.push(`${name}: ${error.message.split("\n").slice(0, 6).join(" ")}`); await db.query("rollback").catch(() => {}); await peer.query("rollback").catch(() => {}); }
  }
  assert.deepEqual(failures, []);

  for (const role of ["anon", "authenticated"]) {
    for (const fn of ["family_plan_offer_v2(uuid,uuid,integer)", "record_plan_checkout_terms(uuid,text,integer,integer,text,timestamptz)", "has_family_free_month(uuid)", "tell_family_plan_offer(uuid,uuid,integer)", "keep_checkout_free_month(uuid,uuid,text)", "promise_family_free_month(uuid)", "child_free_month_owed(uuid)", "claim_plan_start(uuid,integer,text,text,text,integer,text,uuid,integer,boolean,boolean)", "send_plan_start(uuid,integer,uuid)", "refuse_plan_start(uuid,integer,uuid)", "admit_family_plan_start(uuid,integer,text,text,text,integer,text)", "family_plan_start_step(uuid,integer,text,text,text,integer,text)"]) {
      assert.equal((await db.query("select has_function_privilege($1, 'public.' || $2, 'execute') ok", [role, fn])).rows[0].ok, false);
    }
    for (const table of ["family_free_months", "plan_checkout_terms", "child_free_months"]) {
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
