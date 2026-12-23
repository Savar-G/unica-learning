import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire, Module } from "node:module";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { FREE_MONTHS, installFamilyPlans } from "./family_free_month.mjs";
import { CHANGE as NOTICES, installMayaNotices } from "./maya_notice_basis.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const HOUR = 3600;

export default async function checkPlanStartRecovery({ db: host, migration }) {
  const database = "plan_start_recovery_test";
  const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database });
  const db = connect(), peer = connect();
  await host.query(`create database ${database} template template0 encoding 'UTF8' locale_provider icu icu_locale 'en-US'`);
  try {
    await Promise.all([db.connect(), peer.connect()]);
    await installFamilyPlans(db, migration);
    for (const [file, pattern] of [
      ["20261105204651_plan_start_deletion_recovery.sql", /create function public\.card_recovery_rows\([\s\S]*?\$\$;/],
      ["20261105_plan_start_holds_deletion.sql", /create function public\.family_plan_start_open[\s\S]*?\$\$;/],
      ["20261105_plan_start_holds_deletion.sql", /create or replace function public\.check_parent_family_deletion[\s\S]*?end \$\$;/],
    ]) {
      const sql = migration(file).match(pattern)?.[0];
      assert(sql, "Missing plan start fixture dependency in " + file);
      await db.query(sql);
    }
    const stranded = await strandBefore(db), lost = await loseBefore(db);
    await db.query(migration(FREE_MONTHS));
    await installMayaNotices(db, migration);
    await db.query(migration(NOTICES));
    await check(db, await application(), stranded, lost);
    await closeTogether(db, peer);
  } finally {
    await Promise.allSettled([db.end(), peer.end()]);
    await host.query(`drop database ${database} with (force)`);
  }
}

async function application() {
  const { build } = require("esbuild");
  const source = `
    export { default as Stripe } from "stripe";
    export { startPlan, endStuckPlanStart } from "@/lib/stripe";
    export { supabaseCardRows } from "@/lib/card-reconcile-server";
    export { referralStarts, recoverReferrals, recordReferralInvoice, reconcileReferralInvoice } from "@/lib/referrals";
    export { referralStore } from "@/lib/referral-store";
    export { stripeReferrals } from "@/lib/referral-stripe";
    export { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";`;
  const built = await build({
    stdin: { contents: source, resolveDir: root, loader: "ts" }, tsconfig: root + "tsconfig.json",
    bundle: true, platform: "node", format: "cjs", packages: "external", write: false, logLevel: "error", alias: { "server-only": "data:text/javascript," },
  });
  const entry = new Module(root + "plan-start-recovery.cjs");
  entry.paths = Module._nodeModulePaths(root);
  entry._compile(built.outputFiles[0].text, entry.id);
  return entry.exports;
}

async function newFamily(db, count = 1) {
  const parent = randomUUID(), children = Array.from({ length: count }, () => randomUUID()), cards = children.map(() => randomUUID());
  await db.query("insert into parents(id, email) values ($1, $2)", [parent, parent + "@example.invalid"]);
  for (const [n, child] of children.entries()) {
    await db.query("insert into children(id, parent_id) values ($1, $2)", [child, parent]);
    await db.query("insert into card_setups(id, parent_id, child_id, stripe_customer_id) values ($1, $2, $3, $4)", [cards[n], parent, child, "cus_" + cards[n]]);
  }
  return { parent, children, cards };
}

const command = async (db, value) => {
  const { rows: [{ reply }] } = await db.query("select public.referral_command($1) reply", [JSON.stringify(value)]);
  assert.equal(reply.ok, true, JSON.stringify(reply));
  return reply;
};
async function refer(db, f, friend) {
  friend ??= await newFamily(db);
  const { overview } = await command(db, { action: "overview", parent: friend.parent });
  await command(db, { action: "history", parent: f.parent, customers: f.cards.map((c) => "cus_" + c), paid: false });
  await command(db, { action: "apply", parent: f.parent, code: overview.code });
  return friend;
}
const NOTICE = "2026-12-20";
const agree = (db, f, version = NOTICE) => db.query("select public.accept_maya_notice($1, $2, $1, 'agreed', clock_timestamp())", [f.parent, version]);
const claimStart = (db, card, key, claim, generation = 1) => db.query("select public.claim_agreed_plan_start($1, $2, $3, 'pm', 'initial', 7999, '', $4, $5)", [card, generation, key, claim, NOTICE]);
const claimRestart = async (db, f, card, key, claim, generation) => {
  const { rows: [{ seen }] } = await db.query("select public.preview_plan_restart($1, $2, $3, $4) seen", [f.parent, card, generation, NOTICE]);
  await db.query("select public.press_plan_restart($1, $2, clock_timestamp())", [f.parent, seen]);
  await db.query("select public.claim_agreed_plan_start($1, $2, $3, 'pm', 'restart', 7999, '', $4, $5, $6)", [card, generation, key, claim, NOTICE, seen]);
};
const deletable = async (db, f) => (await db.query("select public.check_parent_family_deletion($1) answer", [f.parent])).rows[0].answer;

async function strandBefore(db) {
  const f = await newFamily(db);
  await refer(db, f);
  const key = randomUUID();
  await db.query("select public.admit_family_plan_start($1, 1, $2, 'pm', 'restart', 7999, '')", [f.cards[0], key]);
  await command(db, { action: "start", parent: f.parent, child: f.children[0], customer: "cus_" + f.cards[0], key, cents: 7999, coupon: "half", product: "unica_math" });
  await db.query("update plan_starts set started_at = started_at - interval '25 hours' where start_key = $1", [key]);
  await db.query("select public.team_end_plan_start($1, 1, $2)", [f.cards[0], randomUUID()]);
  assert.equal(await deletable(db, f), "busy");
  return f;
}

async function loseBefore(db) {
  const lost = {};
  for (const child of ["restart", "sibling", "renewal"]) for (const left of ["absent", "reserved", "used"]) {
    if (child === "renewal" && left === "reserved") continue;
    const f = await newFamily(db, 3), n = child === "sibling" ? 1 : 0, key = randomUUID(), first = randomUUID();
    await db.query("select public.admit_family_plan_start($1, 1, $2, 'pm', 'initial', 7999, '')", [f.cards[0], first]);
    await db.query("select public.finish_family_plan_start($1, 1, 'started', $2, now(), false)", [f.cards[0], "sub_" + first]);
    await db.query("update plan_starts set started_at = started_at - interval '40 days', trial_end = trial_end - interval '40 days', first_charge_at = now() - interval '10 days' where start_key = $1", [first]);
    await db.query("update family_plan_windows set started_at = started_at - interval '40 days', ends_at = ends_at - interval '40 days' where start_key = $1", [first]);
    await refer(db, f);
    const renewal = child === "renewal";
    if (!renewal) await db.query("select public.admit_family_plan_start($1, $2, $3, 'pm', $4, 7999, '')", [f.cards[n], n ? 1 : 2, key, n ? "initial" : "restart"]);
    const { reservation } = await command(db, { ...(renewal ? { action: "reserve", invoice: "in_" + key, paid: true } : { action: "start" }), parent: f.parent, child: f.children[n], customer: "cus_" + f.cards[n], key, cents: 7999, coupon: "half", product: "unica_math" });
    assert(reservation, "the earlier site reserved the discount");
    if (!renewal) await db.query("select public.finish_family_plan_start($1, $2, $3, $4, null, false)", [f.cards[n], n ? 1 : 2, left === "used" ? "started" : "refused", left === "used" ? "sub_" + key : null]);
    if (left !== "reserved") await command(db, { action: "finish", parent: f.parent, child: f.children[n], customer: "cus_" + f.cards[n], operation: reservation.id, result: left === "used" ? "used" : "absent" });
    lost[`${child}, ${left}`] = { ...f, coupon: left === "used" ? undefined : "half" };
  }
  return lost;
}

