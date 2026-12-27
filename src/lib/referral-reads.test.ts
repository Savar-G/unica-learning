import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferralStore } from "@/lib/referrals";
import { memoryReferrals } from "@/lib/referrals-memory";

const f = vi.hoisted(() => ({ store: null as ReferralStore | null, client: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/stripe", () => ({ stripe: () => f.client, stripeWithin: () => f.client }));
vi.mock("@/lib/referral-store", () => ({ referralStore: () => f.store }));
vi.mock("@/lib/referral-email", () => ({ sendReferralRewards: async () => 0 }));
vi.mock("@/lib/family-plan-offer-server", () => ({ familyKeepsFreeMonth: async () => false }));
vi.mock("@/lib/signup-discount-server", () => ({ signupDiscount: async () => null }));
import { handleReferralEvent, recoverReferralsNow } from "@/lib/referral-server";
import { READS_AT_ONCE } from "@/lib/referrals";

const READ_MS = 200, START = 1_800_000_000, MONTH = 30 * 86_400, KIDS = ["one", "two", "three"];
type Kind = "card" | "card, without a payment intent" | "outside Stripe" | "another product";

async function family(payments: number, kind: Kind = "card") {
  const memory = memoryReferrals(() => START * 1000), reads: string[] = [], flight = { now: 0, most: 0 }, refunded = new Set<number>(), old = kind === "card, without a payment intent";
  memory.addFamily("friend", "U-FRIEND1", ["friend"]);
  memory.addFamily("family", "U-FAMILY1", KIDS);
  await memory.store.command({ action: "apply", parent: "family", code: "U-FRIEND1" });
  f.store = memory.store;
  const page = (data: unknown[]) => ({ object: "list", data, has_more: false });
  const invoice = (n: number) => ({ id: `in_${n}`, object: "invoice", customer: `cus-${KIDS[n % 3]}`, livemode: false, status: "paid", subtotal: 7999, amount_paid: 7999, status_transitions: { paid_at: START + 60 + Math.floor(n / 3) * MONTH + n },
    billing_reason: n < 3 ? "subscription_create" : "subscription_cycle", discounts: [], parent: { subscription_details: { subscription: `sub_${KIDS[n % 3]}`, metadata: { start_key: `start-${KIDS[n % 3]}` } } } });
  const all = Array.from({ length: payments }, (_, n) => invoice(n)).reverse();
  const answer = (path: string, query: URLSearchParams) => {
    const [, , what, id, part] = path.split("/"), n = Number(id?.split("_")[1]);
    if (part === "lines") return page([{ id: `il_${n}`, pricing: { price_details: { price: "price_7999" } }, parent: { subscription_item_details: { proration: false } }, discounts: [] }]);
    const asked = query.toString().includes("amount_paid_off_stripe"), whole = (i: ReturnType<typeof invoice>) => ({ ...i, ...(asked && { amount_paid_off_stripe: kind === "outside Stripe" ? i.amount_paid : 0 }) });
    if (what === "invoices" && id) return whole(invoice(n));
    if (what === "invoices") {
      const mine = all.filter((i) => i.customer === query.get("customer")), from = mine.findIndex((i) => i.id === query.get("starting_after")) + 1;
      return { ...page(mine.slice(from, from + 100).map(whole)), has_more: mine.length > from + 100 };
    }
    if (what === "customers" && id) return { id, livemode: false, discount: null };
    if (what === "customers") return page([...KIDS, "friend"].map((k) => ({ id: `cus-${k}`, livemode: false, metadata: { parent_id: k === "friend" ? "friend" : "family" } })));
    const plan = (k: string) => ({ id: `sub_${k}`, livemode: false, customer: `cus-${k}`, status: "active", metadata: { start_key: `start-${k}` }, items: { has_more: false, data: [{ price: { product: "unica_math" } }] } });
    if (what === "subscriptions") return id ? plan(id.split("_")[1]) : page([plan(query.get("customer")!.split("-")[1])]);
    if (what === "prices") return { id, livemode: false, product: kind === "another product" ? "other" : "unica_math", recurring: { interval: "month", interval_count: 1 } };
    if (what === "invoice_payments") {
      if (kind === "outside Stripe") return page([]);
      const at = query.get("invoice") ?? query.get("payment[payment_intent]")!, k = at.split("_")[1];
      return page(Number(k) < payments ? [{ id: `inpay_${k}`, invoice: `in_${k}`, status: "paid", amount_paid: 7999, payment: old ? { type: "charge", charge: `ch_${k}` } : { type: "payment_intent", payment_intent: `pi_${k}` } }] : []);
    }
    if (what === "payment_intents") return { id, livemode: false, customer: `cus-${KIDS[n % 3]}`, status: "succeeded", amount_received: 7999, latest_charge: `ch_${n}` };
    if (what === "charges") return { id, object: "charge", livemode: false, customer: `cus-${KIDS[n % 3]}`, payment_intent: old ? null : `pi_${n}`, paid: true, status: "succeeded", captured: true, amount_captured: 7999, amount_refunded: refunded.has(n) ? 7999 : 0 };
    if (what === "disputes") return page([]);
    throw new Error(`Unexpected Stripe request ${path}`);
  };
  f.client = new Stripe("sk_test_reads", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input) => {
    const url = new URL(String(input));
    reads.push(url.pathname);
    flight.most = Math.max(flight.most, ++flight.now);
    await new Promise((resolve) => setTimeout(resolve, READ_MS));
    flight.now--;
    return Response.json(answer(url.pathname, url.searchParams));
  }) });
  const measure = async (run: () => Promise<unknown>) => {
    reads.length = 0;
    const began = Date.now();
    let ended = 0;
    const done = run().finally(() => { ended = Date.now(); });
    done.catch(() => {});
    while (!ended) await vi.advanceTimersByTimeAsync(READ_MS);
    const result = await done;
    return { reads: reads.length, seconds: (ended - began) / 1000, result };
  };
  const paid = (n: number) => measure(() => handleReferralEvent({ type: "invoice.paid", data: { object: { id: `in_${n}` } } } as Stripe.Event));
  const refund = (n: number) => { refunded.add(n); return measure(() => handleReferralEvent({ type: "charge.refunded", data: { object: { id: `ch_${n}`, object: "charge" } } } as Stripe.Event)); };
  const recover = () => measure(() => recoverReferralsNow(Date.now(), "https://unica.test", {} as never));
  return { memory, paid, refund, recover, flight, risks: () => memory.snapshot().rewards.map((r) => `${r.kind} ${r.risk}`).sort() };
}

