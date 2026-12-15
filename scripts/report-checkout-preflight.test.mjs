import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { preflightConfig, preflightReportCheckout } from "./report-checkout-preflight.mjs";

const uuid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const A = "acct_Fixture";
const CARD = { id: uuid(1), parent_id: uuid(2), child_id: uuid(3), stripe_customer_id: "cus_Fixture", card_saved_at: "2026-12-01T00:00:00Z" };
const V1 = {
  source: "report", ref: CARD.id, parent_id: CARD.parent_id, child_id: CARD.child_id,
  assessment_id: uuid(4), report_id: uuid(5),
};
const V2 = { source: "report", ref: CARD.id, parent_id: CARD.parent_id, child_id: CARD.child_id, v2_attempt_id: uuid(6) };
const UPDATE = { source: "card_update", ref: CARD.id, parent_id: CARD.parent_id, child_id: CARD.child_id };
const session = (metadata = V1, fields = {}) => ({
  id: "cs_live_Fixture", status: "complete", mode: "setup", customer: CARD.stripe_customer_id,
  livemode: true, client_reference_id: CARD.id, metadata, ...fields,
});

const config = {
  SUPABASE_URL: "https://cdjobwsyzndtltzfpyqa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_fixture",
  STRIPE_SECRET_KEY: "rk_live_fixture",
  EXPECTED_STRIPE_ACCOUNT_ID: A,
};

function fixture({
  rows = [CARD], totals = [rows.length, rows.length], pageLimit = 100, pages, finalRows = rows,
  customers = [session()], open = [], account = A, customer = {}, failHistory = false,
} = {}) {
  let countReads = 0;
  let rowReads = 0;
  let scans = 0;
  const db = createClient("https://fixture.invalid", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, request) => {
      const url = new URL(input);
      assert.equal(url.pathname, "/rest/v1/card_setups");
      assert.equal(url.searchParams.get("or"), "(card_saved_at.not.is.null,stripe_customer_id.not.is.null)");
      if (request.method === "HEAD") {
        countReads++;
        assert.equal(new Headers(request.headers).get("prefer"), "count=exact");
        const total = totals[countReads - 1];
        return new Response(null, { headers: total === undefined ? {} : { "Content-Range": `*/${total}` } });
      }
      assert.equal(request.method, "GET");
      assert.equal(url.searchParams.get("order"), "id.asc");
      assert.equal(url.searchParams.get("limit"), "100");
      const cursor = url.searchParams.get("id")?.slice(3) ?? "";
      const listed = scans === 0 ? rows : finalRows;
      const data = pages?.[rowReads++] ?? listed.filter(({ id }) => id > cursor).slice(0, pageLimit);
      return Response.json(data);
    } },
  });
  const stripe = {
    accounts: { retrieve: async (...args) => {
      assert.equal(args.length, 0);
      return { object: "account", id: account };
    } },
    customers: { retrieve: async (id) => ({ id, livemode: true, metadata: {}, ...customer }) },
    checkout: { sessions: { list: async ({ status, customer, starting_after, limit }) => {
      assert.equal(limit, 100);
      if (status === "open") {
        assert.equal(customer, undefined);
        return typeof open === "function" ? open(starting_after) : { data: open, has_more: false };
      }
      scans++;
      if (failHistory) throw new Error("private provider detail");
      return typeof customers === "function" ? customers(starting_after, customer) : {
        data: customers.map((item) => ({ ...item, customer: item.customer ?? customer })), has_more: false,
      };
    } } },
  };
  return { db, stripe, calls: () => ({ countReads, scans }), run: () => preflightReportCheckout(db, stripe, A) };
}

test("CLI requires the canonical project, live secret and independently supplied account ID", () => {
  assert.equal(preflightConfig(config)?.accountId, A);
  for (const change of [
    { SUPABASE_URL: "https://different.supabase.co" },
    { SUPABASE_URL: config.SUPABASE_URL + ".invalid" },
    { SUPABASE_SECRET_KEY: "sb_publishable_fixture" },
    { SUPABASE_SECRET_KEY: `x.${Buffer.from(JSON.stringify({ role: "service_role", ref: "wrong" })).toString("base64url")}.x` },
    { STRIPE_SECRET_KEY: "sk_test_fixture" },
    { EXPECTED_STRIPE_ACCOUNT_ID: undefined },
  ]) assert.equal(preflightConfig({ ...config, ...change }), null);
});

test("unrelated Stripe account cannot clear even with plausible database rows", async () => {
  const f = fixture({ account: "acct_Different" });
  assert.equal((await f.run()).failure, "stripe-account-unverified");
  assert.deepEqual(f.calls(), { countReads: 0, scans: 0 });
});