async function lostComesBack(db, app, stripe, lost) {
  const data = supabase(db), wrong = [];
  for (const [name, f] of Object.entries(lost)) {
    const began = async () => (await db.query("select r.started_at is not null began from referral_rewards r join referral_accounts a on a.id = r.account_id where a.parent_id = $1", [f.parent])).rows[0].began;
    if (await began() !== !f.coupon) wrong.push(`${name}: after the migration the reward ${await began() ? "is still held" : "is free"}`);
    await agree(db, f, app.MAYA_NOTICE_VERSION);
    const answer = await app.startPlan(stripe.client, { cardSetup: f.cards[2], customer: "cus_" + f.cards[2], price: 79.99, deliveryConfirmed: true, purpose: "initial" }, new Date(), app.supabaseCardRows(data), app.referralStarts(referralServices(app, data, stripe))).catch((e) => ({ ok: false, error: e.message }));
    const plan = stripe.plans.find((p) => p.customer === "cus_" + f.cards[2]);
    if (!answer.ok || (plan.coupon ?? undefined) !== f.coupon) wrong.push(`${name}: the sibling pays ${plan?.cents} with ${plan?.coupon ?? "no"} discount ${answer.error ?? ""}`);
  }
  await db.query("delete from parents");
  assert.deepEqual(wrong, []);
}

function supabase(db) {
  const failures = new Map();
  const plain = (value) => (value instanceof Date ? value.toISOString() : value);
  const answer = async (run) => { try { return { data: await run(), error: null }; } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; } };
  return {
    fail(name, times = 1) { failures.set(name, times); },
    async rpc(name, args = {}) {
      const left = failures.get(name) ?? 0;
      if (left > 0) { failures.set(name, left - 1); return { data: null, error: { code: "57P01", message: "Synthetic connection loss" } }; }
      return answer(async () => {
        const names = Object.keys(args);
        const { rows, fields } = await db.query(`select * from public.${name}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")})`,
          names.map((n) => (args[n] && typeof args[n] === "object" ? JSON.stringify(args[n]) : args[n])));
        if (fields.length === 1 && fields[0].name === name) return fields[0].dataTypeID === 20 ? Number(rows[0][name]) : plain(rows[0][name]);
        return rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, plain(v)])));
      });
    },
    from(table) {
      const where = [];
      let columns = "*", tail = "";
      const read = (one) => answer(async () => {
        const { rows, fields } = await db.query(`select ${columns} from public.${table}${where.length ? " where " + where.map(([c, , many], i) => many ? `${c} = any($${i + 1})` : `${c} = $${i + 1}`).join(" and ") : ""}${tail}`, where.map(([, v]) => v));
        for (const { name } of fields.filter((f) => f.dataTypeID === 20)) for (const row of rows) row[name] &&= Number(row[name]);
        return one ? rows[0] ?? null : rows;
      });
      const query = {
        select(c) { columns = c; return query; }, eq(c, v) { where.push([c, v]); return query; },
        in(c, v) { where.push([c, v, true]); return query; }, limit(n) { tail += ` limit ${n}`; return query; },
        order(c) { tail += ` order by ${c}`; return query; }, range(a, b) { tail += ` limit ${b - a + 1} offset ${a}`; return read(false); },
        maybeSingle: () => read(true), single: () => read(true), then: (done, failed) => read(false).then(done, failed),
      };
      return query;
    },
  };
}

function fakeStripe(Stripe) {
  const plans = [], kept = new Map(), sent = [];
  const world = { plans, sent, next: null, priceFails: false, credit: false };
  const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const refusal = (type, message) => ({ error: { type, message, ...(type === "card_error" && { code: "card_declined" }) } });
  const create = (body, key) => {
    const plan = { id: "sub_" + randomUUID(), object: "subscription", livemode: false, customer: body.get("customer"), status: "active", created: Math.floor(Date.now() / 1000), trial_end: Number(body.get("trial_end")) || null,
      default_payment_method: body.get("default_payment_method"), metadata: { card_setup: body.get("metadata[card_setup]"), start_key: body.get("metadata[start_key]"), start_reason: body.get("metadata[start_reason]") },
      coupon: body.get("discounts[0][coupon]"), credit: world.credit, cents: Number(body.get("items[0][price]").split("_").at(-1)), items: { has_more: false, data: [{ price: { product: "unica_math" } }] } };
    plans.push(plan);
    kept.set(key, { status: 200, body: plan });
    return plan;
  };
  world.client = new Stripe("sk_test_synthetic", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? "GET", customer = url.pathname.split("/").at(-1);
    if (url.pathname === "/v1/prices") {
      if (world.priceFails) { world.priceFails = false; return reply(400, refusal("invalid_request_error", "Synthetic price failure")); }
      const cents = Number(url.searchParams.get("lookup_keys[0]").split("_").at(-1));
      return reply(200, { data: [{ id: "price_" + cents, active: true, currency: "cad", product: "unica_math", unit_amount: cents, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } }], has_more: false });
    }
    if (url.pathname.startsWith("/v1/products/")) return reply(200, { id: "unica_math" });
    if (url.pathname.startsWith("/v1/customers/") && method === "GET") return reply(200, { id: customer, livemode: false, discount: null, invoice_settings: { default_payment_method: { id: "pm", type: "card" } } });
    if (url.pathname === "/v1/subscriptions" && method === "GET") return reply(200, { has_more: false, data: plans.filter((p) => p.customer === url.searchParams.get("customer")) });
    if (url.pathname === "/v1/subscriptions" && method === "POST") {
      const key = new Headers(init.headers).get("idempotency-key"), body = new URLSearchParams(String(init.body));
      sent.push(key);
      if (kept.has(key)) return reply(kept.get(key).status, kept.get(key).body, { "idempotent-replayed": "true" });
      const waiting = world.next;
      world.next = null;
      const what = await waiting;
      if (what === "never arrives") throw new Error("Synthetic network loss");
      if (what === "answer is lost") { create(body, key); throw new Error("Synthetic network loss"); }
      if (what === "no, for this request") return reply(400, refusal("invalid_request_error", "Synthetic refusal"));
      const kinds = { "declines the card": [402, "card_error"], "no, kept for the key": [400, "invalid_request_error"], "fails, kept for the key": [500, "api_error"] };
      if (what) { const [status, type] = kinds[what]; kept.set(key, { status, body: refusal(type, "Synthetic " + what) }); return reply(status, kept.get(key).body); }
      return reply(200, create(body, key));
    }
    throw new Error(`Unexpected Stripe request ${method} ${url.pathname}`);
  }) });
  return world;
}

function referralServices(app, data, stripe) {
  const invoice = (plan) => ({ id: "in_" + plan.id, customer: plan.customer, subscription: plan.id, startKey: plan.metadata.start_key, status: "paid", cents: plan.cents, paidCents: plan.credit ? 0 : plan.coupon ? Math.floor(plan.cents / 2) : plan.cents,
    paidAt: plan.paidAt ??= Date.now() + 60_000, actualPayment: !plan.credit, modeMatches: true, program: true, monthly: true, renewal: !!plan.renewal, risk: plan.risk ?? "clear", couponIds: plan.coupon ? [plan.coupon] : [], otherDiscount: false });
  const started = (test) => stripe.plans.filter((p) => p.metadata.start_key && test(p));
  const real = app.stripeReferrals(stripe.client, false);
  return { store: app.referralStore(data), provider: {
    retire: real.retire, enrolled: real.enrolled, startAllowed: real.startAllowed,
    coupon: async () => ({ id: "half", product: "unica_math" }),
    invoice: async (id) => invoice(started((p) => "in_" + p.id === id)[0]),
    look: async (id) => started((p) => "in_" + p.id === id).map(invoice)[0] ?? null,
    invoices: async (customer) => started((p) => p.customer === customer).map(invoice),
  } };
}

