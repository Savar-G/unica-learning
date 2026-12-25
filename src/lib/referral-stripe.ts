import "server-only";
import Stripe from "stripe";
import { incomplete, readInTurns, type ReferralInvoice, type ReferralListed, type ReferralProvider } from "@/lib/referrals";
import { PLAN_PRODUCT } from "@/lib/subscription-plan";
import { CARD_READ, CARD_WRITE, customerSubscriptions } from "@/lib/stripe-subscriptions";

export const REFERRAL_COUPON_ID = "unica-referral-half-v1";
export const REFERRAL_EVENTS: ReadonlySet<string> = new Set([
  "invoice.created", "invoice.updated", "invoice.finalized", "invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed", "invoice.voided", "invoice.marked_uncollectible",
  "charge.refunded", "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_reinstated", "charge.dispute.funds_withdrawn",
]);
const idOf = (x: string | { id: string } | null | undefined) => typeof x === "string" ? x : x?.id ?? null;

export async function referralPages<T extends { id: string }>(load: (after?: string) => Promise<{ data: T[]; has_more: boolean }>): Promise<T[]> {
  const all = new Map<string, T>(); let after: string | undefined;
  for (let page = 0; page < 100; page++) {
    const next = await load(after);
    if (typeof next.has_more !== "boolean" || !Array.isArray(next.data) || (next.has_more && next.data.length === 0)) throw new Error("Referral provider page unreadable");
    for (const item of next.data) all.set(item.id, item);
    if (!next.has_more) return [...all.values()];
    const cursor = next.data.at(-1)!.id;
    if (cursor === after) throw new Error("Referral provider cursor repeated");
    after = cursor;
  }
  console.error("[referrals] a Stripe list has over 10,000 entries, so it cannot be read in full");
  throw new Error("Referral provider list incomplete");
}

const missing = (e: unknown, ...params: string[]) => e instanceof Stripe.errors.StripeInvalidRequestError && e.code === "resource_missing" && (!params.length || params.includes(e.param ?? ""));

function readOnce() {
  const reads = new Map<string, Promise<unknown>>();
  return <T>(id: string, read: () => Promise<T>): Promise<T> => {
    if (!reads.has(id)) reads.set(id, read());
    return reads.get(id) as Promise<T>;
  };
}

export async function invoiceCollection(s: Stripe, raw: Stripe.Invoice, customer: string, checkMode: (live: boolean) => void) {
  if (raw.status !== "paid" || raw.amount_paid <= 0) return { actualPayment: false, risk: "clear" as const, netCents: 0, accounted: true, disputeClosed: false };
  const payments = await referralPages(after => s.invoicePayments.list({ invoice: raw.id, limit: 100, ...(after ? { starting_after: after } : {}) }, CARD_READ));
  let actualCents = 0, refunded = 0, attributedRefundCents = 0, recordedCents = 0, hasHold = false, lost = false, disputeClosed = false, disputeHidden = false;
  for (const payment of payments.filter(p => p.status === "paid" && (p.amount_paid ?? 0) > 0)) {
    let charge: Stripe.Charge | null = null;
    if (payment.payment.type === "payment_intent") {
      const intentId = idOf(payment.payment.payment_intent);
      if (!intentId) throw new Error("Referral payment intent missing");
      const intent = await s.paymentIntents.retrieve(intentId, {}, CARD_READ);
      checkMode(intent.livemode);
      if (idOf(intent.customer) !== customer) throw new Error("Referral payment owner mismatch");
      if (intent.status === "succeeded" && intent.amount_received > 0 && intent.latest_charge) charge = await s.charges.retrieve(idOf(intent.latest_charge)!, {}, CARD_READ);
    } else if (payment.payment.type === "charge") {
      const chargeId = idOf(payment.payment.charge);
      if (chargeId) charge = await s.charges.retrieve(chargeId, {}, CARD_READ);
    } else if (payment.payment.type === "payment_record") recordedCents += payment.amount_paid ?? 0;
    if (!charge) continue;
    checkMode(charge.livemode);
    if (idOf(charge.customer) !== customer || !charge.paid || charge.status !== "succeeded" || !charge.captured || charge.amount_captured <= 0) continue;
    const applied = Math.min(payment.amount_paid ?? 0, charge.amount_captured);
    actualCents += applied;
    attributedRefundCents += Math.round((applied / charge.amount_captured) * charge.amount_refunded);
    refunded += Math.min(payment.amount_paid ?? 0, charge.amount_refunded);
    const disputes = await referralPages(after => s.disputes.list({ charge: charge.id, limit: 100, ...(after ? { starting_after: after } : {}) }, CARD_READ));
    if (charge.disputed && !disputes.length) disputeHidden = true;
    for (const dispute of disputes) {
      checkMode(dispute.livemode);
      if (dispute.status === "lost") lost = true;
      else if (dispute.status === "won" || dispute.status === "warning_closed") disputeClosed = true;
      else hasHold = true;
    }
  }
  const risk: ReferralInvoice["risk"] = lost || (actualCents > 0 && refunded >= actualCents) ? "revoke" : hasHold ? "hold" : "clear";
  const netCents = lost || hasHold ? 0 : Math.max(0, Math.min(raw.amount_paid, actualCents) - attributedRefundCents);
  const accounted = !disputeHidden && actualCents + Math.max(recordedCents, raw.amount_paid_off_stripe ?? 0) >= raw.amount_paid;
  return { actualPayment: actualCents > 0, risk, netCents, accounted, disputeClosed };
}

