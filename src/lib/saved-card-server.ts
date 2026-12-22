import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { REPORT_PLANS } from "@/lib/report-view";
import type { SavedPlanId } from "@/lib/site";
import type { CardEvidence, CardProvider, CardStore, CardWrite, SavedCards } from "@/lib/saved-card";
import { CARD_UPDATE_SOURCE, keepSavedPlan, REPORT_SOURCE } from "@/lib/stripe";
import { customerSubscriptions, refusedByStripe } from "@/lib/stripe-subscriptions";
import { cardDecision, type CardDecide } from "@/lib/card-offer-server";
import { checkoutAgreements } from "@/lib/plan-agreement-server";
import { registerReportCheckout } from "@/lib/report-checkout-store";

const CARD_COLUMNS = "id, plan, price, stripe_customer_id, card_saved_at";

const PAGES = 5;
const READ = { timeout: 4000, maxNetworkRetries: 1 };
const DETACH = { timeout: 8000, maxNetworkRetries: 1 };

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : value?.id ?? null);

export function checkoutEvidence(session: Stripe.Checkout.Session, savedAt = new Date(session.created * 1000)): CardEvidence | null {
  const intent = session.setup_intent;
  const metadata = session.metadata ?? {};
  const customer = idOf(session.customer);
  if (session.mode !== "setup" || session.status !== "complete" || !metadata.ref || session.client_reference_id !== metadata.ref
    || !customer || !intent || typeof intent === "string" || intent.status !== "succeeded") return null;
  const intentCustomer = idOf(intent.customer);
  if (intentCustomer && intentCustomer !== customer) return null;
  const option = REPORT_PLANS.find((p) => p.plan === metadata.plan);
  const price = Number(metadata.price);
  return {
    ref: metadata.ref,
    customer,
    savedFor: option ? { plan: option.plan, price: Number.isFinite(price) && price > 0 ? price : option.price } : null,
    savedAt: savedAt.toISOString(),
    openedAt: new Date(session.created * 1000).toISOString(),
    metadata,
    session: session.id,
    setupIntent: intent.id ?? null,
    paymentMethod: idOf(intent.payment_method),
  };
}

export function stripeCardProvider(client: Stripe | null): CardProvider {
  const candidates: NonNullable<CardProvider["candidates"]> = async ({ id, customer }) => {
    if (!client) throw new Error("No Stripe key");
    const found: CardEvidence[] = [];
    let unclear = false;
    let cursor: string | undefined;
    for (let page = 0; page < PAGES; page++) {
      const sessions = await client.checkout.sessions.list(
        { customer, limit: 100, expand: ["data.setup_intent"], ...(cursor && { starting_after: cursor }) }, READ);
      for (const session of sessions.data) {
        if (session.mode !== "setup") continue;
        if (session.metadata?.source === CARD_UPDATE_SOURCE) continue;
        const evidence = checkoutEvidence(session);
        if (evidence?.ref === id) {
          found.push(evidence);
        } else if (evidence || session.status === "complete" || (typeof session.setup_intent === "object" && session.setup_intent?.status === "processing")) {
          unclear = true;
        }
      }
      if (!sessions.has_more) break;
      if (page === PAGES - 1) {
        unclear = true;
        break;
      }
      cursor = sessions.data.at(-1)?.id;
      if (!cursor) throw new Error("Checkout Session pages did not advance");
    }
    return { found: found.sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.session.localeCompare(b.session)), unclear };
  };
  return {
    candidates,
    async find(row) {
      const { found, unclear } = await candidates(row);
      if (!found.length && unclear) throw new Error("A finished card setup does not match the row");
      return found;
    },
    async keepPlan(evidence) {
      if (!client) return;
      try {
        await keepSavedPlan(client, evidence.customer, evidence.metadata);
      } catch (e) {
        console.error("[saved-card] customer plan update failed", evidence.customer, e instanceof Error ? e.message : e);
        throw e;
      }
    },
    async release(evidence, inUse) {
      if (!client) throw new Error("No Stripe key");
      const method = evidence.paymentMethod;
      if (!method || inUse.includes(method)) return "kept";
      const owner = await methodOwner(client, method);
      if (owner === null) return "removed";
      if (owner !== evidence.customer) return "kept";
      const customer = await client.customers.retrieve(evidence.customer, {}, READ);
      if (customer.deleted || idOf(customer.invoice_settings?.default_payment_method) === method) return "kept";
      const plans = await customerSubscriptions(client, evidence.customer, READ);
      if (plans.some((p) => p.status !== "canceled" && idOf(p.default_payment_method) === method)) return "kept";
      try {
        await client.paymentMethods.detach(method, {}, DETACH);
      } catch (e) {
        // External (Stripe API): paymentMethods.detach errors if already detached, so race-condition detach refusals count as done.
        if (await methodOwner(client, method).catch(() => undefined) === null) return "removed";
        if (refusedByStripe(e)) {
          console.error("[saved-card] Stripe would not remove the refused card", evidence.customer, evidence.session, e instanceof Error ? e.message : e);
          return "kept";
        }
        console.error("[saved-card] refused card not removed", evidence.customer, evidence.session, e instanceof Error ? e.message : e);
        throw e;
      }
      return "removed";
    },
  };
}

