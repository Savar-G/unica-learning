import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { FREE_MONTHS, installFamilyPlans } from "./family_free_month.mjs";

const CHANGE = "20261226210000_us_plan_currency.sql";

export default async function checkUsPlanCurrency({ db: host, migration }) {
  const database = "us_plan_currency_test";
  const db = new Client({ host: host.host, port: host.port, user: host.user, database });
  await host.query(`create database ${database}`);
  try {
    await db.connect();
    await installFamilyPlans(db, migration);
    await db.query(migration(FREE_MONTHS));
    await db.query(`
      alter table public.parents add column name text, add column created_at timestamptz not null default now();
      alter table public.children add column first_name text, add column subdivision text;
      alter table public.card_setups add column checkout_version text;
      create table public.test_accounts (parent_id uuid primary key);
      create table public.workbooks (id uuid primary key, child_id uuid, status text not null);
      create table public.ai_usage_events (created_at timestamptz, feature text, provider text, model text, cost_usd numeric, calls integer, parent_id uuid, child_id uuid,
        usage_context text, key_alias text, key_id text, cost_basis text, source_kind text, source_id text, generation_id text, imported_at timestamptz);
      create table public.workbook_run_ai_calls (created_at timestamptz, kind text, provider text, model text, usd numeric, requests integer, parent_id uuid, child_id uuid, run_id uuid);
      create table public.maya_calls (id uuid, kind text);
      create table public.maya_spend (created_at timestamptz, what text, cost_micros bigint, parent_id uuid, child_id uuid, call_id uuid);
      create table public.scan_marking_spend (created_at timestamptz, model text, charged_micros bigint);
      create table public.parent_explanation_spend (created_at timestamptz, model text, charged_micros bigint);
    `);
    await check(db, migration);
  } finally {
    await Promise.allSettled([db.end()]);
    await host.query(`drop database ${database} with (force)`);
  }
}

