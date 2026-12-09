import "server-only";
import type { StartReferral } from "@/lib/referrals";
import { familyPlanWords as w } from "@/lib/family-plan-words";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { gradeName } from "@/lib/assessment/grades";
import { PLAN_KEY_MS, PLAN_RETRY_MS, planNotOver, pressStep, settleNewestCard, startedOutcome, writeWindow, type CardRow, type CardRows, type PlanCard, type PlanStartOutcome } from "@/lib/card-reconcile";
import { liveCardRows } from "@/lib/card-reconcile-server";
import { legacyReportCardStatus } from "@/lib/report-checkout-store";
import { RUNNING_PLAN } from "@/lib/parent-plan";
import { ADDITIONAL_CHILD_PRICE, PLANS, cad, priceWithOffer } from "@/lib/site";
import { CARD_READ, CARD_WRITE, cancelSubscriptionNow, customerSubscriptions, planCancelTerms, planCard as planCardOf, refusedByStripe, stripeCards } from "@/lib/stripe-subscriptions";
import { PLAN_PRODUCT, planTerms } from "@/lib/subscription-plan";

// Created on first use, so a build without STRIPE_SECRET_KEY still works. Without the key, BC parents
// see "we'll email you a link to add your card" and Savar sends one by hand.
let client: Stripe | null = null;

export function stripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  client ??= new Stripe(key);
  return client;
}

/**
 * A client whose every request ends at `signal`, for work with one deadline (the card sweep). Stripe's SDK takes no signal per request,
 * so it goes on the client's fetch. A stopped write's outcome is unknown, as with any timeout.
 */
export function stripeWithin(signal: AbortSignal): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  return new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(async (input, init) => {
      // The SDK's own retry can come after the end. It reaches no network.
      signal.throwIfAborted();
      return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal });
    }),
  });
}

export interface CardSetup {
  ref: string;
  name: string;
  email: string;
  plan: string;
  subject: string;
  grade: number;
  price: number;
  curriculum: string;
  /** Only an older signup has one (D-224). When null, the metadata has no postal key. */
  postal: string | null;
  /** Site origin for the return URLs, e.g. https://unicalearning.com */
  origin: string;
}

/** What the parent agrees to on Stripe's page. Stripe requires the amount, timing and how to cancel. */
export const cardTerms = (price: number) =>
  `Nothing is charged today. ${w.freeMonth} ${w.insideWindow} ${w.afterWindow} ${w.ceiling(price)} ${w.siblingPrice} ${w.cancel}`;

/** The metadata keys every card setup carries; the report path adds its own (D-053). */
const cardMetadata = (p: CardSetup): Record<string, string> => ({
  ref: p.ref, plan: p.plan, subject: p.subject, grade: String(p.grade), price: String(p.price),
  curriculum: p.curriculum, ...(p.postal ? { postal: p.postal } : {}),
});
const cardDescription = (p: CardSetup) => `${p.subject}, ${gradeName(p.grade)}, ${priceWithOffer(p.price)} from the first workbook`;

/** A hosted Checkout page in setup mode for this customer. The parent sees cardTerms above the button. */
async function checkoutUrl(s: Stripe, customer: string, p: CardSetup, metadata: Record<string, string>, description: string, urls: { success: string; cancel: string }, options?: Stripe.RequestOptions) {
  return s.checkout.sessions.create({
    mode: "setup",
    currency: "cad",
    customer,
    shipping_address_collection: { allowed_countries: ["CA"] },
    customer_update: { shipping: "auto" },
    client_reference_id: p.ref,
    metadata,
    setup_intent_data: { description, metadata },
    custom_text: {
      shipping_address: { message: "We use this address to ship your workbook. Delivery within Canada is included." },
      submit: { message: cardTerms(p.price) },
    },
    success_url: urls.success,
    cancel_url: urls.cancel,
  }, options);
}

/** Marks a Checkout session that started on the report (#66), so /thank-you shows the report wording. */
export const REPORT_SOURCE = "report";
/** A signed-in card update's Checkout metadata source. It is billing history, never report consent. */
export const CARD_UPDATE_SOURCE = "card_update";

