// Read-only rollout check. Report aggregates and fixed failure codes only.
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";

const PROJECT = "cdjobwsyzndtltzfpyqa";
const SUPABASE_URL = `https://${PROJECT}.supabase.co`;
const PAGE_SIZE = 100;
const CARD_FIELDS = ["id", "parent_id", "child_id", "stripe_customer_id", "card_saved_at"];
const uuid = (value) => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);

function isServiceCredential(key) {
  if (key?.startsWith("sb_secret_")) return true;
  try {
    const payload = JSON.parse(Buffer.from(key?.split(".")[1], "base64url").toString("utf8"));
    return payload.role === "service_role" && payload.ref === PROJECT;
  } catch {
    return false;
  }
}

export function preflightConfig(env) {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: serviceKey, STRIPE_SECRET_KEY: stripeKey, EXPECTED_STRIPE_ACCOUNT_ID: accountId } = env;
  if ((url !== SUPABASE_URL && url !== SUPABASE_URL + "/") || !isServiceCredential(serviceKey)
    || !/^(rk|sk)_live_\S+$/.test(stripeKey ?? "") || !/^acct_[A-Za-z0-9]+$/.test(accountId ?? "")) return null;
  return { url: SUPABASE_URL, serviceKey, stripeKey, accountId };
}

// Include unsaved customers: a completed session can reach Stripe before the card row is saved.
const trackedCards = (db, columns, options) => db.from("card_setups").select(columns, options)
  .or("card_saved_at.not.is.null,stripe_customer_id.not.is.null");

async function exactCount(db) {
  const { count, error } = await trackedCards(db, "id", { count: "exact", head: true }).abortSignal(AbortSignal.timeout(10_000));
  if (error || !Number.isSafeInteger(count) || count < 0) throw new Error();
  return count;
}

async function cardRows(db, expected) {
  const rows = [];
  let after = "";
  while (true) {
    const page = trackedCards(db, CARD_FIELDS.join(",")).order("id").limit(PAGE_SIZE);
    const { data, error } = await (after ? page.gt("id", after) : page).abortSignal(AbortSignal.timeout(10_000));
    if (error || !Array.isArray(data) || data.length > PAGE_SIZE) throw new Error();
    if (!data.length) break;
    for (const row of data) {
      if (!uuid(row.id) || row.id <= after || !uuid(row.parent_id) || !uuid(row.child_id)
        || (row.card_saved_at !== null && typeof row.card_saved_at !== "string")) throw new Error();
      rows.push(row);
      after = row.id;
    }
    if (rows.length > expected) throw new Error();
  }
  if (rows.length !== expected) throw new Error();
  return rows;
}

/** Stripe's terminal page is part of the proof. A repeated row or empty continuation leaves it incomplete. */
async function* checkoutSessions(stripe, filter) {
  const seen = new Set();
  let after;
  while (true) {
    const page = await stripe.checkout.sessions.list({ ...filter, limit: PAGE_SIZE, ...(after && { starting_after: after }) });
    if (typeof page?.has_more !== "boolean" || !Array.isArray(page.data) || page.data.length > PAGE_SIZE
      || (page.has_more && !page.data.length)) throw new Error();
    for (const session of page.data) {
      if (session.livemode !== true || !/^cs_live_[A-Za-z0-9]+$/.test(session.id) || seen.has(session.id)) throw new Error();
      seen.add(session.id);
      after = session.id;
      yield session;
    }
    if (!page.has_more) return;
  }
}

const isV2 = (m) => m.checkout_version === "v2" || Boolean(m.v2_attempt_id);

function hasV1References(m) {
  return !isV2(m) && uuid(m.assessment_id) && uuid(m.report_id)
    && (!m.checkout_version || m.checkout_version === "v1")
    && (!m.report_key || m.report_key === m.report_id);
}

function hasV2References(m) {
  return uuid(m.v2_attempt_id) && !m.assessment_id && !m.report_id
    && (!m.checkout_version || m.checkout_version === "v2")
    && (m.report_key ? m.report_key === m.v2_attempt_id : !m.checkout_version);
}

const matchesFamily = (m, card) => m.ref === card.id && m.parent_id === card.parent_id && m.child_id === card.child_id;
const matchesCard = (m, card) => m.source === "report" && matchesFamily(m, card);

// A signed-in card update reuses the saved customer and writes its own source. It is billing history, not report acceptance:
// it never counts as report evidence, and a link still open does not block the cutover.
const cardUpdateShape = (m, session) => m.source === "card_update" && !isV2(m) && uuid(m.ref) && uuid(m.parent_id)
  && uuid(m.child_id) && session.client_reference_id === m.ref;
const cardUpdateMatches = (m, session, card) => cardUpdateShape(m, session) && matchesFamily(m, card);

