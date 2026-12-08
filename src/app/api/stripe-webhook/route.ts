import { REFERRAL_EVENTS, handleReferralEvent } from "@/lib/referral-server";
import Stripe from "stripe";
import { checkCustomerCard } from "@/lib/card-reconcile";
import { liveCardChecks } from "@/lib/card-sweep-server";
import { PLAN_EVENT_TYPES, applyPlanEvent, type PlanEvent, type PlanEventType } from "@/lib/plan-state";
import { livePlanStates } from "@/lib/plan-state-server";
import { CHECKOUT_COMPLETED, recordCheckoutCard, reportSetupSession } from "@/lib/card-checkout";
import { liveCheckoutCards } from "@/lib/card-checkout-server";

// Stripe's webhook (#548): keeps one plan state per child in child_plan_states. Set up in the Stripe Dashboard with this
// URL; its signing secret is STRIPE_WEBHOOK_SECRET (docs/stripe-webhook.md). Stripe sends each event again until it gets
// a 2xx, so a Stripe or store error answers 500 and the event comes back; an event the site cannot use answers 204. The
// answer holds no data. src/proxy.ts does not match this path, so no session or desk check stands in front of it.
// A subscription created or updated event also brings the child's Stripe side to their newest card (#554, card-reconcile.ts). A
// Stripe failure there flags the row, and the sweep comes back, so it does not change the answer. Only a row that cannot be read
// or flagged answers 500. A corrective write raises one more event, and that event finds nothing to change.
// checkout.session.completed for a report's card setup records the card (UNI-360, card-checkout.ts) through the same
// write as the thank-you page, so a parent who closes the tab before that page loads is still recorded or alerted, and a
// refused card is removed from the customer. A record or a removal that cannot finish answers 500, so Stripe sends the
// event again. A family or child being deleted answers 204. Any other Checkout answers 204.

export const maxDuration = 60;

const CARD_EVENTS: ReadonlySet<string> = new Set(["customer.subscription.created", "customer.subscription.updated"]);
const planType = (type: string): type is PlanEventType => (PLAN_EVENT_TYPES as readonly string[]).includes(type);

/** The customer of a subscription or invoice event: an id, or an object in an expanded payload. */
function customerOf(object: unknown): string | null {
  const customer = (object as { customer?: string | { id?: unknown } | null }).customer;
  if (typeof customer === "string") return customer;
  return typeof customer?.id === "string" ? customer.id : null;
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[stripe-webhook] STRIPE_WEBHOOK_SECRET is not set");
    return new Response(null, { status: 503 });
  }
  // The signature covers the exact bytes, so the body is read as text before anything parses it.
  const body = await request.text();
  let signed: Stripe.Event;
  try {
    signed = Stripe.webhooks.constructEvent(body, request.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (signed.type === CHECKOUT_COMPLETED) return checkoutCompleted(signed);
  // A type the site does not keep: taken, so Stripe does not send it again.
  if (!planType(signed.type) && !REFERRAL_EVENTS.has(signed.type)) return new Response(null, { status: 204 });
  let referralStatus = 204;
  try { await handleReferralEvent(signed); }
  catch (e) { console.error("[stripe-webhook] referral event needs retry", e instanceof Error ? e.message : "failed"); referralStatus = 500; }
  if (!planType(signed.type)) return new Response(null, { status: referralStatus });
  const event: PlanEvent = { id: signed.id, type: signed.type, created: signed.created, customer: customerOf(signed.data.object) };

  const states = livePlanStates();
  if (!states) {
    console.error("[stripe-webhook] the database or Stripe key is not set");
    return new Response(null, { status: 503 });
  }
  let status = referralStatus;
  try {
    const outcome = await applyPlanEvent(event, states);
    // An old booking's customer has no card setup. Nothing can use its events, and the log keeps the trace.
    if (outcome === "no_match") console.warn("[stripe-webhook] no card setup for customer", event.customer ?? "(none)", event.type, event.id);
  } catch (e) {
    console.error("[stripe-webhook] event not kept; Stripe sends it again", event.type, event.id, e instanceof Error ? e.message : "failed");
    status = 500;
  }
  // Apart from the plan state, so a failure there cannot hold up the card, and the other way round.
  const cards = event.customer && CARD_EVENTS.has(event.type) ? liveCardChecks(new URL(request.url).origin) : null;
  if (event.customer && cards) {
    try {
      const check = await checkCustomerCard(event.customer, cards);
      if (check?.failure) console.error("[stripe-webhook] card check failed; the sweep comes back", event.type, event.id);
    } catch (e) {
      console.error("[stripe-webhook] card row failed; Stripe sends it again", event.type, event.id, e instanceof Error ? e.message : "failed");
      status = 500;
    }
  }
  return new Response(null, { status });
}

/** A finished Checkout: a report's card setup is recorded (UNI-360); any other Checkout is taken with 204. */
async function checkoutCompleted(signed: Stripe.Event): Promise<Response> {
  const sessionId = reportSetupSession(signed.data.object);
  if (!sessionId) return new Response(null, { status: 204 });
  const seams = liveCheckoutCards();
  if (!seams) {
    console.error("[stripe-webhook] the database or Stripe key is not set");
    return new Response(null, { status: 503 });
  }
  try {
    const outcome = await recordCheckoutCard(sessionId, new Date(signed.created * 1000), seams);
    if (outcome === "unknown") {
      console.error("[stripe-webhook] card record did not finish; Stripe sends it again", signed.id, sessionId);
      return new Response(null, { status: 500 });
    }
    if (outcome === "missing") console.warn("[stripe-webhook] no card row for the checkout", signed.id, sessionId);
    if (outcome === "unavailable") console.warn("[stripe-webhook] the family or child is being deleted; card not recorded", signed.id, sessionId);
    if (outcome === "refused") console.warn("[stripe-webhook] card saved for a plan the report no longer offers", signed.id, sessionId);
    return new Response(null, { status: 204 });
  } catch (e) {
    console.error("[stripe-webhook] checkout read failed; Stripe sends it again", signed.id, e instanceof Error ? e.message : "failed");
    return new Response(null, { status: 500 });
  }
}