/** A card setup from the report page (#66): the same fields, plus the parent, child and assessment it belongs to. */
export interface ReportCardSetup extends CardSetup {
  /** card_setups.id: one per child, so a second click reuses the same Stripe customer. */
  ref: string;
  parentId: string;
  childId: string;
  /** The v1 test and report; both null for a v2 report, which has `v2AttemptId` instead (UNI-324). */
  assessmentId: string | null;
  reportId: string | null;
  v2AttemptId: string | null;
  /** The opaque analytics key, separate from the attempt binding. */
  reportEventKey?: string;
  /** The child's Stripe customer from an earlier click, or null the first time. */
  customerId: string | null;
  /** Where Stripe's back link returns: the report page at its next step. */
  cancelPath: string;
}

/** The keys that name the record a report card setup is for: a v1 test and report, or a v2 attempt (UNI-324). */
const RECORD_KEYS = ["assessment_id", "report_id", "v2_attempt_id"] as const;

/**
 * R8: a customer's metadata names one record, the one of this setup. Stripe merges metadata on update, so each record key
 * this setup does not name is sent as "" (Stripe removes it): a reused customer drops the other version's ids.
 */
const withOnlyRecord = (metadata: Record<string, string>): Record<string, string> => ({
  ...Object.fromEntries(RECORD_KEYS.map((k) => [k, ""])),
  ...metadata,
});

const reportMetadata = (p: ReportCardSetup): Record<string, string> => ({
  ...cardMetadata(p),
  source: REPORT_SOURCE,
  parent_id: p.parentId,
  child_id: p.childId,
  ...(p.assessmentId ? { assessment_id: p.assessmentId } : {}),
  ...(p.reportId ? { report_id: p.reportId } : {}),
  ...(p.v2AttemptId ? { v2_attempt_id: p.v2AttemptId } : {}),
});

/**
 * The child's Stripe customer, with the plan and report of this click in its metadata. The first click creates it
 * with an idempotency key from the ref, so two clicks at the same moment get the same customer.
 */
export async function reportCardCustomer(s: Stripe, p: ReportCardSetup): Promise<string> {
  const metadata = withOnlyRecord(reportMetadata(p));
  const description = cardDescription(p);
  if (p.customerId) {
    await s.customers.update(p.customerId, { description, metadata });
    return p.customerId;
  }
  // Only fields that never change for this ref (Stripe refuses a reused key with other parameters); the email, name
  // and plan follow in the update.
  const params = { metadata: { ref: p.ref, source: REPORT_SOURCE, parent_id: p.parentId, child_id: p.childId } };
  const key = { idempotencyKey: `report-card-customer-${p.ref}` };
  let created: Stripe.Customer;
  try {
    created = await s.customers.create(params, key);
  } catch (e) {
    // A second click while the first create is still running: Stripe answers 409; the retry gets the same customer.
    if (!(e instanceof Stripe.errors.StripeError) || e.statusCode !== 409) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    created = await s.customers.create(params, key);
  }
  await s.customers.update(created.id, { email: p.email, name: p.name, description, metadata });
  return created.id;
}

/**
 * After a card is saved: the customer's plan, description and record follow the setup that succeeded, so a later click
 * on another plan or report in a second tab cannot leave the customer on a plan or record the parent did not save the
 * card for. A setup that names a record (every report setup) removes the record keys it does not name (R8).
 */
export async function keepSavedPlan(s: Stripe, customer: string, metadata: Record<string, string>) {
  if (!metadata.plan || !metadata.price) return;
  const keys = ["plan", "price", "first_month_price", "subject", "grade", ...RECORD_KEYS].filter((k) => metadata[k]);
  const kept = Object.fromEntries(keys.map((k) => [k, metadata[k]]));
  const price = priceWithOffer(Number(metadata.price));
  await s.customers.update(customer, {
    description: `${metadata.subject}, ${gradeName(Number(metadata.grade))}, ${price} from the first workbook`,
    metadata: RECORD_KEYS.some((k) => metadata[k]) ? withOnlyRecord(kept) : kept,
  });
}

