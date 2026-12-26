import "server-only";
import type { StartReferral } from "@/lib/referrals";
import { cardTerms, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { planAgreementMarkdown } from "@/lib/plan-agreement";
import { NOTICE_METADATA } from "@/lib/plan-agreement-server";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { gradeName } from "@/lib/assessment/grades";
import { PLAN_KEY_MS, planNotOver, pressStep, settleNewestCard, startedOutcome, writeWindow, type CardRow, type CardRows, type PlanCard, type PlanStartOutcome } from "@/lib/card-reconcile";
import { liveCardRows } from "@/lib/card-reconcile-server";
import { legacyReportCardStatus } from "@/lib/report-checkout-store";
import { RUNNING_PLAN } from "@/lib/parent-plan";
import { PLAN_PRICES, cad, isPlanCurrency, priceWithOffer, type PlanCurrency } from "@/lib/site";
import { CARD_READ, CARD_WRITE, cancelSubscriptionNow, customerSubscriptions, planCancelTerms, planCard as planCardOf, refusedByStripe, stripeCards } from "@/lib/stripe-subscriptions";
import { PLAN_PRODUCT, planTerms } from "@/lib/subscription-plan";

let client: Stripe | null = null;

export function stripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  client ??= new Stripe(key);
  return client;
}