const STARTS = ["first child", "sibling", "restart"];
const FAILURES = {
  "the price lookup fails before Stripe is asked": { before: ({ stripe }) => { stripe.priceFails = true; } },
  "the referral step fails before Stripe is asked": { before: ({ data }) => data.fail("referral_command") },
  "the last write before Stripe fails": { before: ({ data }) => data.fail("send_plan_start") },
  "the last write before Stripe fails, and so does closing the start": { before: ({ data }) => { data.fail("send_plan_start"); data.fail("refuse_plan_start", 9); }, open: true },
  "Stripe declines the card": { before: ({ stripe }) => { stripe.next = "declines the card"; } },
  "Stripe says no": { before: ({ stripe }) => { stripe.next = "no, for this request"; } },
  "the request never arrives": { before: ({ stripe }) => { stripe.next = "never arrives"; }, open: true },
  "the answer is lost": { before: ({ stripe }) => { stripe.next = "answer is lost"; }, open: true, charged: true },
  "the request never arrives and the team ends it": { before: ({ stripe }) => { stripe.next = "never arrives"; }, team: { ok: true } },
  "Stripe keeps an error and the team ends it": { before: ({ stripe }) => { stripe.next = "fails, kept for the key"; }, team: { ok: true } },
  "the answer is lost and the team looks": { before: ({ stripe }) => { stripe.next = "answer is lost"; }, team: { ok: false, error: "landed" }, charged: true },
  "the start is made and the write after it fails": { before: ({ data }) => data.fail("finish_plan_start"), open: true, charged: true },
  "the card is declined and one write after it fails": { before: ({ stripe, data }) => { stripe.next = "declines the card"; data.fail("refuse_plan_start"); } },
  "the card is declined and every write after it fails": { before: ({ stripe, data }) => { stripe.next = "declines the card"; data.fail("refuse_plan_start", 9); }, open: true, repeats: ["payment_refused"] },
  "Stripe says no for good and every write after it fails": { before: ({ stripe, data }) => { stripe.next = "no, kept for the key"; data.fail("refuse_plan_start", 9); }, open: true, repeats: ["refused", "payment_refused"] },
};

async function check(db, app, stranded, lost) {
  assert.equal(await deletable(db, stranded), "ready", "a discount an earlier start left reserved is given back");
  const { rows: [operation] } = await db.query("select state from referral_operations where parent_id = $1", [stranded.parent]);
  assert.equal(operation.state, "absent");

  const quiet = console.error;
  const stripe = fakeStripe(app.Stripe), wrong = [];
  await lostComesBack(db, app, stripe, lost);
  let count = 0;
  console.error = () => {};
  try {
    for (const kind of STARTS) for (const referral of [false, true, "a sibling uses it"]) for (const [failure, plan] of Object.entries(FAILURES)) {
      if (referral === "a sibling uses it" && (plan.charged || (plan.open && !plan.repeats))) continue;
      if (process.env.ONLY && !`${kind}, ${failure}`.includes(process.env.ONLY)) continue;
      count++;
      const problem = await story(db, app, stripe, kind, referral, plan).catch((e) => e.message.split("\n")[0]);
      await db.query("rollback");
      await db.query("delete from parents");
      if (problem) wrong.push(`${kind}${referral ? " with a referral" : ""}${referral === "a sibling uses it" ? " that a sibling uses" : ""}, ${failure}: ${problem}`);
    }
  } finally {
    console.error = quiet;
  }
  if (process.env.MATRIX) console.log(`start matrix: ${count - wrong.length} of ${count} recover`, process.env.MATRIX === "all" ? wrong : "");
  assert.deepEqual(wrong, []);
  await lateReservation(db);
  await released(db);
  await rewardAfterRefusal(db);
  await everyOrder(db, app);
  await usedAfterSiblingTookIt(db);
  await siblingWaits(db, app);
  await earliestPaymentDecides(db, app);
  await tiedPayments(db, app);
  await recordedPayments(db, app);
  await undecidedWhenReserved(db);
  await correctionCounts(db);
  await promisedAgain(db, app, stripe);
}

async function story(db, app, stripe, kind, referral, plan) {
  const data = supabase(db), rows = app.supabaseCardRows(data), services = referralServices(app, data, stripe);
  const n = kind === "sibling" ? 1 : 0, other = n + 1;
  const f = await newFamily(db, other + (referral === "a sibling uses it" ? 1 : 0)), customer = "cus_" + f.cards[n];
  await agree(db, f, app.MAYA_NOTICE_VERSION);
  const press = async (child = n, purpose = kind === "restart" ? "restart" : "initial") => {
    const once = () => pressStart(db, app, { stripe, rows, services, f, child, purpose });
    try {
      const first = await once();
      return first.error === "not_agreed" ? await once() : first;
    } catch (e) {
      return { ok: false, error: "refused", detail: e.message };
    }
  };
  if (kind !== "first child") {
    assert.equal((await press(0, "initial")).ok, true, "the earlier start");
    if (kind === "restart") stripe.plans.find((p) => p.customer === customer).status = "canceled";
  }
  if (referral) await refer(db, f);
  const earlier = stripe.plans.length;
  const made = () => stripe.plans.slice(earlier).filter((p) => p.customer === customer);
  const pass = (seconds) => db.query("update plan_starts set started_at = started_at - make_interval(secs => $2), claimed_at = claimed_at - make_interval(secs => $2) where card_setup_id = $1 and state = 'open'", [f.cards[n], seconds]);
  const settled = async (when) => { const answer = await deletable(db, f); if (answer !== "ready") throw new Error(`${when}, family deletion answers ${answer}`); };

  plan.before({ data, stripe });
  await press();
  for (const name of ["refuse_plan_start", "finish_plan_start", "send_plan_start", "referral_command"]) data.fail(name, 0);
  if (plan.team) {
    await pass(25 * HOUR);
    assert.deepEqual(await app.endStuckPlanStart(stripe.client, { cardSetup: f.cards[n], customer, generation: kind === "restart" ? 2 : 1, admin: randomUUID() }, rows), plan.team);
  }
  if (!plan.open && !plan.charged) await settled("before the retry");
  if (plan.open) await pass(61);
  if (made().length !== (plan.charged ? 1 : 0)) return `${made().length} plans before the retry`;
  let retry = referral === "a sibling uses it" && !plan.repeats ? null : await press();
  if (plan.repeats) {
    if (!plan.repeats.includes(retry.error)) return `the retry answers ${retry.error}`;
    await settled("after the repeated answer");
    if (referral !== "a sibling uses it") retry = await press();
  }
  if (referral === "a sibling uses it") {
    if (!plan.repeats && made().length) return "the failed start made a plan";
    const next = await press(other, "initial");
    if (!next.ok) return `the sibling's start answers ${next.error} ${next.detail ?? ""}`;
    const coupons = stripe.plans.slice(earlier).map((p) => p.coupon ?? "none").join();
    return coupons === "half" ? undefined : `the sibling's first payment has ${coupons} discount`;
  }
  if (!(retry.ok || (plan.team && plan.charged && retry.error === "already"))) return `the retry answers ${retry.error} ${retry.detail ?? ""}`;
  if (made().length !== 1) return `${made().length} plans`;
  if ((made()[0].coupon === "half") !== referral) return `the first payment has ${made()[0].coupon ?? "no"} discount`;
  const recovery = await app.recoverReferrals(services, () => true);
  if (recovery.failed) return `referral recovery reports ${recovery.failed} failures`;
  await settled("after recovery");
  const { rows: used } = await db.query("select o.state from referral_operations o where o.parent_id = $1 and o.state <> 'absent'", [f.parent]);
  if (used.map((x) => x.state).join() !== (referral ? "used" : "")) return `the discount is ${used.map((x) => x.state).join() || "lost"}`;
}

async function released(db) {
  for (const invoice of [null, "in_kept"]) for (const end of ["refused", "team_ended"]) {
    const f = await newFamily(db);
    await refer(db, f);
    const key = randomUUID(), claim = randomUUID();
    await agree(db, f);
    await claimStart(db, f.cards[0], key, claim);
    await command(db, { action: "start", parent: f.parent, child: f.children[0], customer: "cus_" + f.cards[0], key, cents: 7999, coupon: "half", product: "unica_math" });
    await db.query("update referral_operations set invoice = $2 where start_key = $1", [key, invoice && `${invoice}_${end}`]);
    await db.query("update plan_starts set started_at = started_at - interval '25 hours' where start_key = $1", [key]);
    if (end === "refused") await db.query("select public.refuse_plan_start($1, 1, $2)", [f.cards[0], claim]);
    else await db.query("select public.team_end_plan_start($1, 1, $2)", [f.cards[0], randomUUID()]);
    const { rows: [held] } = await db.query("select (select state from referral_operations where start_key = $1) discount, (select released from family_plan_windows where start_key = $1) window_free, (select released from child_plan_prices where start_key = $1) price_free", [key]);
    assert.deepEqual(held, { discount: invoice ? "reserved" : "absent", window_free: true, price_free: true });
  }
}