/** The Checkout page for a report card setup. Returns to /thank-you, or to the report when the parent goes back. */
export function reportCardCheckout(s: Stripe, customer: string, p: ReportCardSetup) {
  const metadata = {
    ...reportMetadata(p),
    checkout_version: p.v2AttemptId ? "v2" : "v1",
    report_key: p.v2AttemptId ?? p.reportId ?? "",
    // Only sessions created before attribution shipped may infer a key from a previous view.
    ...(p.v2AttemptId && { report_event_key: p.reportEventKey ?? "unavailable" }),
  };
  return checkoutUrl(s, customer, p, metadata, cardDescription(p), {
    success: `${p.origin}/thank-you?session_id={CHECKOUT_SESSION_ID}&from=${REPORT_SOURCE}`,
    cancel: `${p.origin}${p.cancelPath}`,
  });
}

/** A customer's page in the Stripe Dashboard, in the mode of the key the site uses (D-099); null without a key. */
export function stripeCustomerUrl(customer: string): string | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
  return `https://dashboard.stripe.com/${live ? "" : "test/"}customers/${encodeURIComponent(customer)}`;
}

export type StartPlanOutcome =
  /** `generation`: the start's record, the key of its one confirmation email. */
  | { ok: true; subscription: string; firstChargeAt: string; generation: number; monthlyPrice?: number }
  /**
   * "unconfirmed": Stripe may still make the plan. The record stays open, and the webhook, the sweep or the next press decides it.
   * "needs_team": Stripe's key has expired with no plan found, so no press can be safe. Only an admin's check closes the record.
   */
  | { ok: false; error: "no_card" | "already" | "not_delivered" | "unconfirmed" | "needs_team" | "restart_required" | "not_ended" | "wrong_mode" | "payment_refused" };

/** True when Stripe has no object with this id (a 404), so the caller creates it. */
const missing = (e: unknown) => e instanceof Stripe.errors.StripeError && e.statusCode === 404;

/** The plan's product, created once with a fixed id. */
async function planProduct(s: Stripe) {
  try {
    await s.products.retrieve(PLAN_PRODUCT.id, {}, CARD_READ);
  } catch (e) {
    if (!missing(e)) throw e;
    await s.products.create({ id: PLAN_PRODUCT.id, name: PLAN_PRODUCT.name }, { ...CARD_WRITE, idempotencyKey: `product-${PLAN_PRODUCT.id}` });
  }
}

/** Named current prices. Older lower offers retain their inline amount. Never accept a mismatched lookup key. */
async function monthlyPrice(s: Stripe, monthlyCents: number): Promise<Stripe.SubscriptionCreateParams.Item> {
  if (monthlyCents !== Math.round(PLANS.one.price * 100) && monthlyCents !== Math.round(ADDITIONAL_CHILD_PRICE * 100)) return { price_data: { currency: "cad", product: PLAN_PRODUCT.id, unit_amount: monthlyCents, recurring: { interval: "month" } } };
  const lookup = `unica_math_cad_monthly_${monthlyCents}`;
  const found = await s.prices.list({ lookup_keys: [lookup], limit: 1 }, CARD_READ);
  const price = found.data[0] ?? await s.prices.create({ currency: "cad", product: PLAN_PRODUCT.id, unit_amount: monthlyCents, recurring: { interval: "month" }, lookup_key: lookup }, { ...CARD_WRITE, idempotencyKey: `price-${lookup}` });
  if (price.currency !== "cad" || price.product !== PLAN_PRODUCT.id || price.unit_amount !== monthlyCents
    || price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 || price.recurring.usage_type !== "licensed" || !price.active) throw Error("Plan price mismatch");
  return { price: price.id };
}

/** Payment method types a plan charges off-session each month. Link is Stripe's saved wallet: Checkout in setup mode offers it. */
const PLAN_METHOD_TYPES: readonly string[] = ["card", "link"];

/**
 * The card a new plan charges: the card a parent chose in a card update (the Customer's default, #554), else the Customer's
 * newest card, else the Customer's newest saved Link method (a parent who chose Link at the report's Checkout has no card).
 * Only a card or Link: a default of another type is not one the plan start charges.
 */