// External (stripe-node): accepts no per-request AbortSignal, requiring a custom fetch bound to the shared deadline signal.
export function stripeWithin(signal: AbortSignal): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  return new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(async (input, init) => {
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
  currency: PlanCurrency;
  curriculum: string;
  postal: string | null;
  origin: string;
  offer: FamilyPlanOffer;
}

const cardMetadata = (p: CardSetup): Record<string, string> => ({
  ref: p.ref, plan: p.plan, subject: p.subject, grade: String(p.grade), price: String(p.price), monthly_price: String(p.offer.monthly), currency: p.currency,
  curriculum: p.curriculum, ...(p.postal ? { postal: p.postal } : {}),
});
const planNote = (subject: string, grade: number, monthly: number, currency: PlanCurrency) =>
  `${subject}, ${gradeName(grade)}, up to ${priceWithOffer(monthly, currency)} from the first workbook`;
const cardDescription = (p: CardSetup) => planNote(p.subject, p.grade, p.offer.monthly, p.currency);

const SHIPPING: Readonly<Record<PlanCurrency, { country: "CA" | "US"; message: string }>> = {
  CAD: { country: "CA", message: "We use this address to ship your workbook. Delivery within Canada is included." },
  USD: { country: "US", message: "We use this address to ship your workbook. Delivery within the United States is included." },
};

// External (Stripe / Card Networks): setup-mode Checkout requires disclosing recurring charge amount, timing, and cancellation terms.
async function checkoutUrl(s: Stripe, customer: string, p: CardSetup, metadata: Record<string, string>, description: string, urls: { success: string; cancel: string }, options?: Stripe.RequestOptions) {
  return s.checkout.sessions.create({
    mode: "setup",
    currency: p.currency.toLowerCase(),
    customer,
    shipping_address_collection: { allowed_countries: [SHIPPING[p.currency].country] },
    customer_update: { shipping: "auto" },
    client_reference_id: p.ref,
    metadata,
    setup_intent_data: { description, metadata },
    custom_text: {
      shipping_address: { message: SHIPPING[p.currency].message },
      submit: { message: `${cardTerms(p.offer)}\n\n${planAgreementMarkdown("start", p.origin, MAYA_NOTICE_VERSION)}` },
    },
    success_url: urls.success,
    cancel_url: urls.cancel,
  }, options);
}

export const REPORT_SOURCE = "report";
export const CARD_UPDATE_SOURCE = "card_update";

export interface ReportCardSetup extends CardSetup {
  ref: string;
  parentId: string;
  childId: string;
  assessmentId: string | null;
  reportId: string | null;
  v2AttemptId: string | null;
  reportEventKey?: string;
  customerId: string | null;
  cancelPath: string;
}

const RECORD_KEYS = ["assessment_id", "report_id", "v2_attempt_id"] as const;

// External (Stripe API): merges metadata on update and removes an existing key only when explicitly passed ''.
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

export async function reportCardCustomer(s: Stripe, p: ReportCardSetup): Promise<string> {
  const metadata = withOnlyRecord(reportMetadata(p));
  const description = cardDescription(p);
  if (p.customerId) {
    await s.customers.update(p.customerId, { description, metadata });
    return p.customerId;
  }
  // External (Stripe API): reusing an idempotency key with changed parameters throws, so send only immutable fields on create and mutable fields on update.
  const params = { metadata: { ref: p.ref, source: REPORT_SOURCE, parent_id: p.parentId, child_id: p.childId } };
  const key = { idempotencyKey: `report-card-customer-${p.ref}` };
  let created: Stripe.Customer;
  try {
    created = await s.customers.create(params, key);
  } catch (e) {
    // External (Stripe API): concurrent calls reusing an in-flight idempotency key receive HTTP 409, requiring a brief retry.
    if (!(e instanceof Stripe.errors.StripeError) || e.statusCode !== 409) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    created = await s.customers.create(params, key);
  }
  await s.customers.update(created.id, { email: p.email, name: p.name, description, metadata });
  return created.id;
}

export async function keepSavedPlan(s: Stripe, customer: string, metadata: Record<string, string>) {
  if (!metadata.plan || !metadata.price) return;
  const keys = ["plan", "price", "monthly_price", "currency", "first_month_price", "subject", "grade", ...RECORD_KEYS].filter((k) => metadata[k]);
  const kept = Object.fromEntries(keys.map((k) => [k, metadata[k]]));
  await s.customers.update(customer, {
    description: planNote(metadata.subject, Number(metadata.grade), Number(metadata.monthly_price || metadata.price), isPlanCurrency(metadata.currency) ? metadata.currency : "CAD"),
    metadata: RECORD_KEYS.some((k) => metadata[k]) ? withOnlyRecord(kept) : kept,
  });
}

export function reportCardCheckout(s: Stripe, customer: string, p: ReportCardSetup) {
  const metadata = {
    ...reportMetadata(p),
    checkout_version: p.v2AttemptId ? "v2" : "v1",
    report_key: p.v2AttemptId ?? p.reportId ?? "",
    [NOTICE_METADATA]: MAYA_NOTICE_VERSION,
    ...(p.v2AttemptId && { report_event_key: p.reportEventKey ?? "unavailable" }),
  };
  return checkoutUrl(s, customer, p, metadata, cardDescription(p), {
    success: `${p.origin}/thank-you?session_id={CHECKOUT_SESSION_ID}&from=${REPORT_SOURCE}`,
    cancel: `${p.origin}${p.cancelPath}`,
  });
}

export function stripeCustomerUrl(customer: string): string | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
  return `https://dashboard.stripe.com/${live ? "" : "test/"}customers/${encodeURIComponent(customer)}`;
}

export type StartPlanOutcome =
  | { ok: true; subscription: string; firstChargeAt: string; generation: number; monthlyPrice?: number }
  | { ok: false; error: "no_card" | "already" | "not_delivered" | "unconfirmed" | "needs_team" | "restart_required" | "not_ended" | "wrong_mode" | "payment_refused" | "offer_changed" | "signup_discount" | "not_agreed" | "unavailable" };

const missing = (e: unknown) => e instanceof Stripe.errors.StripeError && e.statusCode === 404;

async function planProduct(s: Stripe) {
  try {
    await s.products.retrieve(PLAN_PRODUCT.id, {}, CARD_READ);
  } catch (e) {
    if (!missing(e)) throw e;
    await s.products.create({ id: PLAN_PRODUCT.id, name: PLAN_PRODUCT.name }, { ...CARD_WRITE, idempotencyKey: `product-${PLAN_PRODUCT.id}` });
  }
}