test("enumerates through short pages and checks the same complete population after Stripe", async () => {
  const other = { ...CARD, id: uuid(8), stripe_customer_id: "cus_Second" };
  const f = fixture({ rows: [CARD, other], pageLimit: 1, customers: (_, customer) => ({
    data: [customer === other.stripe_customer_id
      ? session({ ...V1, ref: other.id }, { customer, client_reference_id: other.id }) : session()],
    has_more: false,
  }) });
  const result = await f.run();
  assert.equal(result.expectedCards, 2);
  assert.equal(result.candidates, 2);
  assert.equal(result.clear, true);
  assert.deepEqual(f.calls(), { countReads: 2, scans: 2 });
  assert.equal((await fixture().run()).clear, true);
});

test("two exact zero counts and two empty reads can clear after the last tracked family is deleted", async () => {
  const f = fixture({ rows: [] });
  assert.deepEqual(await f.run(), {
    clear: true, expectedCards: 0, candidates: 0, legacyV2Evidence: 0, stripeUnverified: 0,
    openV2Sessions: 0, openUnverified: 0, failure: null,
  });
  assert.deepEqual(f.calls(), { countReads: 2, scans: 0 });
  const open = await fixture({ rows: [], open: [session(V2, { status: "open" })] }).run();
  assert.equal(open.clear, false);
  assert.equal(open.openV2Sessions, 1);
});

for (const [label, options] of Object.entries({
  "zero count with a row": { totals: [0, 0] },
  "zero count drift": { rows: [], totals: [0, 1] },
  "row after verified empty read": { rows: [], pages: [[], [CARD]] },
  "no exact count": { totals: [] },
  truncated: { totals: [2, 2] },
  "count drift": { totals: [1, 2] },
  "row changed at the same count": { finalRows: [{ ...CARD, child_id: uuid(7) }] },
  "repeated key": { pages: [[CARD], [CARD]] },
})) {
  test(`database ${label} keeps the rollout held`, async () => {
    const result = await fixture(options).run();
    assert.equal(result.clear, false);
    assert.equal(result.failure, "database-enumeration-unverified");
  });
}

test("completed v2 evidence blocks a tracked customer even before the database records its save", async () => {
  for (const saved of [CARD.card_saved_at, null]) {
    const result = await fixture({ rows: [{ ...CARD, card_saved_at: saved }], customers: [session(V2)] }).run();
    assert.equal(result.clear, false);
    assert.equal(result.legacyV2Evidence, 1);
    assert.equal(result.stripeUnverified, 0);
  }
});

test("a saved customer's v2 marker remains evidence even if the completed checkout history includes v1", async () => {
  const result = await fixture({ customer: { metadata: V2 } }).run();
  assert.equal(result.clear, false);
  assert.equal(result.legacyV2Evidence, 1);
});

for (const [label, options] of Object.entries({
  "no session history": { customers: [] },
  "only expired history for a saved card": { customers: [session(V1, { status: "expired" })] },
  "foreign client reference": { customers: [session(V2, { client_reference_id: uuid(9) })] },
  "foreign family metadata": { customers: [session({ ...V2, parent_id: uuid(9) })] },
  "different report key": { customers: [session({ ...V2, checkout_version: "v2", report_key: uuid(9) })] },
  "conflicting versions": { customers: [session({ ...V2, report_id: uuid(7) })] },
  "v2 marker on a non-setup session": { customers: [session(V2, { mode: "payment" })] },
  "customer marker for a different row": { customer: { metadata: { ...V2, ref: uuid(9) } } },
  "known checkout followed by ambiguous history": {
    customers: (after) => after
      ? { data: [session({ ...V2, ref: uuid(9) }, { id: "cs_live_Second" })], has_more: false }
      : { data: [session(V1)], has_more: true },
  },
  "malformed history": { customers: () => ({ data: null, has_more: false }) },
  "incomplete continuation": { customers: () => ({ data: [], has_more: true }) },
  "provider denied history": { failHistory: true },
  "deleted customer": { customer: { deleted: true } },
  "saved card without customer": { rows: [{ ...CARD, stripe_customer_id: null }] },
})) {
  test(`Stripe ${label} remains unverified`, async () => {
    const result = await fixture(options).run();
    assert.equal(result.clear, false);
    assert.equal(result.stripeUnverified, 1);
    assert.equal(result.legacyV2Evidence, 0);
    assert.doesNotMatch(JSON.stringify(result), /private provider detail|cus_Fixture|cs_live_Fixture|11111111/);
  });
}

test("globally open v2 links hold rollout even if their customers are absent from the saved rows", async () => {
  const result = await fixture({ open: (after) => after
    ? { data: [session(V2, { status: "open", id: "cs_live_Second", customer: "cus_Other" })], has_more: false }
    : { data: [session(V1, { status: "open" })], has_more: true } }).run();
  assert.equal(result.clear, false);
  assert.equal(result.openV2Sessions, 1);
  assert.equal(result.openUnverified, 0);
  assert.equal(result.stripeUnverified, 0);
});

for (const field of ["parent_id", "child_id"]) {
  test(`an open v1 report link without ${field} holds rollout`, async () => {
    const metadata = { ...V1 };
    delete metadata[field];
    const result = await fixture({ open: [session(metadata, { status: "open" })] }).run();
    assert.equal(result.clear, false);
    assert.equal(result.openUnverified, 1);
  });
}