async function planCard(s: Stripe, customer: string, excluded: ReadonlySet<string>): Promise<string | undefined> {
  const found = await s.customers.retrieve(customer, { expand: ["invoice_settings.default_payment_method"] }, CARD_READ);
  const chosen = found.deleted ? null : found.invoice_settings?.default_payment_method;
  if (chosen && typeof chosen !== "string" && PLAN_METHOD_TYPES.includes(chosen.type) && !excluded.has(chosen.id)) return chosen.id;
  for (const type of ["card", "link"] as const) {
    let after: string | undefined;
    while (true) {
      const methods = await s.paymentMethods.list({ customer, type, limit: Math.min(excluded.size + 1, 100), starting_after: after }, CARD_READ);
      const eligible = methods.data.find(method => !excluded.has(method.id));
      if (eligible) return eligible.id;
      if (!methods.has_more) break;
      const last = methods.data.at(-1)?.id;
      if (!last || last === after) throw new Error("Payment method pagination did not advance");
      after = last;
    }
  }
  return undefined;
}

/**
 * D-139: starts the paid plan of a saved card when the first workbook arrives at your home. A monthly subscription at the card's
 * price on the child's customer, charged to the saved card: the free first month first (a 30-day trial, nothing
 * charged), then the full price on day 30 and each month after until the parent cancels. Refuses when the
 * customer already has a subscription that is not over, or no saved card. Throws, and starts nothing, when it cannot
 * read the customer's whole list.
 *
 * #554: each start is one durable record (public.plan_starts, card-reconcile.ts), one key per card setup and generation. Only
 * admitPlanStart leads to the create call, and it is atomic in the database, so a press that read an empty list before another press
 * finished finds that record and answers "already". A retry sends the record's key and card. A timeout answers "unconfirmed" and the
 * record stays open: the request can still land. Time never closes a record. It charges the row's newest card, else the card planCard
 * finds. A card update during the start is corrected right after it and, for a late creation, by the webhook or the sweep. When that
 * last step fails the plan has still started, so the answer says so.
 */