async function methodOwner(client: Stripe, method: string): Promise<string | null> {
  try {
    return idOf((await client.paymentMethods.retrieve(method, {}, READ)).customer);
  } catch (e) {
    if (e instanceof Error && (e as { statusCode?: number }).statusCode === 404) return null;
    throw e;
  }
}

const RECORD_TRIES = 3;

function readCardWrite(data: unknown): CardWrite | "changed" | null {
  const a = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  if (a.status === "no_match") return null;
  if (a.status === "changed") return "changed";
  if (a.status === "unavailable") return { state: "unavailable" };
  if (a.status === "refused") return { state: "refused", alerted: a.alerted === true, savedBefore: a.saved_before === true };
  if (a.status === "saved" && typeof a.plan === "string" && a.plan) {
    return { state: "saved", plan: a.plan as SavedPlanId, recorded: a.recorded === true, ...(a.legacy_unverified === true && { unverified: true as const }) };
  }
  throw new Error(`Card record answered ${typeof a.status === "string" ? a.status : "nothing"}`);
}

export function supabaseCardStore(db: SupabaseClient<Database>, decide: CardDecide = cardDecision(db), registerLegacy = false): CardStore {
  const table = () => db.from("card_setups");
  const load: CardStore["load"] = async ({ parentId, childId }) => {
    const { data, error } = await table().select(CARD_COLUMNS).eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
    if (error) throw new Error(`Card row read failed: ${error.message}`);
    return data;
  };
  return {
    load,
    async choose(key, { reportId, plan, price }) {
      const added = await table().upsert({ parent_id: key.parentId, child_id: key.childId, report_id: reportId, plan, price }, { onConflict: "child_id", ignoreDuplicates: true })
        .select(CARD_COLUMNS);
      if (added.error) throw new Error(`Card row insert failed: ${added.error.message}`);
      if (added.data.length) return added.data[0];
      const changed = await table().update({ report_id: reportId, plan, price, updated_at: new Date().toISOString() })
        .eq("child_id", key.childId).eq("parent_id", key.parentId).is("card_saved_at", null).select(CARD_COLUMNS);
      if (changed.error) throw new Error(`Card row update failed: ${changed.error.message}`);
      if (changed.data.length) return changed.data[0];
      const row = await load(key);
      if (!row) throw new Error("Card row not found after the write");
      return row;
    },
    async record(evidence) {
      for (let tries = 0; tries < RECORD_TRIES; tries++) {
        const decision = await decide(evidence);
        if (!decision) return null;
        const { source, report_id: reportId, checkout_version: version, v2_attempt_id: attempt } = evidence.metadata;
        if (registerLegacy && decision.offered && source === REPORT_SOURCE && reportId && !version && !attempt) {
          await registerReportCheckout(db, {
            cardId: evidence.ref, customer: evidence.customer, sessionId: evidence.session, version: "v1", reportId,
          });
        }
        const { data, error } = await db.rpc("record_report_card_v1", {
          p_card: evidence.ref, p_customer: evidence.customer, p_saved_at: evidence.savedAt,
          p_plan: evidence.savedFor?.plan ?? null, p_price: evidence.savedFor?.price ?? null,
          p_session: evidence.session, p_setup_intent: evidence.setupIntent,
          p_offered: decision.offered, p_detail: decision.detail,
          p_attempt: decision.attempt?.id ?? null, p_report_only: decision.attempt?.reportOnly ?? null,
          p_check_region: decision.region !== null, p_country: decision.region?.country ?? null, p_province: decision.region?.province ?? null,
        });
        if (error) throw new Error(`Card record failed: ${error.message}`);
        const answer = readCardWrite(data);
        if (answer !== "changed") return answer;
      }
      throw new Error("The report's decision kept changing");
    },
    async methodsInUse(customer) {
      const { data, error } = await db.rpc("report_card_methods_in_use_v1", { p_customer: customer });
      if (error) throw new Error(`Card methods read failed: ${error.message}`);
      if (!Array.isArray(data) || data.some((m) => typeof m !== "string")) throw new Error("Card methods answer unreadable");
      return data;
    },
  };
}