test("exempts a well-formed open v1 link for the matching tracked card, family and customer", async () => {
  const link = session(V1, { id: "cs_live_OpenV1", status: "open" });
  const result = await fixture({ open: [link], customers: [session(), link] }).run();
  assert.equal(result.clear, true);
});

for (const [label, metadata, fields] of [
  ["a different parent", { ...V1, parent_id: uuid(9) }, {}],
  ["a different child", { ...V1, child_id: uuid(9) }, {}],
  ["a different card", { ...V1, ref: uuid(9) }, { client_reference_id: uuid(9) }],
  ["a different customer", V1, { customer: "cus_Foreign" }],
]) {
  test(`an open v1 report link for ${label} holds rollout in either scan`, async () => {
    const link = session(metadata, { id: "cs_live_OpenV1", status: "open", ...fields });
    const globallyOpen = await fixture({ open: [link] }).run();
    assert.equal(globallyOpen.clear, false);
    assert.equal(globallyOpen.openUnverified, 1);
    const seenInHistory = await fixture({ customers: [session(), link] }).run();
    assert.equal(seenInHistory.clear, false);
    assert.equal(seenInHistory.stripeUnverified, 1);
  });
}

test("an ambiguous open report link or incomplete open enumeration holds rollout", async () => {
  const ambiguous = await fixture({ open: [session({ source: "report", ref: CARD.id }, { status: "open" })] }).run();
  assert.equal(ambiguous.clear, false);
  assert.equal(ambiguous.openUnverified, 1);
  const incomplete = await fixture({ open: () => ({ data: [], has_more: true }) }).run();
  assert.equal(incomplete.clear, false);
  assert.equal(incomplete.failure, "open-session-scan-unverified");
});

test("a signed-in card update is neither report evidence nor a blocker, open or complete", async () => {
  const update = (fields = {}, metadata = UPDATE) => session(metadata, { id: "cs_live_Update", ...fields });
  const history = await fixture({ customers: [session(), update(), update({ id: "cs_live_Open", status: "open" })], open: [update({ status: "open" })] }).run();
  assert.equal(history.clear, true);
  assert.equal(history.openUnverified, 0);
  // It cannot stand in for the saved card's report setup.
  const alone = await fixture({ customers: [update()] }).run();
  assert.equal(alone.clear, false);
  assert.equal(alone.stripeUnverified, 1);
});

for (const [label, metadata, fields] of [
  ["a foreign row", { ...UPDATE, ref: uuid(9) }, {}],
  ["foreign family metadata", { ...UPDATE, parent_id: uuid(9) }, {}],
  ["a foreign client reference", UPDATE, { client_reference_id: uuid(9) }],
  ["a v2 marker", { ...UPDATE, v2_attempt_id: uuid(6) }, {}],
]) {
  test(`card-update history with ${label} holds rollout`, async () => {
    const result = await fixture({ customers: [session(), session(metadata, { id: "cs_live_Update", ...fields })] }).run();
    assert.equal(result.clear, false);
    assert.equal(result.stripeUnverified, 1);
  });
}

// The open scan holds a link whose own shape is wrong. A well-formed link is matched to a tracked card afterwards.
for (const [label, metadata, fields] of [
  ["a mismatched client reference", UPDATE, { client_reference_id: uuid(9) }],
  ["a v2 marker", { ...UPDATE, v2_attempt_id: uuid(6) }, {}],
  ["a missing family", { source: "card_update", ref: CARD.id }, {}],
  ["no references", { source: "card_update" }, { client_reference_id: null }],
  ["a payment-mode session", UPDATE, { mode: "payment" }],
]) {
  test(`an open card-update link with ${label} holds rollout`, async () => {
    const result = await fixture({ open: [session(metadata, { id: "cs_live_Update", status: "open", ...fields })] }).run();
    assert.equal(result.clear, false);
    assert.equal(result.openV2Sessions + result.openUnverified, 1);
  });
}

for (const [label, metadata, fields] of [
  ["an untracked card", { ...UPDATE, ref: uuid(9), }, { client_reference_id: uuid(9) }],
  ["another family", { ...UPDATE, parent_id: uuid(9) }, {}],
  ["another child", { ...UPDATE, child_id: uuid(9) }, {}],
  ["another Stripe customer", UPDATE, { customer: "cus_Other" }],
  ["no Stripe customer", UPDATE, { customer: null }],
]) {
  test(`an open card-update link naming ${label} holds rollout`, async () => {
    const result = await fixture({ open: [session(metadata, { id: "cs_live_Update", status: "open", ...fields })] }).run();
    assert.equal(result.clear, false);
    assert.equal(result.openUnverified, 1);
  });
}

test("an open card-update link for the tracked card, family and customer does not hold rollout", async () => {
  const result = await fixture({ open: [session(UPDATE, { id: "cs_live_Update", status: "open" })] }).run();
  assert.equal(result.clear, true);
  assert.equal(result.openUnverified, 0);
});