async function cardHistory(stripe, card) {
  if (!/^cus_[A-Za-z0-9]+$/.test(card.stripe_customer_id ?? "")) return "unverified";
  const customer = await stripe.customers.retrieve(card.stripe_customer_id);
  if (customer.deleted || customer.livemode !== true || customer.id !== card.stripe_customer_id || !customer.metadata) return "unverified";

  const saved = card.card_saved_at !== null;
  let v2 = saved && isV2(customer.metadata);
  if (v2 && (!hasV2References(customer.metadata) || !matchesCard(customer.metadata, card))) return "unverified";
  let hasHistory = false;
  let hasCompletedSetup = false;
  for await (const session of checkoutSessions(stripe, { customer: card.stripe_customer_id })) {
    if (session.customer !== card.stripe_customer_id) return "unverified";
    const m = session.metadata ?? {};
    if (session.mode !== "setup") {
      if (isV2(m)) return "unverified";
      continue;
    }
    if (!["open", "complete", "expired"].includes(session.status)) return "unverified";
    if (m.source === "card_update") {
      // Foreign, malformed or v2-marked card-update evidence still holds rollout.
      if (!cardUpdateMatches(m, session, card)) return "unverified";
      continue;
    }
    const refs = matchesCard(m, card) && session.client_reference_id === card.id;
    if (!refs || !(isV2(m) ? hasV2References(m) : hasV1References(m))) {
      if (session.status === "complete" || isV2(m) || (session.status === "open" && m.source === "report")) return "unverified";
      continue;
    }
    hasHistory = true;
    if (session.status === "complete") {
      hasCompletedSetup = true;
      v2 ||= isV2(m);
    }
    // A session can appear during the per-customer scan. Keep rollout held if a v2 link is still usable.
    if (session.status === "open" && isV2(m)) return "unverified";
  }
  if (!hasHistory || (saved && !hasCompletedSetup)) return "unverified";
  return v2 ? "legacy-v2" : "clear";
}

export async function preflightReportCheckout(db, stripe, expectedAccountId) {
  const result = {
    clear: false, expectedCards: null, candidates: 0, legacyV2Evidence: 0, stripeUnverified: 0,
    openV2Sessions: 0, openUnverified: 0, failure: null,
  };
  let phase = "stripe-account-unverified";
  try {
    const account = await stripe.accounts.retrieve();
    if (!/^acct_[A-Za-z0-9]+$/.test(expectedAccountId ?? "") || account.object !== "account" || account.id !== expectedAccountId) throw new Error();

    // Scan open links before card history. A link that completes before this scan can still be found on its tracked customer.
    phase = "open-session-scan-unverified";
    const openFamilySessions = [];
    for await (const session of checkoutSessions(stripe, { status: "open" })) {
      if (session.status !== "open") throw new Error();
      const m = session.metadata ?? {};
      if (m.source === "card_update") {
        // Only a well-formed signed-in update is harmless. Anything else, with or without references, holds.
        if (session.mode !== "setup" || !cardUpdateShape(m, session)) result.openUnverified++;
        else openFamilySessions.push({ m, session });
        continue;
      }
      if (session.mode === "setup" && isV2(m)) result.openV2Sessions++;
      else if (m.source === "report") {
        if (session.mode !== "setup" || !hasV1References(m) || !uuid(m.ref) || !uuid(m.parent_id)
          || !uuid(m.child_id) || session.client_reference_id !== m.ref) result.openUnverified++;
        else openFamilySessions.push({ m, session });
      } else if (isV2(m) || (session.mode === "setup" && (uuid(m.ref) || uuid(session.client_reference_id)))) result.openUnverified++;
    }

    phase = "database-enumeration-unverified";
    result.expectedCards = await exactCount(db);
    const cards = await cardRows(db, result.expectedCards);
    result.candidates = cards.length;
    // Exempt a well-formed open v1 report or update only when its card, family and Stripe customer match.
    for (const { m, session } of openFamilySessions) {
      const customer = typeof session.customer === "string" ? session.customer : session.customer?.id;
      if (!cards.some((card) => customer === card.stripe_customer_id && matchesFamily(m, card))) result.openUnverified++;
    }
    for (const card of cards) {
      const history = await cardHistory(stripe, card).catch(() => "unverified");
      if (history === "legacy-v2") result.legacyV2Evidence++;
      if (history === "unverified") result.stripeUnverified++;
    }
    const after = await cardRows(db, result.expectedCards);
    if (await exactCount(db) !== result.expectedCards
      || cards.some((card, index) => CARD_FIELDS.some((key) => card[key] !== after[index][key]))) throw new Error();
    result.clear = !(result.legacyV2Evidence || result.stripeUnverified || result.openV2Sessions || result.openUnverified);
  } catch {
    result.failure = phase;
  }
  return result;
}

async function main() {
  let result;
  try {
    const config = preflightConfig(process.env);
    if (!config) throw new Error();
    const db = createClient(config.url, config.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const stripe = new Stripe(config.stripeKey, { timeout: 10_000, maxNetworkRetries: 1 });
    result = await preflightReportCheckout(db, stripe, config.accountId);
  } catch {
    result = { clear: false, failure: "production-config-unverified" };
  }
  console.log(JSON.stringify(result));
  if (!result.clear) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