async function rewardAfterRefusal(db) {
  for (const [why, change] of Object.entries({
    "it began before this start": "update referral_rewards set started_at = started_at - interval '2 days' where id = $1",
    "recovery already marked its discount as unused": "update referral_operations o set state = 'absent' from referral_entitlements e where e.id = o.entitlement_id and e.reward_id = $1",
    "a sibling used its part": "update referral_entitlements set used_at = now() where reward_id = $1 and child_id = $2",
    "a sibling's payment holds its part": `insert into referral_operations(entitlement_id, parent_id, child_id, customer, invoice, coupon, product, cents, state)
      select id, $3, $2, 'cus', 'in_' || id, 'half', 'unica_math', 7999, 'applied' from referral_entitlements where reward_id = $1 and child_id = $2`,
  })) {
    const f = await newFamily(db, 2), key = randomUUID(), claim = randomUUID();
    await refer(db, f);
    await agree(db, f);
    await claimStart(db, f.cards[0], key, claim);
    await command(db, { action: "start", parent: f.parent, child: f.children[0], children: f.children, customer: "cus_" + f.cards[0], key, cents: 7999, coupon: "half", product: "unica_math" });
    const { rows: [{ id }] } = await db.query("select distinct e.reward_id id from referral_entitlements e where e.child_id = any($1)", [f.children]);
    const args = [id, f.children[1], f.parent];
    await db.query(change, args.slice(0, 1 + Math.max(...change.match(/\$\d/g).map((n) => n[1] - 1))));
    const { rows: [{ held }] } = await db.query("select started_at is not null held from referral_rewards where id = $1", [id]);
    assert.equal(held, true, "an open start keeps the reward");
    await db.query("select public.refuse_plan_start($1, 1, $2)", [f.cards[0], claim]);
    const { rows: [left] } = await db.query("select started_at is not null started from referral_rewards r where id = $1", [id]);
    assert.deepEqual(left, { started: why.startsWith("a sibling") }, why);
  }
}

const INVOICES = {
  "a zero-dollar invoice with the discount": { status: "paid", paidCents: 0, couponIds: ["half"] },
  "a zero-dollar invoice without it": { status: "paid", paidCents: 0, couponIds: [] },
  "a void invoice": { status: "void", paidCents: 0, couponIds: ["half"] },
  "a full-price payment": { status: "paid", paidCents: 7999, couponIds: [] },
  "a discounted payment": { status: "paid", paidCents: 4000, couponIds: ["half"], uses: true },
  "a discounted invoice paid later": { status: "paid", paidCents: 4000, couponIds: ["half"], uses: true, openFirst: true },
};
const SETTLE = {
  "made its plan": (db, card, generation) => db.query("select public.finish_plan_start($1, $2, 'started', $3, now(), false) done", [card, generation, "sub_" + card + generation]),
  "was refused": (db, card, generation, claim) => db.query("select public.refuse_plan_start($1, $2, $3, true) done", [card, generation, claim]),
  "was ended by the team": (db, card, generation) => db.query("select public.team_end_plan_start($1, $2, gen_random_uuid()) done", [card, generation]),
};

async function everyOrder(db, app) {
  const wrong = [], quiet = console.error;
  let count = 0;
  console.error = () => {};
  try {
    for (const kind of STARTS) for (const [paper, invoice] of Object.entries(INVOICES)) for (const [end, settle] of Object.entries(SETTLE)) for (const removed of [false, true]) {
      for (const order of ["invoice, start", "start, invoice", ...(invoice.openFirst ? ["open invoice, start, invoice"] : [])]) {
        count++;
        const name = `${kind}, ${paper}, the start ${end}${removed ? ", no sibling had a part and the child is deleted" : ""}, order: ${order}`;
        const stripe = fakeStripe(app.Stripe), data = supabase(db), rows = app.supabaseCardRows(data), services = referralServices(app, data, stripe);
        const n = kind === "sibling" ? 1 : 0, generation = kind === "restart" ? 2 : 1, f = await newFamily(db, n + 3), card = f.cards[n], key = randomUUID(), claim = randomUUID();
        await agree(db, f);
        const press = (child) => app.startPlan(stripe.client, { cardSetup: f.cards[child], customer: "cus_" + f.cards[child], price: 79.99, deliveryConfirmed: true, purpose: "initial" }, new Date(), rows, app.referralStarts(services));
        if (kind !== "first child") {
          assert.equal((await press(0)).ok, true, "the earlier start");
          if (kind === "restart") stripe.plans[0].status = "canceled";
        }
        await refer(db, f);
        await (kind === "restart" ? claimRestart(db, f, card, key, claim, generation) : claimStart(db, card, key, claim));
        const { reservation } = await command(db, { action: "start", parent: f.parent, child: f.children[n], children: removed ? [f.children[n]] : [f.children[n], f.children[n + 1]], customer: "cus_" + card, key, cents: 7999, coupon: "half", product: "unica_math" });
        assert.ok(reservation, name);
        assert.equal((await db.query("select public.send_plan_start($1, $2, $3) sent", [card, generation, claim])).rows[0].sent, true);
        await db.query("update plan_starts set started_at = started_at - interval '25 hours' where start_key = $1", [key]);
        const listed = services.provider.invoices, single = services.provider.invoice, look = services.provider.look, paidAt = Date.now() + 60_000;
        const receipt = async (status) => {
          const paper = { id: "in_" + key, customer: "cus_" + card, subscription: "sub_" + card + generation, startKey: key, cents: 7999, paidAt, actualPayment: invoice.paidCents > 0, modeMatches: true, program: true, monthly: true, renewal: false, risk: "clear", otherDiscount: false,
            status: status ?? invoice.status, paidCents: status ? 0 : invoice.paidCents, couponIds: invoice.couponIds };
          services.provider.invoices = async (customer) => [...await listed(customer), ...(customer === paper.customer ? [paper] : [])];
          services.provider.invoice = async (id) => id === paper.id ? paper : single(id);
          services.provider.look = async (id) => id === paper.id ? paper : look(id);
          await app.recordReferralInvoice(paper, services);
        };
        for (const step of order.split(", ")) {
          if (step === "start") assert.equal((await settle(db, card, generation, claim)).rows[0].done, true, name);
          else await receipt(step === "open invoice" ? "open" : null);
        }
        await receipt();
        await receipt();
        if (removed) await db.query("delete from children where id = $1", [f.children[n]]);
        const { rows: [left] } = await db.query(`select r.started_at is not null taken, o.state, (select count(*)::int from referral_entitlements e where e.reward_id = r.id and e.used_at is not null) used
          from referral_rewards r join referral_accounts a on a.id = r.account_id left join referral_operations o on o.start_key = $2 where a.parent_id = $1`, [f.parent, key]);
        const want = invoice.uses ? { taken: true, state: "used", used: 1 } : { taken: false, state: "absent", used: 0 };
        if (JSON.stringify(left) !== JSON.stringify(want)) wrong.push(`${name}: ${JSON.stringify(left)}`);
        const later = [];
        for (const child of [n + 1, n + 2]) {
          const answer = await press(child).catch((e) => ({ ok: false, error: e.message }));
          later.push(answer.ok ? stripe.plans.at(-1).coupon ?? "none" : answer.error);
        }
        if (later.join(", ") !== (invoice.uses && removed ? "none, none" : "half, none")) wrong.push(`${name}: the next children pay with ${later.join(", ")}`);
        await db.query("delete from parents");
      }
    }
  } finally {
    console.error = quiet;
  }
  if (process.env.MATRIX) console.log(`referral orders: ${count} cases, ${wrong.length} wrong`);
  assert.deepEqual(wrong, []);
}