export function stripeReferrals(s: Stripe, live: boolean): ReferralProvider {
  const checkMode = (mode: boolean) => { if (mode !== live) throw new Error("Referral provider mode mismatch"); };
  async function list(raw: Stripe.Invoice, once: ReturnType<typeof readOnce>): Promise<ReferralListed> {
    checkMode(raw.livemode);
    const customer = idOf(raw.customer), from = raw.parent?.subscription_details, subscription = idOf(from?.subscription);
    if (!customer) throw new Error("Referral invoice customer missing");
    if (raw.discounts.some(d => typeof d === "string")) throw new Error("Referral discounts not expanded");
    if (!["draft", "open", "paid", "void", "uncollectible"].includes(raw.status ?? "")) throw new Error("Referral invoice status unreadable");
    const startKey = raw.billing_reason === "subscription_create" && subscription
      ? from?.metadata?.start_key ?? (await once(subscription, () => s.subscriptions.retrieve(subscription, {}, CARD_READ))).metadata.start_key ?? null : null;
    return { id: raw.id, customer, subscription, startKey, status: raw.status as ReferralInvoice["status"], cents: raw.subtotal, paidCents: raw.amount_paid,
      paidAt: raw.status_transitions.paid_at ? raw.status_transitions.paid_at * 1000 : null, modeMatches: true, renewal: raw.billing_reason === "subscription_cycle",
      couponIds: raw.discounts.flatMap(d => typeof d !== "string" && !d.deleted && d.source.type === "coupon" && idOf(d.source.coupon) === REFERRAL_COUPON_ID ? [REFERRAL_COUPON_ID] : []),
      detail: () => snapshot(raw, once) };
  }
  async function snapshot(raw: Stripe.Invoice, once = readOnce()): Promise<ReferralInvoice> {
    const { detail: _detail, ...listed } = await list(raw, once), { customer, subscription, couponIds } = listed;
    const plan = subscription ? await once(subscription, () => s.subscriptions.retrieve(subscription, {}, CARD_READ)) : null;
    if (plan) { checkMode(plan.livemode); if (idOf(plan.customer) !== customer) throw new Error("Referral subscription owner mismatch"); }
    const lines = await referralPages(after => s.invoices.listLineItems(raw.id, { limit: 100, ...(after ? { starting_after: after } : {}) }, CARD_READ));
    if (!lines.length && (raw.subtotal > 0 || raw.amount_paid > 0)) throw incomplete(`${raw.id} has money and no lines`);
    const priceIds = [...new Set(lines.map(l => l.pricing?.price_details?.price).filter((id): id is string => !!id))];
    const prices = await Promise.all(priceIds.map(id => once(id, () => s.prices.retrieve(id, {}, CARD_READ))));
    for (const p of prices) checkMode(p.livemode);
    const program = prices.length > 0 && prices.every(p => idOf(p.product) === PLAN_PRODUCT.id) && lines.every(l => !!l.pricing?.price_details?.price);
    const monthly = prices.every(p => p.recurring?.interval === "month" && p.recurring.interval_count === 1) && lines.every(l => !l.parent?.subscription_item_details?.proration);
    const { actualPayment, risk, accounted, disputeClosed } = subscription && program && monthly ? await invoiceCollection(s, raw, customer, checkMode) : { actualPayment: false, risk: "clear" as const, accounted: true, disputeClosed: false };
    if (!accounted) throw incomplete(`${raw.id} is paid, and its payments or disputes do not add up`);
    const customerRow = await once(customer, () => s.customers.retrieve(customer, {}, CARD_READ));
    if (!customerRow.deleted) checkMode(customerRow.livemode);
    const discounts = raw.discounts;
    const invoiceDiscountIds = new Set(discounts.map(d => typeof d === "string" ? d : d.id));
    const inheritedDiscount = (!customerRow.deleted && !!customerRow.discount && !invoiceDiscountIds.has(customerRow.discount.id)) || !!plan?.discounts?.some(d => !invoiceDiscountIds.has(typeof d === "string" ? d : d.id));
    const itemDiscount = lines.some(l => l.discounts.some(d => !invoiceDiscountIds.has(typeof d === "string" ? d : d.id)));
    return { ...listed, actualPayment, program, monthly, risk, disputeClosed, otherDiscount: inheritedDiscount || itemDiscount || discounts.length > couponIds.length };
  }
  // External (Stripe API): the amount paid outside Stripe is only in an answer that was asked to include it.
  const retrieve = (id: string) => s.invoices.retrieve(id, { expand: ["discounts", "amount_paid_off_stripe"] }, CARD_READ);
  async function invoice(id: string) { return snapshot(await retrieve(id)); }
  async function look(id: string) {
    const raw = await retrieve(id).catch((e: unknown) => { if (missing(e, "id", "invoice")) return null; throw e; });
    return raw && list(raw, readOnce());
  }
  async function invoices(customer: string) {
    let begun = false;
    const raw = await referralPages(async after => {
      const page = await s.invoices.list({ customer, limit: 100, expand: ["data.discounts", "data.amount_paid_off_stripe"], ...(after ? { starting_after: after } : {}) }, CARD_READ);
      begun = true;
      return page;
    }).catch(async (e: unknown) => {
      if (!missing(e, "customer")) throw e;
      if (begun) throw incomplete("Stripe stopped knowing a customer between two pages");
      // External (Stripe API): a deleted customer can still be retrieved, so only one that never existed under this key is missing here too.
      const known = await s.customers.retrieve(customer, {}, CARD_READ).then(() => true, (again: unknown) => { if (missing(again, "id", "customer")) return false; throw again; });
      if (known) throw new Error("Referral customer invoices unreadable");
      console.info("[referrals] customer not in Stripe, read as no invoices");
      return [];
    });
    if (raw.some(item => idOf(item.customer) !== customer)) throw new Error("Referral invoice ownership mismatch");
    const once = readOnce();
    return readInTurns(raw, item => list(item, once));
  }
  return {
    invoice,
    look,
    invoices,
    async changes(since) {
      const page = await s.events.list({ types: [...REFERRAL_EVENTS], created: { gte: Math.floor(since / 1000) }, limit: 100 }, CARD_READ);
      if (page.has_more !== false || !Array.isArray(page.data)) throw new Error("Referral events incomplete");
      return page.data.map(e => {
        checkMode(e.livemode);
        if (!Number.isSafeInteger(e.created) || e.created <= 0) throw new Error("Referral events incomplete");
        return { customer: idOf((e.data.object as Stripe.Invoice | Stripe.Charge | Partial<Stripe.Dispute & { customer: string }>).customer), at: e.created * 1000 };
      });
    },
    async familyCustomers(parent) {
      const all = await referralPages(after => s.customers.list({ limit: 100, ...(after ? { starting_after: after } : {}) }, CARD_READ));
      for (const c of all) checkMode(c.livemode);
      return all.filter(c => c.metadata.parent_id === parent).map(c => c.id);
    },
    async retire(reservation) {
      if (!reservation.invoice) return "pending";
      const found = await look(reservation.invoice);
      if (found && (found.customer !== reservation.customer || found.subscription !== reservation.subscription)) throw new Error("Referral retirement owner mismatch");
      if (found?.status === "paid" || found?.status === "void") return "closed";
      if (!reservation.subscription) return "pending";
      const plan = await s.subscriptions.retrieve(reservation.subscription, {}, CARD_READ);
      checkMode(plan.livemode);
      const ended = idOf(plan.customer) === reservation.customer && ["canceled","incomplete_expired"].includes(plan.status);
      if (!found) {
        if (!ended || (await invoices(reservation.customer)).some(i => i.id === reservation.invoice)) throw incomplete(`${reservation.invoice} is recorded, and Stripe leaves it out`);
        return "absent";
      }
      const current = await found.detail!();
      if (!current.program || !current.monthly || current.otherDiscount || current.cents !== reservation.cents) throw new Error("Referral retirement invoice mismatch");
      if (!ended) return "pending";
      if (current.status === "draft") return (await s.invoices.del(current.id, {}, { ...CARD_WRITE, idempotencyKey: reservation.key + "-retire-draft" })).deleted ? "absent" : "pending";
      return (await s.invoices.voidInvoice(current.id, {}, { ...CARD_WRITE, idempotencyKey: reservation.key + "-retire" })).status === "void" ? "absent" : "pending";
    },
    async enrolled(customer) {
      const subscriptions = await customerSubscriptions(s, customer, CARD_READ);
      for (const plan of subscriptions) {
        checkMode(plan.livemode);
        if (idOf(plan.customer) !== customer || plan.items.has_more) throw new Error("Referral enrollment unreadable");
      }
      return subscriptions.some(p => p.items.data.some(item => idOf(item.price.product) === PLAN_PRODUCT.id));
    },
    async startAllowed(customer) {
      const c = await s.customers.retrieve(customer, {}, CARD_READ);
      if (c.deleted) throw new Error("Referral customer deleted");
      checkMode(c.livemode);
      return !c.discount;
    },
    async withdraw(_read, reservation) {
      const raw = await s.invoices.retrieve(reservation.invoice!, { expand: ["discounts"] }, CARD_READ);
      checkMode(raw.livemode);
      if (idOf(raw.customer) !== reservation.customer) throw new Error("Referral withdrawal owner mismatch");
      const retained = raw.discounts.filter(d => typeof d === "string" || d.deleted || idOf(d.source.coupon) !== reservation.coupon);
      if (retained.length === raw.discounts.length) return;
      if (raw.status === "paid") return "committed";
      if (raw.status === "open" || raw.status === "uncollectible") {
        if (reservation.policy === "revoke") {
          if (raw.metadata?.referral_hold === reservation.id) {
            const previous = raw.metadata.referral_restore_auto;
            if (previous !== "true" && previous !== "false") throw new Error("Referral collection setting unavailable");
            await s.invoices.update(raw.id, { auto_advance: previous === "true", metadata: { referral_hold: "", referral_restore_auto: "" } }, { ...CARD_WRITE, idempotencyKey: reservation.key + "-retain-finalized" });
          }
          return "committed";
        }
        await s.invoices.update(raw.id, { auto_advance: false, metadata: { referral_hold: reservation.id, referral_restore_auto: raw.metadata?.referral_restore_auto ?? String(raw.auto_advance) } }, { ...CARD_WRITE, idempotencyKey: reservation.key + "-hold" });
        return;
      }
      if (raw.status !== "draft") return;
      await s.invoices.update(raw.id, { discounts: retained.length ? retained.map(d => ({ discount: typeof d === "string" ? d : d.id })) : "" }, { ...CARD_WRITE, idempotencyKey: reservation.key + "-withdraw" });
    },
    async coupon() {
      let coupon: Stripe.Coupon;
      try { coupon = await s.coupons.retrieve(REFERRAL_COUPON_ID, { expand: ["applies_to"] }, CARD_READ); }
      catch (e) {
        if (!missing(e)) throw e;
        coupon = await s.coupons.create({ id: REFERRAL_COUPON_ID, name: "Family referral: one paid month", percent_off: 50, duration: "once", applies_to: { products: [PLAN_PRODUCT.id] }, expand: ["applies_to"] }, { ...CARD_WRITE, idempotencyKey: "referral-coupon-half-v1" });
      }
      checkMode(coupon.livemode);
      if (!coupon.valid || coupon.percent_off !== 50 || coupon.amount_off !== null || coupon.duration !== "once" || coupon.redeem_by !== null || coupon.max_redemptions !== null
        || coupon.applies_to?.products.length !== 1 || coupon.applies_to.products[0] !== PLAN_PRODUCT.id) throw new Error("Referral coupon mismatch");
      return { id: coupon.id, product: PLAN_PRODUCT.id };
    },
    async apply(_read, reservation) {
      const current = await invoice(reservation.invoice!);
      if (current.customer !== reservation.customer || current.subscription !== reservation.subscription || current.cents !== reservation.cents || !current.modeMatches || !current.program || !current.monthly) throw new Error("Referral frozen invoice mismatch");
      if (current.couponIds.includes(reservation.coupon)) {
        const raw = await s.invoices.retrieve(current.id, {}, CARD_READ);
        if ((raw.status === "open" || raw.status === "uncollectible") && raw.metadata?.referral_hold === reservation.id) {
          await s.invoices.update(raw.id, { auto_advance: raw.metadata.referral_restore_auto === "true", metadata: { referral_hold: "", referral_restore_auto: "" } }, { ...CARD_WRITE, idempotencyKey: reservation.key + "-restore" });
        }
        return;
      }
      if (current.status !== "draft" || current.otherDiscount || current.paidCents > 0) throw new Error("Referral invoice is not editable");
      await s.invoices.update(current.id, { discounts: [{ coupon: reservation.coupon }] }, { ...CARD_WRITE, idempotencyKey: reservation.key });
      const confirmed = await invoice(current.id);
      if (!confirmed.couponIds.includes(reservation.coupon)) throw new Error("Referral discount unconfirmed");
    },
  };
}