export async function startPlan(s: Stripe, p: { cardSetup: string; customer: string; price: number; deliveryConfirmed: boolean; purpose?: "initial" | "restart"; restartRevision?: string; excludedMethods?: readonly string[]; recoverOnly?: boolean; checkLegacyReportSave?: boolean; acceptance?: { id: string; paymentMethod: string } }, now = new Date(), rows: CardRows | null = liveCardRows(), referrals?: StartReferral): Promise<StartPlanOutcome> {
  const purpose = p.purpose ?? "initial";
  if (purpose === "initial" && p.deliveryConfirmed !== true) return { ok: false, error: "not_delivered" };
  if (!rows) throw new Error("No card rows");
  const canWrite = writeWindow();
  const row = await rows.cardRow(p.cardSetup);
  if (row?.planStart?.state === "open" && rows.startTerms) Object.assign(row.planStart, await rows.startTerms(p.cardSetup, row.planStart.generation));
  if (row?.deletionQueued) throw new Error("Family deletion is queued");
  const current = (await customerSubscriptions(s, p.customer, CARD_READ)).map(planCardOf);
  if (row?.planStart?.state === "open" && (row.planStart.purpose ?? "initial") !== purpose) return { ok: false, error: "wrong_mode" };
  const step = pressStep(row?.planStart ?? null, current, Date.now());
  const generationOfRow = row?.planStart?.generation ?? 0;

  switch (step.step) {
    case "landed": {
      // An earlier press whose answer was lost: its subscription is here, so this press gets its answer.
      await closeRecord(rows, p.cardSetup, generationOfRow, startedOutcome(step.plan));
      await settleAfterStart(s, rows, p.cardSetup, canWrite, step.plan);
      return planNotOver(step.plan.status) ? { ok: true, subscription: step.plan.id, firstChargeAt: step.plan.firstCharge ?? (purpose === "restart" ? now.toISOString() : new Date(row!.planStart!.at).toISOString()), generation: generationOfRow, monthlyPrice: (row?.planStart?.monthlyCents ?? Math.round(p.price * 100)) / 100 } : { ok: false, error: "already" };
    }
    case "other":
      await settleAfterStart(s, rows, p.cardSetup, canWrite);
      return { ok: false, error: "already" };
    case "already":
      await settleAfterStart(s, rows, p.cardSetup, canWrite);
      return { ok: false, error: "already" };
    case "unconfirmed":
    case "needs_team":
      return { ok: false, error: step.step };
  }

  // A refused billing decision permits matching-key recovery above, but no new Stripe create.
  if (p.recoverOnly) return { ok: false, error: "unconfirmed" };
  // No repeat path grants a second free month, including legacy plans without a local start record.
  if (purpose === "initial" && (current.length > 0 || row?.planStart?.state === "started" || row?.planStart?.state === "other")) return { ok: false, error: "restart_required" };
  if (purpose === "restart" && !current.some((plan) => !planNotOver(plan.status))) return { ok: false, error: "not_ended" };
  // An older open record has no frozen price. Only matching-key recovery can resolve it safely.
  if (row?.planStart?.state === "open" && (row.planStart.monthlyCents == null || row.planStart.familyTerms !== true)) return { ok: false, error: "unconfirmed" };
  // Matching-key recovery above settles an already-landed restart without reading legacy customer metadata.
  if (p.checkLegacyReportSave) {
    const legacy = await legacyReportCardStatus(s, p.customer);
    if (legacy !== "allowed") return { ok: false, error: legacy === "no_card" ? "no_card" : "unconfirmed" };
  }
  const acceptance = purpose === "initial" ? p.acceptance : undefined;
  // An accepted report checkout names its own method: it already includes a signed-in card update made after the acceptance. A saved row from before it must not override it.
  const excluded = new Set(p.excludedMethods);
  if (step.card && excluded.has(step.card)) return { ok: false, error: "unconfirmed" };
  const card = step.card ?? acceptance?.paymentMethod ?? row?.paymentMethod ?? await planCard(s, p.customer, excluded);
  if (!card) return { ok: false, error: "no_card" };
  const terms = planTerms(p.price);
  await planProduct(s);
  let held;
  try {
    const key = acceptance ? `report-plan-${acceptance.id}-${step.generation}` : `start-plan-${p.cardSetup}-${randomUUID()}`;
    held = await rows.admitPlanStart(p.cardSetup, step.generation, key, card, { purpose, monthlyCents: terms.monthlyCents, revision: p.restartRevision });
  } catch (e) {
    if (e instanceof Error && /family_start_pending|report_checkout_payment_method_changed|report_checkout_acceptance_required/.test(e.message)) return { ok: false, error: "unconfirmed" };
    throw e;
  }
  if (held.state === "started" || held.state === "other") {
    // Another press finished after this press read its list.
    await settleAfterStart(s, rows, p.cardSetup, canWrite);
    return { ok: false, error: "already" };
  }
  // Another press's start with an answer this press did not read, or a key too near its end to send. The next press reads it all again.
  if (held.state !== "open" || held.generation !== step.generation || Date.now() - held.at >= PLAN_RETRY_MS) return { ok: false, error: "unconfirmed" };
  if ((held.purpose ?? "initial") !== purpose) return { ok: false, error: "wrong_mode" };
  if (held.familyTerms !== true || held.monthlyCents == null) return { ok: false, error: "unconfirmed" };
  const monthlyCents = held.monthlyCents;
  const trialEnd = held.trialEnd ? Math.floor(Date.parse(held.trialEnd) / 1000) : null;
  // Do not convert an expired, possibly dispatched trial request into an immediate charge under the same key.
  if (trialEnd !== null && (!Number.isFinite(trialEnd) || trialEnd * 1000 <= Date.now())) return { ok: false, error: "unconfirmed" };
  // An open generation keeps its card so a request already sent can still be recovered under its key. If a later signed-in update
  // changed the applicable method, no new request may go to the superseded card, whether it charges at once or starts a trial,
  // and the key cannot carry another card. The database also fences new generations: admission checks the
  // method and record_card_update defers a conflicting change while the generation is open.
  const applicable = acceptance?.paymentMethod ?? row?.paymentMethod;
  if (applicable && held.card !== applicable) return { ok: false, error: "unconfirmed" };
  const item = await monthlyPrice(s, monthlyCents);
  // Freeze the referral choice under the durable plan-start key before an immediate charge.
  const referral = trialEnd === null && referrals ? await referrals.reserve({ card: p.cardSetup, customer: p.customer, key: held.key, cents: monthlyCents }) : null;
  if (referral && (referral.customer !== p.customer || referral.cents !== monthlyCents || referral.startKey !== held.key || referral.product !== PLAN_PRODUCT.id)) throw new Error("Referral start parameters mismatch");
  if (referral && !referral.allowed) return { ok: false, error: "unconfirmed" };
  let created: Stripe.Subscription;
  try {
    created = await s.subscriptions.create({
      customer: p.customer,
      items: [item],
      ...(referral ? { discounts: [{ coupon: referral.coupon }] } : {}),
      ...(trialEnd !== null ? { trial_end: trialEnd } : { payment_behavior: "error_if_incomplete" as const, billing_mode: { type: "flexible" as const } }),
      default_payment_method: held.card,
      metadata: { card_setup: p.cardSetup, start_key: held.key, ...(acceptance ? { report_checkout_acceptance: acceptance.id } : {}), price: cad(monthlyCents / 100), ...(trialEnd !== null ? { trial_start_reason: "workbook_delivered", delivery_confirmed: "true" } : { start_reason: purpose === "restart" ? "paid_restart" : "family_window_ended" }) },
    }, { ...CARD_WRITE, idempotencyKey: held.key });
  } catch (e) {
    if (refusedByStripe(e)) {
      if (referral && referrals) await referrals.refused(referral);
      // Nothing started, and Stripe answers this key the same way for 24 hours, so the next press opens a new generation.
      await closeRecord(rows, p.cardSetup, held.generation, { state: "refused" });
      // Preserve the initial start's general failure for permission and request errors. They do not prove a card refusal.
      if (purpose === "initial" && !(e instanceof Stripe.errors.StripeCardError)) throw e;
      // closeRecord can fail after the provider refused. An open record still needs recovery.
      const confirmed = (await rows.cardRow(p.cardSetup))?.planStart;
      return { ok: false, error: confirmed?.generation === held.generation && confirmed.state === "refused" ? "payment_refused" : "unconfirmed" };
    }
    console.error("[stripe] plan start not confirmed", e instanceof Error ? e.message : "failed");
    return { ok: false, error: "unconfirmed" };
  }
  const plan = planCardOf(created);
  await closeRecord(rows, p.cardSetup, held.generation, startedOutcome(plan));
  await settleAfterStart(s, rows, p.cardSetup, canWrite, { ...plan, defaultCard: plan.defaultCard ?? held.card });
  const end = plan.firstCharge ? new Date(plan.firstCharge) : now;
  return { ok: true, subscription: created.id, firstChargeAt: end.toISOString(), generation: held.generation, monthlyPrice: monthlyCents / 100 };
}