async function check(db, migration) {
  const rpc = async (name, args) => (await db.query(`select public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")}) value`, args)).rows[0].value;
  const family = async (...countries) => {
    const parent = randomUUID(), children = countries.map(() => randomUUID()), cards = countries.map(() => randomUUID());
    await db.query("insert into parents(id) values ($1)", [parent]);
    for (const [n, country] of countries.entries()) {
      await db.query("insert into children(id, parent_id, country) values ($1, $2, $3)", [children[n], parent, country]);
      await db.query("insert into card_setups(id, parent_id, child_id, stripe_customer_id) values ($1, $2, $3, $4)", [cards[n], parent, children[n], "cus_" + cards[n]]);
    }
    return { parent, children, cards };
  };
  const card = async (id) => (await db.query("select currency, price::float8 price from card_setups where id = $1", [id])).rows[0];
  const quote = (f, n, currency, price) => db.query("update card_setups set currency = $2, price = $3 where id = $1", [f.cards[n], currency, price]);
  const move = (f, n, country) => db.query("update children set country = $2 where id = $1", [f.children[n], country]);
  const save = (f, n, session, price) => db.query("update card_setups set card_saved_at = now(), card_saved_session = $2, price = $3 where id = $1", [f.cards[n], session, price]);
  const offer = (f, n, agreed) => rpc("family_plan_offer_v3", [f.parent, f.children[n], agreed]);
  const open = async (f, n, session, agreed) => {
    const o = await offer(f, n, agreed);
    assert.equal(await rpc("record_plan_checkout_terms_v2", [f.cards[n], session, agreed, o.monthly_cents, o.window, o.currency, o.ends_at]), true);
    return o;
  };

  const before = await family("CA");
  await save(before, 0, "cs_before", 79.99);
  await db.query(migration(CHANGE));
  assert.deepEqual(await card(before.cards[0]), { currency: "CAD", price: 79.99 });

  const canada = await family("CA", null);
  for (const n of [0, 1]) assert.deepEqual(await offer(canada, n, 7999), { monthly_cents: 7999, window: "none", ends_at: null, currency: "CAD" });

  const us = await family("US", "US");
  assert.equal((await offer(us, 0, 5599)).currency, "USD");
  assert.equal((await offer(us, 0, 7999)).monthly_cents, 5599, "a Canadian price is never offered in US dollars");
  assert.equal((await rpc("tell_family_plan_offer_v2", [us.parent, us.children[0], 7999])).currency, "USD");
  assert.equal(await rpc("record_plan_checkout_terms_v2", [us.cards[0], "cs_wrong_currency", 7999, 5599, "none", "CAD", null]), false);

  await assert.rejects(rpc("tell_family_plan_offer", [us.parent, us.children[0], 7999]), /plan_currency_unsupported/, "the earlier site is told no US price");
  for (const cents of [5599, 7999]) {
    await assert.rejects(rpc("record_plan_checkout_terms", [us.cards[0], "cs_old_site", 7999, cents, "none", null]), /plan_currency_unsupported/, "the earlier site opens no US page");
  }
  assert.equal((await db.query("select count(*)::integer n from plan_checkout_terms where session_id in ('cs_old_site', 'cs_wrong_currency')")).rows[0].n, 0);
  assert.deepEqual(await rpc("tell_family_plan_offer", [canada.parent, canada.children[0], 7999]), { monthly_cents: 7999, window: "none", ends_at: null });
  assert.equal(await rpc("record_plan_checkout_terms", [canada.cards[0], "cs_old_canada", 7999, 7999, "none", null]), true);
  assert.equal((await db.query("select currency from plan_checkout_terms where session_id = 'cs_old_canada'")).rows[0].currency, "CAD");
  await move(before, 0, "US");
  assert.equal((await rpc("tell_family_plan_offer", [before.parent, before.children[0], 7999])).monthly_cents, 7999, "a card saved in Canada keeps working on the earlier site");
  await quote(us, 0, "USD", 55.99);
  await open(us, 0, "cs_us", 7999);
  await save(us, 0, "cs_us", 55.99);
  assert.deepEqual(await card(us.cards[0]), { currency: "USD", price: 55.99 });
  assert.equal(await rpc("family_plan_price", [us.parent, us.cards[0], 5599]), 5599);
  const start = await rpc("admit_family_plan_start", [us.cards[0], 1, randomUUID(), "pm", "initial", 5599, ""]);
  assert.equal(start.monthly_cents, 5599);
  await rpc("finish_plan_start", [us.cards[0], start.generation, "started", "sub_us", new Date(Date.now() + 2000).toISOString(), false]);
  assert.equal((await offer(us, 1, 5599)).monthly_cents, 3999);
  await quote(us, 1, "USD", 39.99);
  await open(us, 1, "cs_us_second", 7999);
  await save(us, 1, "cs_us_second", 39.99);
  assert.equal(await rpc("family_plan_price", [us.parent, us.cards[1], 5599]), 3999);

  const both = await family("CA", "US");
  await save(both, 0, "cs_both", 79.99);
  const first = await rpc("admit_family_plan_start", [both.cards[0], 1, randomUUID(), "pm", "initial", 7999, ""]);
  await rpc("finish_plan_start", [both.cards[0], first.generation, "started", "sub_both", new Date(Date.now() + 2000).toISOString(), false]);
  assert.deepEqual([(await offer(both, 1, 5599)).monthly_cents, (await offer(both, 1, 5599)).currency], [3999, "USD"]);

  const moved = await family("US");
  await quote(moved, 0, "USD", 55.99);
  await open(moved, 0, "cs_moved", 7999);
  await move(moved, 0, "CA");
  const inCanada = await offer(moved, 0, 7999);
  assert.deepEqual([inCanada.monthly_cents, inCanada.currency], [7999, "CAD"], "a US price is never offered in Canadian dollars");
  await quote(moved, 0, "CAD", 79.99);
  await open(moved, 0, "cs_moved_later", 7999);
  await save(moved, 0, "cs_moved", 55.99);
  assert.deepEqual(await card(moved.cards[0]), { currency: "USD", price: 55.99 }, "the page the parent finished decides the currency");
  const settled = await offer(moved, 0, 5599);
  assert.deepEqual([settled.monthly_cents, settled.currency], [5599, "USD"]);
  await db.query("update card_setups set currency = 'CAD' where id = $1", [moved.cards[0]]);
  assert.equal((await card(moved.cards[0])).currency, "USD", "a saved card keeps its currency");
  assert.equal((await db.query("select currency from plan_checkout_terms where session_id = 'cs_moved_later'")).rows[0].currency, "CAD");

  const history = await family("US", "US");
  for (const n of [0, 1]) {
    await quote(history, n, "USD", 55.99);
    await save(history, n, "cs_history_" + n, 55.99);
    await db.query("insert into child_plan_states(child_id, parent_id, kind, event_at, event_id, read_at) values ($1, $2, 'paying', now() - make_interval(hours => $3), 'evt', now())", [history.children[n], history.parent, 3 - n]);
  }
  await rpc("seed_family_plan_history", [history.parent]);
  const seeded = await db.query("select monthly_cents from child_plan_prices where parent_id = $1 order by monthly_cents desc", [history.parent]);
  assert.deepEqual(seeded.rows.map(r => r.monthly_cents), [5599, 3999]);

  const people = await family("US", "CA", "GB");
  assert.deepEqual(await Promise.all(people.children.map(id => rpc("report_checkout_eligible", [id]))), [false, false, false]);
  await db.query("insert into test_accounts values ($1)", [people.parent]);
  assert.deepEqual(await Promise.all(people.children.map(id => rpc("report_checkout_eligible", [id]))), [true, true, false]);
  await db.query("insert into workbooks values ($1, $2, 'voided')", [randomUUID(), people.children[0]]);
  assert.equal(await rpc("report_checkout_eligible", [people.children[0]]), true);
  await db.query("insert into workbooks values ($1, $2, 'draft')", [randomUUID(), people.children[0]]);
  assert.equal(await rpc("report_checkout_eligible", [people.children[0]]), false);

  const admin = randomUUID();
  await db.query("insert into admin_users values ($1, 'founder@example.invalid', 'Founder')", [admin]);
  await db.query("select set_config('test.admin', $1, false)", [admin]);
  const costs = await rpc("admin_child_unit_cost_families", []);
  const currencies = costs.find(f => f.parent_id === both.parent).children.map(c => [c.id, c.currency]);
  assert.deepEqual(Object.fromEntries(currencies), { [both.children[0]]: "CAD", [both.children[1]]: "USD" });

  const mixed = await family("CA", "US");
  for (const [n, cents] of [7999, 3999].entries()) {
    await db.query("insert into child_plan_states(child_id, parent_id, kind, monthly_cents, event_at, event_id, read_at) values ($1, $2, 'paying', $3, now(), 'evt', now())", [mixed.children[n], mixed.parent, cents]);
  }
  await db.query("insert into ai_usage_events(created_at, feature, provider, model, cost_usd, calls, parent_id, usage_context, key_alias, cost_basis) values (now(), 'other', 'openrouter', 'model', 1, 1, $1, 'production', 'unknown', 'provider')", [mixed.parent]);
  const usage = await rpc("admin_ai_usage_v2", [new Date(Date.now() - 3600e3), new Date(Date.now() + 3600e3), true, 1.4, null]);
  assert.equal(usage.families.find(f => f.parent_id === mixed.parent).revenue_cents, 7999 + 5599, "US prices count in Canadian dollars");

  await assert.rejects(db.query("update card_setups set currency = 'EUR' where id = $1", [canada.cards[0]]), /card_setups_currency_check/);
  const { rows: [access] } = await db.query(`select has_function_privilege('service_role', 'family_plan_offer_v3(uuid,uuid,integer)', 'execute') service,
    has_function_privilege('authenticated', 'family_plan_offer_v3(uuid,uuid,integer)', 'execute') parents,
    has_function_privilege('anon', 'admin_ai_usage_v2(timestamptz,timestamptz,boolean,numeric,timestamptz[])', 'execute') visitors`);
  assert.deepEqual(access, { service: true, parents: false, visitors: false });
  for (const name of ["child_plan_currency(uuid)", "plan_list_cents(text,boolean)", "keep_checkout_currency()"]) {
    const { rows } = await db.query("select count(*)::integer n from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = ('public.' || $1)::regprocedure and a.grantee <> p.proowner", [name]);
    assert.equal(rows[0].n, 0, name + " is closed");
  }
}