async function usedAfterSiblingTookIt(db) {
  for (const again of ["no", "after the sibling", "with the same part"]) {
    const all = await newFamily(db, 3), f = { parent: all.parent, children: all.children.slice(1), cards: all.cards.slice(1) }, keys = [randomUUID(), randomUUID(), randomUUID()], claims = keys.map(() => randomUUID());
    await agree(db, all);
    await claimStart(db, all.cards[0], randomUUID(), randomUUID());
    await db.query("select public.finish_plan_start($1, 1, 'started', $2, now(), false)", [all.cards[0], "sub_0"]);
    await refer(db, all);
    const start = async (attempt, child, generation) => {
      await claimStart(db, f.cards[child], keys[attempt], claims[attempt], generation);
      return (await command(db, { action: "start", parent: f.parent, child: f.children[child], children: f.children, customer: "cus_" + f.cards[child], key: keys[attempt], cents: 7999, coupon: "half", product: "unica_math" })).reservation;
    };
    const samePart = again === "with the same part";
    assert.ok(await start(0, 0, 1));
    if (samePart) assert.ok(await start(1, 1, 1), "the sibling holds its own part");
    await db.query("select public.refuse_plan_start($1, 1, $2, true)", [f.cards[0], claims[0]]);
    if (!samePart) assert.ok(await start(1, 1, 1), "the sibling takes the returned reward");
    await db.query("select public.finish_plan_start($1, 1, 'started', $2, now(), false)", [f.cards[1], "sub_1"]);
    if (again !== "no") assert.ok(await start(2, 0, 2), "the child holds its part again");
    const late = { parent: f.parent, child: f.children[0], customer: "cus_" + f.cards[0], invoice: "in_" + keys[0] };
    for (let n = 0; n < 2; n++) {
      await command(db, { ...late, action: "start_result", key: keys[0], result: "applied" });
      await command(db, { ...late, action: "finish", coupon: "half", result: "used" });
    }
    const { rows } = await db.query("select e.child_id child, e.used_at is not null used from referral_entitlements e where e.child_id = any($1)", [f.children]);
    assert.deepEqual(Object.fromEntries(rows.map((x) => [f.children.indexOf(x.child), x.used])), { 0: true, 1: false }, "the late payment uses this child's part and leaves the sibling's");
    const { rows: held } = await db.query("select start_key, state from referral_operations where parent_id = $1", [f.parent]);
    assert.deepEqual(Object.fromEntries(held.map((x) => [keys.indexOf(x.start_key), x.state])), { 0: samePart ? "absent" : "used", 1: "reserved", ...(again !== "no" && { 2: "reserved" }) }, again);
  }
  await db.query("delete from parents");
}

async function pressStart(db, app, { stripe, rows, services, f, child, purpose }) {
  const { rows: [next] } = await db.query("select coalesce(max(generation) filter (where state = 'open'), max(generation) + 1, 1) generation from plan_starts where card_setup_id = $1", [f.cards[child]]);
  const { rows: [seen] } = await db.query("select public.preview_plan_restart($1, $2, $3, $4) id", [f.parent, f.cards[child], next.generation, app.MAYA_NOTICE_VERSION]);
  if (purpose === "restart") await db.query("select public.press_plan_restart($1, $2, clock_timestamp())", [f.parent, seen.id]);
  return app.startPlan(stripe.client, { cardSetup: f.cards[child], customer: "cus_" + f.cards[child], price: 79.99, deliveryConfirmed: true, purpose, ...(purpose === "restart" && { preview: seen.id }) }, new Date(), rows, app.referralStarts(services));
}

async function undecidedWhenReserved(db) {
  const f = await newFamily(db, 3), friend = await newFamily(db), keys = f.cards.map(() => randomUUID());
  await agree(db, f);
  const claim = (n) => claimStart(db, f.cards[n], keys[n], randomUUID());
  const reserve = async (n) => (await db.query("select public.referral_command($1) reply", [JSON.stringify({ action: "start", parent: f.parent, child: f.children[n], customer: "cus_" + f.cards[n], key: keys[n], cents: 7999, coupon: "half", product: "unica_math" })])).rows[0].reply;
  await claim(0);
  await db.query("select public.finish_plan_start($1, 1, 'started', 'sub_0', now(), false)", [f.cards[0]]);
  await refer(db, f);
  await claim(1);
  assert.equal((await reserve(1)).reservation.state, "reserved");
  await command(db, { action: "overview", parent: friend.parent });
  await db.query("insert into referral_rewards(account_id, source_id, kind) select a.id, b.id, 'earned' from referral_accounts a, referral_accounts b where a.parent_id = $1 and b.parent_id = $2", [f.parent, friend.parent]);
  await claim(2);
  await db.query("update referral_rewards set risk = 'hold' where kind = 'earned'");
  assert.deepEqual(await reserve(2), { ok: false, error: "unavailable" }, "the free reward went away between the two steps");
  assert.equal((await db.query("select from referral_start_choices where start_key = $1", [keys[2]])).rowCount, 0, "no full price is fixed");
  await db.query("update referral_rewards set risk = 'clear' where kind = 'earned'");
  assert.equal((await reserve(2)).reservation.state, "reserved");
  await db.query("delete from parents");
}

async function correctionCounts(db) {
  const f = await newFamily(db, 2), other = await newFamily(db), key = randomUUID(), holder = randomUUID(), actor = randomUUID();
  await db.query("insert into auth.users(id) values ($1)", [actor]);
  await db.query("insert into admin_users values ($1, 'team@example.invalid', 'Team')", [actor]);
  await refer(db, f);
  const { overview } = await command(db, { action: "overview", parent: other.parent });
  const unused = async () => (await command(db, { action: "preview", parent: f.parent, actor, code: overview.code, reason: "Synthetic" })).preview.unused;
  await agree(db, f);
  await claimStart(db, f.cards[0], key, holder);
  await command(db, { action: "start", parent: f.parent, child: f.children[0], children: f.children, customer: "cus_" + f.cards[0], key, cents: 7999, coupon: "half", product: "unica_math" });
  assert.equal(await unused(), 2, "an open start holds a part for each child");
  await db.query("select public.refuse_plan_start($1, 1, $2)", [f.cards[0], holder]);
  assert.equal(await unused(), 0, "a declined start holds no part");
  await command(db, { action: "reserve", parent: f.parent, child: f.children[1], children: f.children, customer: "cus_" + f.cards[1], invoice: "in_correction", paid: true, cents: 7999, coupon: "half", product: "unica_math" });
  assert.equal(await unused(), 2, "the parts of the declined start are not counted again");
  await db.query("delete from parents");
}

const HELD = {
  "settled, its invoice not read yet": {},
  "settled, its invoice not read yet, and its child deleted": { removed: true },
  "still open after a lost write, its invoice not read yet": { lose: true },
  "still open after a lost write, its invoice read": { lose: true, read: true },
};