beforeEach(() => { vi.stubEnv("STRIPE_REFERRAL_MODE", "test"); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("Stripe reads for a family with three children", () => {
  it.each([1, 25, 150])("handles a notice, a refund and the recovery run with %i payments well inside the limit", async (payments) => {
    const w = await family(payments), notice = await w.paid(payments - 1);
    expect(w.risks()).toEqual(["earned clear", "incoming clear"]);
    const recovery = await w.recover();
    expect(recovery.result).toMatchObject({ failed: 0 });
    const later = payments > 1 ? await w.refund(payments - 1) : null;
    expect(w.risks()).toEqual(["earned clear", "incoming clear"]);
    const refund = await w.refund(0);
    expect(w.risks()).toEqual(["earned revoke", "incoming revoke"]);
    if (process.env.MATRIX) console.log(payments, JSON.stringify({ notice, recovery, later, refund }));
    expect(notice.reads).toBeLessThanOrEqual(22);
    for (const { seconds } of [notice, recovery, refund, ...(later ? [later] : [])]) expect(seconds).toBeLessThan(20);
    expect(w.flight.most).toBeLessThanOrEqual(READS_AT_ONCE);
  });
  it("finds the refunded invoice of a charge without a payment intent", async () => {
    const w = await family(150, "card, without a payment intent");
    await w.paid(149);
    expect((await w.refund(0)).seconds).toBeLessThan(25);
    expect(w.risks()).toEqual(["earned revoke", "incoming revoke"]);
  });
  it("leaves a refund that belongs to no invoice alone", async () => {
    const w = await family(25);
    await w.paid(24);
    expect((await w.refund(900)).reads).toBe(2);
    expect(w.risks()).toEqual(["earned clear", "incoming clear"]);
  });
  it.each(["outside Stripe", "another product"] as const)("handles 150 payments made %s, where none can decide, well inside the limit", async (kind) => {
    const w = await family(150, kind), notice = await w.paid(149);
    const recovery = await w.recover();
    if (process.env.MATRIX) console.log(kind, JSON.stringify({ notice, recovery }));
    expect(recovery.result).toMatchObject({ failed: 0 });
    for (const { seconds } of [notice, recovery]) expect(seconds).toBeLessThan(20);
    expect(w.risks()).toEqual(["incoming clear"]);
    expect(w.flight.most).toBeLessThanOrEqual(READS_AT_ONCE);
  });
});