async function monthlyPrice(s: Stripe, monthlyCents: number, planCurrency: PlanCurrency): Promise<Stripe.SubscriptionCreateParams.Item> {
  const currency = planCurrency.toLowerCase(), listed = PLAN_PRICES[planCurrency];
  if (monthlyCents !== Math.round(listed.first * 100) && monthlyCents !== Math.round(listed.sibling * 100)) return { price_data: { currency, product: PLAN_PRODUCT.id, unit_amount: monthlyCents, recurring: { interval: "month" } } };
  const lookup = `unica_math_${currency}_monthly_${monthlyCents}`;
  const found = await s.prices.list({ lookup_keys: [lookup], limit: 1 }, CARD_READ);
  const price = found.data[0] ?? await s.prices.create({ currency, product: PLAN_PRODUCT.id, unit_amount: monthlyCents, recurring: { interval: "month" }, lookup_key: lookup }, { ...CARD_WRITE, idempotencyKey: `price-${lookup}` });
  if (price.currency !== currency || price.product !== PLAN_PRODUCT.id || price.unit_amount !== monthlyCents
    || price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 || price.recurring.usage_type !== "licensed" || !price.active) throw Error("Plan price mismatch");
  return { price: price.id };
}

// External (Stripe Checkout): setup-mode Checkout can attach Link wallet payment methods ('link') as well as 'card'.
const PLAN_METHOD_TYPES: readonly string[] = ["card", "link"];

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