async function siblingWaits(db, app) {
  const wrong = [], quiet = console.error;
  let count = 0;
  const family = async (kind = "sibling") => {
    const stripe = fakeStripe(app.Stripe), data = supabase(db), rows = app.supabaseCardRows(data), services = referralServices(app, data, stripe), n = kind === "sibling" ? 1 : 0;
    const f = await newFamily(db, n + 3), asked = { count: 0, fails: 0 }, read = services.provider.invoices;
    services.provider.invoices = async (customer) => { asked.count++; if (asked.fails-- > 0) throw new Error("Synthetic Stripe outage"); return read(customer); };
    await agree(db, f, app.MAYA_NOTICE_VERSION);
    const press = (child, purpose = "initial") => pressStart(db, app, { stripe, rows, services, f, child, purpose }).catch((e) => ({ ok: false, error: e.message }));
    if (kind !== "first child") {
      assert.equal((await press(0)).ok, true, "the earlier start");
      if (kind === "restart") stripe.plans[0].status = "canceled";
    }
    await refer(db, f);
    return {
      ...f, n, stripe, services, data, asked, press,
      first: () => press(n, kind === "restart" ? "restart" : "initial"),
      invoices: async () => { for (const card of f.cards) for (const invoice of await services.provider.invoices("cus_" + card)) await app.recordReferralInvoice(invoice, services); },
      pays: (child) => { const plan = stripe.plans.findLast((p) => p.customer === "cus_" + f.cards[child]); return plan ? plan.trial_end ? "free days" : plan.coupon ?? "full price" : "no plan"; },
      saved: async (child) => (await db.query("select count(*)::int n from plan_starts where card_setup_id = $1", [f.cards[child]])).rows[0].n,
      pass: (seconds) => db.query("update plan_starts set started_at = started_at - make_interval(secs => $2), claimed_at = claimed_at - make_interval(secs => $2) where parent_id = $1 and state = 'open'", [f.parent, seconds]),
    };
  };
  const refused = async (f, child, answer) => {
    if (answer.ok) return `a start is sent at ${f.pays(child)} while the reward is undecided`;
    if (answer.error !== "unavailable") return `the refused press answers ${answer.error}`;
    if (await f.saved(child) || f.pays(child) !== "no plan") return "the refused press left something behind";
  };
  const story = async (name, run) => {
    count++;
    const problem = await run().catch((e) => e.message.split("\n")[0]);
    if (problem) wrong.push(`${name}: ${problem}`);
    await db.query("rollback");
    await db.query("delete from parents");
  };
  console.error = () => {};
  try {
    for (const kind of STARTS) for (const credit of [true, false]) for (const [state, held] of Object.entries(HELD)) {
      await story(`${kind}, paid ${credit ? "with credit" : "by card"}, ${state}`, async () => {
        const f = await family(kind), next = f.n + 1, want = credit ? "half" : "full price";
        f.stripe.credit = credit;
        if (held.lose) f.data.fail("finish_plan_start", 9);
        if (!(await f.first()).ok) return "the first start failed";
        f.data.fail("finish_plan_start", 0);
        f.stripe.credit = false;
        if (held.read) await f.invoices();
        if (held.removed) await db.query("delete from children where id = $1", [f.children[f.n]]);
        let answer = await f.press(next);
        if (held.lose && kind === "first child") {
          if (answer.error !== "unconfirmed" || await f.saved(next)) return `the family's first start is open and the sibling answers ${answer.error ?? "ok"}`;
          await f.pass(61);
          await f.first();
          answer = await f.press(next);
        }
        if (!answer.ok) return `the sibling's start answers ${answer.error}`;
        if (f.pays(next) !== want) return `the sibling pays ${f.pays(next)}`;
        await f.invoices();
        if (await f.press(f.n + 2).then((a) => a.error)) return "the next sibling is refused";
        if (f.pays(f.n + 2) !== "full price") return `the next sibling pays ${f.pays(f.n + 2)}`;
      });
    }
    for (const end of ["declines the card", "answers, paid with credit", "answers, paid by card"]) await story(`a start is held at Stripe, a sibling starts, then Stripe ${end}`, async () => {
      const f = await family();
      let answer;
      f.stripe.next = new Promise((resolve) => { answer = resolve; });
      f.stripe.credit = end.endsWith("credit");
      const first = f.first();
      while (f.stripe.sent.length < 2) await delay(5);
      const problem = await refused(f, 2, await f.press(2));
      answer(end.startsWith("answers") ? null : end);
      await first;
      f.stripe.credit = false;
      if (problem) return problem;
      if (!(await f.press(2)).ok) return "the sibling is refused after Stripe answered";
      if (f.pays(2) !== (end.endsWith("card") && end.startsWith("answers") ? "full price" : "half")) return `the sibling pays ${f.pays(2)}`;
    });
    await story("the sibling's first request is lost, and the earlier invoice arrives before its retry", async () => {
      const f = await family();
      f.stripe.credit = true;
      await f.first();
      f.stripe.credit = false;
      f.stripe.next = "never arrives";
      await f.press(2);
      await f.invoices();
      await f.pass(70);
      if (!(await f.press(2)).ok) return "the retry is refused";
      if (f.pays(2) !== "half") return `the retry pays ${f.pays(2)}`;
    });
    for (const later of [0, 1, 5, 20]) await story(`two siblings start at the same moment, ${later} ms apart`, async () => {
      const f = await family();
      f.stripe.credit = true;
      const answers = await Promise.all([f.press(1), delay(later).then(() => f.press(2))]);
      for (const [i, answer] of answers.entries()) {
        const problem = answer.ok ? f.pays(i + 1) === "half" ? null : `one pays ${f.pays(i + 1)}` : await refused(f, i + 1, answer);
        if (problem) return problem;
      }
      if (!answers.some((x) => x.ok)) return "both are refused";
    });
    await story("Stripe cannot be read, then it can", async () => {
      const f = await family();
      f.stripe.credit = true;
      await f.first();
      f.stripe.credit = false;
      f.asked.fails = 1;
      const problem = await refused(f, 2, await f.press(2));
      if (problem) return problem;
      if (!(await f.press(2)).ok || f.pays(2) !== "half") return `the next press pays ${f.pays(2)}`;
    });
    const quick = {
      "the payment is already on record": [async (f) => { await f.first(); await f.invoices(); }, "full price"],
      "one child used its part while another child's part is undecided": [async (f) => {
        await f.first();
        await f.invoices();
        f.stripe.plans[0].status = "canceled";
        assert.equal((await f.press(0, "restart")).ok, true);
        assert.equal(f.pays(0), "half");
      }, "full price"],
      "the sibling has free days of its own": [async (f) => { await f.first(); await db.query("select public.keep_checkout_free_month($1, $2, 'cs_own', '2026-11-01T00:00:00Z')", [f.parent, f.children[2]]); }, "free days"],
      "another reward waits for the family": [async (f) => {
        await f.first();
        const friend = await newFamily(db);
        await command(db, { action: "overview", parent: friend.parent });
        await db.query("insert into referral_rewards(account_id, source_id, kind) select a.id, b.id, 'earned' from referral_accounts a, referral_accounts b where a.parent_id = $1 and b.parent_id = $2", [f.parent, friend.parent]);
      }, "half"],
      "the discount is on another child's renewal": [async (f) => { await command(db, { action: "reserve", parent: f.parent, child: f.children[0], customer: "cus_" + f.cards[0], invoice: "in_renewal", paid: true, cents: 7999, coupon: "half", product: "unica_math" }); }, "full price"],
    };
    for (const [name, [before, want]] of Object.entries(quick)) await story(`${name}, so the sibling starts at once`, async () => {
      const f = await family();
      await before(f);
      f.asked.count = 0;
      const answer = await f.press(2);
      if (!answer.ok) return `the sibling's start answers ${answer.error}`;
      if (f.pays(2) !== want) return `the sibling has ${f.pays(2)}`;
      if (f.asked.count) return `Stripe was asked ${f.asked.count} times`;
    });
  } finally {
    console.error = quiet;
  }
  if (process.env.MATRIX) console.log(`siblings while a reward is undecided: ${count} cases, ${wrong.length} wrong`);
  assert.deepEqual(wrong, []);
}

const PAYMENTS = ["renewal", "first restart", "second restart"];
const READ_FIRST = ["a sibling starts", "recovery runs", "the webhook of the refund arrives", "Stripe cannot be read, then a sibling starts"];