export type EndStuckStartOutcome =
  | { ok: true }
  /**
   * "changed": the record is not the open one the admin saw. "too_soon": Stripe may still answer its key. "landed": its plan is in
   * Stripe, so the record closed as started and the parent hears by email. "already": another running plan is in Stripe.
   */
  | { ok: false; error: "changed" | "too_soon" | "landed" | "already" };

/**
 * The one way an open record with no plan found closes: an admin's press, after their own check in Stripe. It reads Stripe's whole
 * list again first, and throws when it cannot, so it never closes a record on a read that failed.
 */
export async function endStuckPlanStart(s: Stripe, p: { cardSetup: string; customer: string; generation: number; admin: string }, rows: CardRows | null = liveCardRows()): Promise<EndStuckStartOutcome> {
  if (!rows) throw new Error("No card rows");
  const row = await rows.cardRow(p.cardSetup);
  const start = row?.planStart;
  if (start?.state !== "open" || start.generation !== p.generation) return { ok: false, error: "changed" };
  if (Date.now() - start.at < PLAN_KEY_MS) return { ok: false, error: "too_soon" };
  const step = pressStep(start, (await customerSubscriptions(s, p.customer, CARD_READ)).map(planCardOf), Date.now());
  if (step.step === "landed") {
    await rows.finishPlanStart(p.cardSetup, start.generation, startedOutcome(step.plan, !row?.deletionQueued));
    return { ok: false, error: "landed" };
  }
  if (step.step === "other") {
    return { ok: false, error: "already" };
  }
  return await rows.teamEndPlanStart(p.cardSetup, start.generation, p.admin) ? { ok: true } : { ok: false, error: "changed" };
}