export async function startPlan(s: Stripe, p: { cardSetup: string; customer: string; price: number; deliveryConfirmed: boolean; purpose?: "initial" | "restart"; restartRevision?: string; excludedMethods?: readonly string[]; checkLegacyReportSave?: boolean; acceptance?: { id: string; paymentMethod: string }; expect?: { monthlyCents: number; free: boolean }; preview?: string } & ({ currency: PlanCurrency; recoverOnly?: boolean } | { currency?: undefined; recoverOnly: true }), now = new Date(), rows: CardRows | null = liveCardRows(), referrals?: StartReferral, again = true): Promise<StartPlanOutcome> {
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

  if (p.recoverOnly) return { ok: false, error: "unconfirmed" };
  if (purpose === "initial" && (current.length > 0 || row?.planStart?.state === "started" || row?.planStart?.state === "other")) return { ok: false, error: "restart_required" };
  if (purpose === "restart" && !current.some((plan) => !planNotOver(plan.status))) return { ok: false, error: "not_ended" };
  if (row?.planStart?.state === "open" && (row.planStart.monthlyCents == null || row.planStart.familyTerms !== true)) return { ok: false, error: "unconfirmed" };
  if (p.checkLegacyReportSave) {
    const legacy = await legacyReportCardStatus(s, p.customer);
    if (legacy !== "allowed") return { ok: false, error: legacy === "no_card" ? "no_card" : "unconfirmed" };
  }
  const acceptance = purpose === "initial" ? p.acceptance : undefined;
  const excluded = new Set(p.excludedMethods);
  if (step.card && excluded.has(step.card)) return { ok: false, error: "unconfirmed" };
  const card = step.card ?? acceptance?.paymentMethod ?? row?.paymentMethod ?? await planCard(s, p.customer, excluded);
  if (!card) return { ok: false, error: "no_card" };
  const signup = await referrals?.signupDiscount?.({ customer: p.customer, purpose }) ?? null;
  const notStarted = <E extends "signup_discount" | "not_agreed">(error: E) => ({ ok: false as const, error: row?.planStart?.state === "open" ? "unconfirmed" as const : error });
  if (signup === "missing") return notStarted("signup_discount");
  const terms = planTerms(p.price);
  await planProduct(s);
  const claim = randomUUID();
  let held;
  try {
    const key = acceptance ? `report-plan-${acceptance.id}-${step.generation}` : `start-plan-${p.cardSetup}-${randomUUID()}`;
    const claimStart = () => rows.claimPlanStart(p.cardSetup, step.generation, key, card, claim, { purpose, monthlyCents: terms.monthlyCents, revision: p.restartRevision, expect: p.expect, paid: signup !== null, notice: MAYA_NOTICE_VERSION, preview: p.preview });
    held = await claimStart().catch(async (e: unknown) => {
      if (!rewardUndecided(e) || !referrals) throw e;
      await settleRewardStarts(s, p.cardSetup, rows, referrals, now);
      return claimStart();
    });
  } catch (e) {
    if (rewardUndecided(e)) return { ok: false, error: "unavailable" };
    if (e instanceof Error && /plan_start_offer_changed/.test(e.message)) return { ok: false, error: "offer_changed" };
    if (e instanceof Error && /plan_start_free_month/.test(e.message)) return notStarted("signup_discount");
    if (e instanceof Error && /family_start_pending|report_checkout_payment_method_changed|report_checkout_acceptance_required|plan_start_agreed_earlier/.test(e.message)) return { ok: false, error: "unconfirmed" };
    if (e instanceof Error && /plan_start_not_agreed/.test(e.message)) return notStarted("not_agreed");
    throw e;
  }
  if (held.state === "started" || held.state === "other") {
    await settleAfterStart(s, rows, p.cardSetup, canWrite);
    return { ok: false, error: "already" };
  }
  if (held.claim === "withdrawn" && again) return startPlan(s, p, now, rows, referrals, false);
  if (held.claim !== "held" || held.state !== "open" || held.generation !== step.generation) return { ok: false, error: "unconfirmed" };
  let sent = false;
  let created: Stripe.Subscription;
  const { monthlyCents } = held;
  const trialEnd = held.trialEnd ? Math.floor(Date.parse(held.trialEnd) / 1000) : null;
  try {
    if ((held.purpose ?? "initial") !== purpose) return { ok: false, error: "wrong_mode" };
    if (held.familyTerms !== true || monthlyCents == null) return { ok: false, error: "unconfirmed" };
    const outdated = trialEnd !== null && (signup !== null || !(trialEnd * 1000 > Date.now()));
    const kept = signup && await referrals?.signupDiscount?.({ customer: p.customer, purpose });
    if (signup && (!kept || kept === "missing" || kept.coupon !== signup.coupon)) return { ok: false, error: "unconfirmed" };
    const applicable = acceptance?.paymentMethod ?? row?.paymentMethod;
    if (applicable && held.card !== applicable) return { ok: false, error: "unconfirmed" };
    const item = await monthlyPrice(s, monthlyCents, p.currency);
    const referral = trialEnd === null && !signup && referrals ? await referrals.reserve({ card: p.cardSetup, customer: p.customer, key: held.key, cents: monthlyCents }) : null;
    if (referral && (referral.customer !== p.customer || referral.cents !== monthlyCents || referral.startKey !== held.key || referral.product !== PLAN_PRODUCT.id)) throw new Error("Referral start parameters mismatch");
    if (referral && !referral.allowed) return { ok: false, error: "unconfirmed" };
    sent = !outdated && await rows.sendPlanStart(p.cardSetup, held.generation, claim, signup !== null);
    if (!sent) {
      const landed = (await customerSubscriptions(s, p.customer, CARD_READ)).some((plan) => planCardOf(plan).startKey === held.key);
      if (landed) return again ? await startPlan(s, p, now, rows, referrals, false) : { ok: false, error: "unconfirmed" };
      const closed = await refuseStart(rows, p.cardSetup, held.generation, claim, true);
      return { ok: false, error: closed && purpose === "initial" ? "offer_changed" : "unconfirmed" };
    }
    if (p.expect && (monthlyCents > p.expect.monthlyCents || (p.expect.free && trialEnd === null))) return { ok: false, error: "unconfirmed" };
    try {
      created = await s.subscriptions.create({
        customer: p.customer,
        items: [item],
        ...(signup ? { discounts: [{ coupon: signup.coupon }] } : referral ? { discounts: [{ coupon: referral.coupon }] } : {}),
        ...(trialEnd !== null ? { trial_end: trialEnd } : { payment_behavior: "error_if_incomplete" as const, billing_mode: { type: "flexible" as const } }),
        default_payment_method: held.card,
        metadata: { card_setup: p.cardSetup, start_key: held.key, ...(acceptance ? { report_checkout_acceptance: acceptance.id } : {}), price: cad(monthlyCents / 100), ...(trialEnd !== null ? { trial_start_reason: "workbook_delivered", delivery_confirmed: "true" } : { start_reason: purpose === "restart" ? "paid_restart" : "family_window_ended" }) },
      }, { ...CARD_WRITE, idempotencyKey: held.key });
    } catch (e) {
      if (refusedByStripe(e)) {
        // External (Stripe API): keeps the answer to an executed request, such as a card decline, under its idempotency key for 24 hours and marks a replay with this header.
        const final = e instanceof Stripe.errors.StripeCardError || (e instanceof Stripe.errors.StripeError && e.headers?.["idempotent-replayed"] === "true");
        const refused = await refuseStart(rows, p.cardSetup, held.generation, claim, final);
        if (purpose === "initial" && !(e instanceof Stripe.errors.StripeCardError)) throw e;
        return { ok: false, error: refused ? "payment_refused" : "unconfirmed" };
      }
      console.error("[stripe] plan start not confirmed", e instanceof Error ? e.message : "failed");
      return { ok: false, error: "unconfirmed" };
    }
  } finally {
    if (!sent) await refuseStart(rows, p.cardSetup, held.generation, claim);
  }
  const plan = planCardOf(created);
  await closeRecord(rows, p.cardSetup, held.generation, startedOutcome(plan));
  await settleAfterStart(s, rows, p.cardSetup, canWrite, { ...plan, defaultCard: plan.defaultCard ?? held.card });
  const end = plan.firstCharge ? new Date(plan.firstCharge) : now;
  return { ok: true, subscription: created.id, firstChargeAt: end.toISOString(), generation: held.generation, monthlyPrice: monthlyCents / 100 };
}