async function tiedPayments(db, app) {
  const letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", random = (n) => Math.floor(Math.random() * n), wrong = [], cases = 120;
  let otherwise = 0;
  for (let n = 0; n < cases; n++) {
    const f = await newFamily(db, 3), store = app.referralStore(supabase(db)), start = "in_1" + letters[random(62)], ids = Array.from({ length: 2 + random(2) }, () => start + Array.from({ length: 6 }, () => letters[random(62)]).join(""));
    await refer(db, f);
    const refunded = ids[random(ids.length)], paidAt = Math.floor(Date.now() / 1000) * 1000 + 60_000;
    const invoices = ids.map((id, i) => ({ id, customer: "cus_" + f.cards[i], subscription: "sub_" + id, status: "paid", cents: 7999, paidCents: 7999, paidAt, actualPayment: true, modeMatches: true, program: true, monthly: true, renewal: true, risk: id === refunded ? "revoke" : "clear", couponIds: [], otherDiscount: false }));
    const { rows: [{ first }] } = await db.query("select min(id) first from unnest($1::text[]) id", [ids]), want = first === refunded ? "revoke" : "clear", seen = new Set();
    if (ids.toSorted()[0] !== first) otherwise++;
    const services = { store: { ...store, command: async (c) => {
      const reply = await store.command(c);
      for (const { risk } of (await db.query("select r.risk from referral_rewards r join referral_accounts a on a.id = r.source_id where a.parent_id = $1 and r.kind = 'earned'", [f.parent])).rows) seen.add(risk);
      return reply;
    } }, provider: { invoices: async (customer) => invoices.filter((i) => i.customer === customer), invoice: async (id) => invoices.find((i) => i.id === id), look: async (id) => invoices.find((i) => i.id === id) ?? null } };
    for (const id of ids) await app.reconcileReferralInvoice(id, services);
    const { rows: [{ first_invoice }] } = await db.query("select first_invoice from referral_accounts where parent_id = $1", [f.parent]);
    if (first_invoice !== first || [...seen].join() !== want) wrong.push(`${ids.join(", ")}: ${first} comes first, ${refunded} is refunded, the database chose ${first_invoice} and the earned reward was ${[...seen].join(", then ")}`);
    await db.query("delete from parents");
  }
  if (process.env.MATRIX) console.log(`payments in the same second: ${cases} cases, ${otherwise} where the database and JavaScript order them differently, ${wrong.length} wrong`);
  assert(otherwise > 0, "no case had an order of its own in the database");
  assert.deepEqual(wrong, []);
}

async function recordedPayments(db, app) {
  const f = await newFamily(db, 2), store = app.referralStore(supabase(db)), left = { out: false }, paidAt = Date.now() + 60_000;
  await refer(db, f);
  const invoices = ["in_early", "in_late"].map((id, i) => ({ id, customer: "cus_" + f.cards[i], subscription: "sub_" + id, status: "paid", cents: 7999, paidCents: 7999, paidAt: paidAt + i * 1000, actualPayment: true, modeMatches: true, program: true, monthly: true, renewal: true, risk: "clear", couponIds: [], otherDiscount: false }));
  const services = { store, provider: { invoices: async (customer) => invoices.filter((i) => i.customer === customer && !(left.out && i.id === "in_early")), invoice: async (id) => invoices.find((i) => i.id === id), look: async (id) => invoices.find((i) => i.id === id) ?? null, coupon: async () => ({ id: "half", product: "unica_math" }) } };
  const risks = async () => (await db.query("select r.kind || ' ' || r.risk risk from referral_rewards r join referral_accounts a on a.id = r.source_id where a.parent_id = $1 order by 1", [f.parent])).rows.map((r) => r.risk).join(", ");
  await app.reconcileReferralInvoice("in_early", services);
  invoices[1].risk = "revoke";
  left.out = true;
  await assert.rejects(app.reconcileReferralInvoice("in_late", services), /history incomplete/, "a payment on record is missing from Stripe's list");
  assert.equal(await risks(), "earned clear, incoming clear");
  left.out = false;
  const { reservation } = await command(db, { action: "reserve", parent: f.parent, child: f.children[1], customer: "cus_" + f.cards[1], invoice: "in_deleted_draft", paid: true, cents: 7999, coupon: "half", product: "unica_math" });
  await command(db, { action: "risk", parent: f.parent, invoice: "in_deleted_draft", risk: "clear", readOrder: 1 });
  await command(db, { action: "finish", operation: reservation.id, result: "absent" });
  await app.reconcileReferralInvoice("in_late", services);
  assert.equal(await risks(), "earned clear, incoming clear", "a deleted draft that an earlier version put on record does not stop the family");
  await db.query("delete from parents");

  for (const result of ["applied", "used"]) {
    const f = await newFamily(db, 2);
    await refer(db, f);
    const discounted = { ...invoices[0], id: "in_discounted", customer: "cus_" + f.cards[0], paidCents: 4000, couponIds: ["half"], risk: "clear" }, refunded = { ...invoices[1], customer: "cus_" + f.cards[1], risk: "revoke" };
    const { reservation } = await command(db, { action: "reserve", parent: f.parent, child: f.children[0], customer: discounted.customer, invoice: discounted.id, paid: true, cents: 7999, coupon: "half", product: "unica_math" });
    await command(db, { action: "finish", operation: reservation.id, result });
    const papers = [refunded], services = { store, provider: { invoices: async (customer) => papers.filter((i) => i.customer === customer), invoice: async (id) => papers.find((i) => i.id === id), look: async (id) => papers.find((i) => i.id === id) ?? null, coupon: async () => ({ id: "half", product: "unica_math" }) } };
    const now = async () => (await db.query("select r.kind || ' ' || r.risk || ' ' || o.state state from referral_rewards r join referral_accounts a on a.id = r.source_id join referral_operations o on o.parent_id = a.parent_id where a.parent_id = $1 order by 1", [f.parent])).rows.map((r) => r.state).join(", ");
    await assert.rejects(app.reconcileReferralInvoice(refunded.id, services), /history incomplete/, `the invoice of a discount that is ${result} is missing from Stripe's list`);
    assert.equal(await now(), `incoming clear ${result}`);
    papers.push(discounted);
    await app.reconcileReferralInvoice(refunded.id, services);
    assert.equal(await now(), "earned clear used, incoming clear used");
    await db.query("delete from parents");
  }
}

async function earliestPaymentDecides(db, app) {
  const wrong = [], quiet = console.error, orders = PAYMENTS.flatMap((a) => PAYMENTS.filter((b) => b !== a).map((b) => [a, b, PAYMENTS.find((c) => c !== a && c !== b)]));
  let count = 0;
  const story = async (order, refunded, known, first) => {
    const stripe = fakeStripe(app.Stripe), data = supabase(db), rows = app.supabaseCardRows(data), services = referralServices(app, data, stripe), read = services.provider.invoices;
    let outage = false;
    services.provider.invoices = async (customer) => { if (outage) throw new Error("Synthetic Stripe outage"); return read(customer); };
    const f = await newFamily(db, 4), friend = await newFamily(db, 1);
    await agree(db, f, app.MAYA_NOTICE_VERSION);
    await agree(db, friend, app.MAYA_NOTICE_VERSION);
    const press = (family, child, purpose) => pressStart(db, app, { stripe, rows, services, f: family, child, purpose }).catch((e) => ({ ok: false, error: e.message }));
    const pays = (family, child) => stripe.plans.findLast((p) => p.customer === "cus_" + family.cards[child])?.coupon ?? "full price";
    for (const child of [0, 1, 2]) {
      assert.equal((await press(f, child, "initial")).ok, true);
      if (child) Object.assign(stripe.plans.at(-1), { status: "canceled", metadata: {} });
    }
    stripe.plans[0].renewal = true;
    await refer(db, f, friend);
    for (const child of [1, 2]) assert.equal((await press(f, child, "restart")).ok && pays(f, child), "half");
    const paid = Object.fromEntries(PAYMENTS.map((name, n) => [name, stripe.plans[n ? n + 2 : 0]])), now = Math.floor(Date.now() / 1000) * 1000 + 60_000;
    for (const [n, name] of order.entries()) Object.assign(paid[name], { paidAt: now + n * 120_000, risk: name === refunded ? "revoke" : "clear" });
    if (known) for (const name of PAYMENTS.slice(1)) await db.query("update referral_operations set invoice = $2 where start_key = $1", [paid[name].metadata.start_key, "in_" + paid[name].id]);
    const risks = async () => (await db.query("select r.kind, r.risk from referral_rewards r join referral_accounts a on a.id = r.source_id where a.parent_id = $1 order by r.kind", [f.parent])).rows.map((r) => `${r.kind} ${r.risk}`).join(", ");
    if (first.startsWith("Stripe cannot be read")) {
      outage = true;
      const answer = await press(f, 3, "initial");
      outage = false;
      const { rows: [{ n }] } = await db.query("select count(*)::int n from plan_starts where card_setup_id = $1", [f.cards[3]]);
      if (answer.error !== "unavailable" || n || pays(f, 3) !== "full price" || stripe.plans.some((p) => p.customer === "cus_" + f.cards[3])) return `the sibling's start answers ${answer.error ?? "ok"} and leaves ${n} starts`;
      if (await risks() !== "incoming clear") return `an unreadable history leaves ${await risks()}`;
    }
    if (first === "recovery runs") await app.recoverReferrals(services, () => true);
    else if (first.startsWith("the webhook")) await app.reconcileReferralInvoice("in_" + paid[refunded ?? order[0]].id, services);
    else if (!(await press(f, 3, "initial")).ok) return "the sibling's start is refused";
    const risk = refunded === order[0] ? "revoke" : "clear", want = `earned ${risk}, incoming ${risk}`;
    if (await risks() !== want) return `at first the family has ${await risks()}`;
    for (const name of PAYMENTS.toReversed()) await app.reconcileReferralInvoice("in_" + paid[name].id, services);
    await app.recoverReferrals(services, () => true);
    if (await risks() !== want) return `at the end the family has ${await risks()}`;
    if (!(await press(friend, 0, "initial")).ok) return "the referring family's start is refused";
    if (pays(friend, 0) !== (risk === "clear" ? "half" : "full price")) return `the referring family pays ${pays(friend, 0)}`;
  };
  console.error = () => {};
  try {
    for (const order of orders) for (const refunded of [null, ...PAYMENTS]) for (const known of [false, true]) for (const first of READ_FIRST) {
      count++;
      const problem = await story(order, refunded, known, first).catch((e) => e.message.split("\n")[0]);
      if (problem) wrong.push(`${order.join(", then ")}, ${refunded ? `the ${refunded} is refunded` : "no refund"}, the invoices are ${known ? "known" : "not known"}, ${first}: ${problem}`);
      await db.query("rollback");
      await db.query("delete from parents");
    }
  } finally {
    console.error = quiet;
  }
  if (process.env.MATRIX) console.log(`the earliest payment decides: ${count} cases, ${wrong.length} wrong`);
  assert.deepEqual(wrong, []);
}