/** Only logs when it cannot: the answer stands, the record stays open, and the webhook or the sweep closes it when it finds the plan. */
async function closeRecord(rows: CardRows, cardSetup: string, generation: number, outcome: PlanStartOutcome) {
  try {
    await rows.finishPlanStart(cardSetup, generation, outcome);
  } catch (e) {
    console.error("[stripe] plan start record not closed", e instanceof Error ? e.message : "failed");
  }
}

/** Brings the Customer and the plan to the row's newest card. Only logs when it cannot: the row stays flagged, and the sweep comes back. */
async function settleAfterStart(s: Stripe, rows: CardRows, cardSetup: string, canWrite: () => boolean, made?: PlanCard) {
  try {
    const row: CardRow | null = await rows.cardRow(cardSetup);
    if (!row?.paymentMethod || row.deletionQueued) return;
    await settleNewestCard(cardSetup, row.customer, row, { rows, stripe: stripeCards(s), canWrite }, made);
  } catch (e) {
    console.error("[stripe] plan start could not settle the card", e instanceof Error ? e.message : "failed");
  }
}

export type CancelPlanOutcome =
  | { ok: true; changed: boolean; endsAt: string | null }
  | { ok: false; error: "no_plan" };

/**
 * The parent's cancel button. A plan in its free month or a paid month stops at the end of that month and charges
 * nothing more (terms: "takes effect at the end of the month you are in"). A plan with a failed payment stops now, so
 * Stripe does not try the card again. Throws when it cannot read the customer's whole list, so `no_plan` always means
 * that no plan can charge the card. `beforeWrite` runs before each command to Stripe, so a caller can tell a failed read
 * (nothing changed) from a command whose result is unknown.
 */
export async function cancelPlan(s: Stripe, customer: string, beforeWrite: () => void = () => {}): Promise<CancelPlanOutcome> {
  const current = await customerSubscriptions(s, customer);
  const live = current.filter((x) => RUNNING_PLAN.has(x.status));
  if (live.length === 0) return { ok: false, error: "no_plan" };
  let changed = false;
  let endsAt: string | null = null;
  for (const plan of live) {
    // A schedule owns later pause/resume changes. Detach it before cancellation so it cannot resume this plan.
    if (plan.schedule) {
      const schedule = typeof plan.schedule === "string" ? plan.schedule : plan.schedule.id;
      beforeWrite();
      const released = await s.subscriptionSchedules.release(schedule, { preserve_cancel_date: false }, CARD_WRITE);
      const subscription = released.released_subscription;
      if (released.status !== "released" || subscription !== plan.id) throw new Error("Plan schedule release unconfirmed");
    }
    const { atPeriodEnd, end } = planCancelTerms(plan);
    if (!atPeriodEnd) {
      beforeWrite();
      await s.subscriptions.cancel(plan.id);
      changed = true;
      continue;
    }
    if (end) endsAt = new Date(end * 1000).toISOString();
    if (plan.cancel_at_period_end) continue;
    beforeWrite();
    await s.subscriptions.update(plan.id, { cancel_at_period_end: true });
    changed = true;
  }
  return { ok: true, changed, endsAt };
}

const FAMILY_DELETE_REQUEST = { timeout: 8000, maxNetworkRetries: 1 };

/**
 * Every plan of the customer that is not over, for the family delete (#556). Any state other than the two ends counts,
 * a state Stripe adds later too. Throws when it cannot read the whole list.
 */
export async function runningPlans(s: Stripe, customer: string): Promise<string[]> {
  const all = await customerSubscriptions(s, customer, FAMILY_DELETE_REQUEST);
  return all.filter((x) => x.status !== "canceled" && x.status !== "incomplete_expired").map((x) => x.id);
}

/**
 * The family delete ends a plan now, not at the end of the month, because the family's data is about to go. No refund
 * and no last invoice: nothing is prorated. Stripe stops collecting the customer's open invoices when a plan is cancelled.
 */
export async function stopPlanNow(s: Stripe, plan: string): Promise<void> {
  const current = await s.subscriptions.retrieve(plan, {}, FAMILY_DELETE_REQUEST);
  await cancelSubscriptionNow(s, current, FAMILY_DELETE_REQUEST);
}