const rewardUndecided = (e: unknown) => e instanceof Error && /plan_start_reward_undecided/.test(e.message);

async function settleRewardStarts(s: Stripe, cardSetup: string, rows: CardRows, referrals: StartReferral, now: Date) {
  try {
    for (const { card, purpose, open, operation } of await rows.rewardStartsToSettle(cardSetup)) {
      if (open && card) await startPlan(s, { cardSetup: card, customer: operation.customer, price: operation.cents / 100, deliveryConfirmed: true, purpose, recoverOnly: true }, now, rows);
      if (operation.state === "reserved" || operation.state === "applied") await referrals.settle(operation);
    }
  } catch (e) {
    console.error("[stripe] an earlier start of the family is not settled", e instanceof Error ? e.message : "failed");
  }
}

export type EndStuckStartOutcome =
  | { ok: true }
  | { ok: false; error: "changed" | "too_soon" | "landed" | "already" };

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

async function refuseStart(rows: CardRows, cardSetup: string, generation: number, claim: string, final = false): Promise<boolean> {
  for (let tries = 0; tries < 2; tries++) {
    try {
      return await rows.refusePlanStart(cardSetup, generation, claim, final);
    } catch (e) {
      console.error("[stripe] plan start record not closed", e instanceof Error ? e.message : "failed");
    }
  }
  return false;
}

async function closeRecord(rows: CardRows, cardSetup: string, generation: number, outcome: PlanStartOutcome) {
  try {
    await rows.finishPlanStart(cardSetup, generation, outcome);
  } catch (e) {
    console.error("[stripe] plan start record not closed", e instanceof Error ? e.message : "failed");
  }
}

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

export async function cancelPlan(s: Stripe, customer: string, beforeWrite: () => void = () => {}): Promise<CancelPlanOutcome> {
  const current = await customerSubscriptions(s, customer);
  const live = current.filter((x) => RUNNING_PLAN.has(x.status));
  if (live.length === 0) return { ok: false, error: "no_plan" };
  let changed = false;
  let endsAt: string | null = null;
  for (const plan of live) {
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

export async function runningPlans(s: Stripe, customer: string): Promise<string[]> {
  const all = await customerSubscriptions(s, customer, FAMILY_DELETE_REQUEST);
  return all.filter((x) => x.status !== "canceled" && x.status !== "incomplete_expired").map((x) => x.id);
}

export async function stopPlanNow(s: Stripe, plan: string): Promise<void> {
  const current = await s.subscriptions.retrieve(plan, {}, FAMILY_DELETE_REQUEST);
  await cancelSubscriptionNow(s, current, FAMILY_DELETE_REQUEST);
}
