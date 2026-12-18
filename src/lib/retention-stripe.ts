import "server-only";
import type Stripe from "stripe";
import type { BookingLink, CustomerPayments, SubscriptionFact } from "@/lib/assessment";

type Options = () => Stripe.RequestOptions;

const SUBSCRIPTION_PAGES = 10;

const customerOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : value?.id ?? null);

async function subscriptionsOf(s: Stripe, customer: string, options: Options): Promise<SubscriptionFact[]> {
  const facts: SubscriptionFact[] = [];
  let after: string | undefined;
  for (let page = 0; page < SUBSCRIPTION_PAGES; page++) {
    const list = await s.subscriptions.list({ customer, status: "all", limit: 100, starting_after: after }, options());
    if (typeof list.has_more !== "boolean") throw new Error("Subscription pagination unreadable");
    for (const sub of list.data) {
      if (customerOf(sub.customer) !== customer) throw new Error("Subscription scope changed");
      facts.push({ status: sub.status, endedAt: typeof sub.ended_at === "number" ? new Date(sub.ended_at * 1000).toISOString() : null });
    }
    if (list.has_more === false) return facts;
    const next = list.data.at(-1)?.id;
    if (!next || next === after) throw new Error("Subscription pagination did not advance");
    after = next;
  }
  throw new Error("Too many subscriptions");
}

export async function readCustomerPayments(s: Stripe, customer: string, options: Options): Promise<CustomerPayments> {
  const [complete, methods, subscriptions] = await Promise.allSettled([
    (async () => s.checkout.sessions.list({ customer, status: "complete", limit: 1 }, options()))(),
    (async () => s.paymentMethods.list({ customer, limit: 1 }, options()))(),
    subscriptionsOf(s, customer, options),
  ]);
  if (complete.status === "rejected" || methods.status === "rejected" || subscriptions.status === "rejected") throw new Error("Payment read failed");
  if (complete.value.data.some((r) => customerOf(r.customer) !== customer) || methods.value.data.some((r) => customerOf(r.customer) !== customer)) {
    throw new Error("Payment scope changed");
  }
  return { savedCard: complete.value.data.length > 0 || methods.value.data.length > 0, subscriptions: subscriptions.value };
}

export async function readBookingCustomers(s: Stripe, booking: BookingLink, options: Options): Promise<string[]> {
  if (!booking.email || !booking.ref) throw Error("Booking link unavailable");
  const customers = new Set<string>();
  const seen = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const list = await s.customers.list({ email: booking.email, limit: 100, starting_after: after }, options());
    if (typeof list.has_more !== "boolean") throw Error("Customer pagination unreadable");
    for (const customer of list.data) {
      if (!customer.id || seen.has(customer.id) || customer.email?.toLowerCase() !== booking.email.toLowerCase()) throw Error("Booking customer scope changed");
      seen.add(customer.id);
      if (customer.metadata?.ref === booking.ref) customers.add(customer.id);
    }
    if (!list.has_more) {
      if (!customers.size) throw Error("Booking customer unresolved");
      return [...customers];
    }
    const next = list.data.at(-1)?.id;
    if (!next || next === after) throw Error("Customer pagination did not advance");
    after = next;
  }
  throw Error("Too many booking customers");
}

export async function verifyRetentionKey(s: Stripe): Promise<void> {
  const options = { timeout: 30_000, maxNetworkRetries: 0 };
  const [sessions, subscriptions] = await Promise.allSettled([
    (async () => s.checkout.sessions.list({ status: "open", limit: 1 }, options))(),
    (async () => s.subscriptions.list({ status: "all", limit: 1 }, options))(),
  ]);
  if (sessions.status === "rejected" || subscriptions.status === "rejected") throw Error("Worker provider unavailable");
  if ([...sessions.value.data, ...subscriptions.value.data].some((r) => r.livemode !== true)) throw Error("Worker provider mode unavailable");
}