export function savedCards(db: SupabaseClient<Database>, client: Stripe | null): SavedCards {
  const legacy = supabaseCardStore(db, cardDecision(db), true);
  const store: CardStore = {
    ...legacy,
    async record(evidence) {
      if (evidence.metadata.source === CARD_UPDATE_SOURCE) return null;
      const { checkout_version: version, v2_attempt_id: attempt, report_id: report, report_key: key } = evidence.metadata;
      if (version === "v2" || attempt) {
        if (evidence.metadata.source !== REPORT_SOURCE) return null;
        const args = {
          p_card: evidence.ref, p_customer: evidence.customer, p_session: evidence.session,
          p_metadata: evidence.metadata, p_payment_method: evidence.paymentMethod ?? "",
          p_saved_at: evidence.savedAt, p_plan: evidence.savedFor?.plan ?? "", p_price: evidence.savedFor?.price ?? 0,
          ...(evidence.setupIntent ? { p_setup_intent: evidence.setupIntent } : {}),
        };
        const result = await db.rpc("record_report_checkout_with_events", args);
        const { data, error } = result.error?.code === "PGRST202"
          ? await db.rpc("record_report_checkout", args) : result;
        if (error) throw new Error(`Card saved mark failed: ${error.message}`);
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid card completion");
        if (data.status === "ignored") return { state: "rejected", reportId: null };
        if (data.status === "rejected") return { state: "rejected", reportId: typeof data.reportId === "string" ? data.reportId : null };
        if (data.status === "refused") return { state: "refused", alerted: data.alerted === true, savedBefore: data.saved_before === true,
          ...(typeof data.reportId === "string" ? { reportId: data.reportId } : {}) };
        if (data.status === "unavailable") return { state: "unavailable" };
        if (data.status === "saved" && (data.plan === "one" || data.plan === "both") && typeof data.recorded === "boolean") {
          return { state: "saved", plan: data.plan, recorded: data.recorded };
        }
        throw new Error("Invalid card completion");
      }
      if (version && (version !== "v1" || !report || report !== key || evidence.metadata.source !== REPORT_SOURCE)) return null;
      return legacy.record(evidence);
    },
  };
  return { store, provider: stripeCardProvider(client), agree: checkoutAgreements(db) };
}