async function closeTogether(db, peer) {
  const wrong = [], CLOSE = {
    refused: (on, card, claim) => on.query("select public.refuse_plan_start($1, 1, $2, true) closed", [card, claim]),
    "ended by the team": (on, card) => on.query("select public.team_end_plan_start($1, 1, gen_random_uuid()) closed", [card]),
  };
  for (const together of [false, true]) for (const first of Object.keys(CLOSE)) for (const second of Object.keys(CLOSE)) {
    const f = await newFamily(db, 3), [eldest, ...cards] = f.cards, children = f.children.slice(1), claims = cards.map(() => randomUUID()), keys = cards.map(() => randomUUID());
    await agree(db, f);
    await claimStart(db, eldest, randomUUID(), randomUUID());
    await db.query("select public.finish_plan_start($1, 1, 'started', $2, now(), false)", [eldest, "sub_" + eldest]);
    await refer(db, f);
    for (const [n, card] of cards.entries()) await claimStart(db, card, keys[n], claims[n]);
    for (const [n, card] of cards.entries()) {
      const { reservation } = await command(db, { action: "start", parent: f.parent, child: children[n], children, customer: "cus_" + card, key: keys[n], cents: 5999, coupon: "half", product: "unica_math" });
      assert.ok(reservation, "each start holds its part of the same reward");
    }
    await db.query("update plan_starts set started_at = started_at - interval '25 hours' where parent_id = $1 and state = 'open'", [f.parent]);
    await db.query("begin");
    assert.equal((await CLOSE[first](db, cards[0], claims[0])).rows[0].closed, true);
    if (!together) await db.query("commit");
    let done = false;
    const other = CLOSE[second](peer, cards[1], claims[1]).finally(() => { done = true; });
    if (together) {
      for (const end = Date.now() + 3000; !done && Date.now() < end; await delay(5)) {
        if ((await db.query("select cardinality(pg_blocking_pids($1)) > 0 blocked", [peer.processID])).rows[0].blocked) break;
      }
      await db.query("commit");
    }
    assert.equal((await other).rows[0].closed, true);
    const { rows } = await db.query("select r.started_at is null waits from referral_rewards r join referral_accounts a on a.id = r.account_id where a.parent_id = $1", [f.parent]);
    if (JSON.stringify(rows) !== JSON.stringify([{ waits: true }])) wrong.push(`${first}, then ${second}, ${together ? "together" : "one after the other"}: ${JSON.stringify(rows)}`);
  }
  await db.query("delete from parents");
  assert.deepEqual(wrong, [], "the reward goes back to the family");
}

async function promisedAgain(db, app, stripe) {
  const quiet = console.error, wrong = [];
  console.error = () => {};
  try {
    for (const first of ["never arrives", "answer is lost"]) for (const promised of ["before the first request", "after it"]) for (const hours of [1, 10, 22]) for (const reads of [false, true]) {
      const f = await newFamily(db, 2), rows = app.supabaseCardRows(supabase(db)), customer = "cus_" + f.cards[1], name = `${first}, promised ${promised}, ${hours} hours later${reads ? ", with the terms the page shows" : ""}`;
      const press = (n, expect) => app.startPlan(stripe.client, { cardSetup: f.cards[n], customer: "cus_" + f.cards[n], price: 79.99, deliveryConfirmed: true, purpose: "initial", ...(expect && { expect }) }, new Date(), rows);
      const promise = () => db.query("select public.keep_checkout_free_month($1, $2, $3, '2026-11-01T00:00:00Z')", [f.parent, f.children[1], "cs_" + f.cards[1]]);
      const made = () => stripe.plans.filter((p) => p.customer === customer);
      const free = (plan) => plan.trial_end && plan.trial_end - Date.now() / 1000 > 720 * HOUR - 60;
      await agree(db, f, app.MAYA_NOTICE_VERSION);
      assert.equal((await press(0)).ok, true);
      if (promised === "before the first request") await promise();
      stripe.next = first;
      assert.equal((await press(1)).error, "unconfirmed");
      if (promised === "after it") await promise();
      await db.query("update plan_starts set started_at = started_at - make_interval(hours => $2), claimed_at = claimed_at - make_interval(hours => $2), trial_end = trial_end - make_interval(hours => $2) where card_setup_id = $1 and state = 'open'", [f.cards[1], hours]);
      const terms = reads ? { monthlyCents: 5999, free: true } : undefined, asked = stripe.sent.length;
      const again = await press(1, terms);
      if (first === "answer is lost") {
        if (!again.ok || made().length !== 1 || stripe.sent.length !== asked) wrong.push(`${name}: the plan Stripe made is not settled, ${again.error}`);
        continue;
      }
      if (made().length) { wrong.push(`${name}: the retry sent ${made()[0].trial_end ? "a shorter free month" : "a charge at once"}`); continue; }
      if (again.error !== "offer_changed") wrong.push(`${name}: the retry answers ${again.error}`);
      const next = await press(1, terms);
      if (!next.ok || made().length !== 1 || !free(made()[0])) wrong.push(`${name}: the next press answers ${next.error ?? "ok"} with ${made()[0]?.trial_end ?? "no"} trial`);
    }
  } finally {
    console.error = quiet;
  }
  await db.query("delete from parents");
  assert.deepEqual(wrong, []);
}

async function lateReservation(db) {
  const f = await newFamily(db);
  await refer(db, f);
  const key = randomUUID(), claim = randomUUID();
  await agree(db, f);
  await claimStart(db, f.cards[0], key, claim);
  await db.query("select public.refuse_plan_start($1, 1, $2)", [f.cards[0], claim]);
  await assert.rejects(command(db, { action: "start", parent: f.parent, child: f.children[0], customer: "cus_" + f.cards[0], key, cents: 7999, coupon: "half", product: "unica_math" }), /plan_start_not_open/);
  assert.equal(await deletable(db, f), "ready");
}
