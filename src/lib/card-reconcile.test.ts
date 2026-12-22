import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finishCardUpdate, type CardUpdates } from "@/lib/billing";
import { memoryBilling, type MemoryBillingChild, type MemorySubscription } from "@/lib/billing-memory";
import { stripeBillingProvider } from "@/lib/billing-server";
import { CARD_WATCH_MS, PLAN_ANSWER_MS, PLAN_KEY_MS, PLAN_RETRY_MS, checkCustomerCard, sweepCards, type CardCheckSeams } from "@/lib/card-reconcile";
import { memoryLedger, memoryTransport } from "@/lib/email-delivery-memory";
import { sendEmailOnce } from "@/lib/email-delivery";
import { resendTransport } from "@/lib/email-resend";
import { sendPlanStartAlert } from "@/lib/card-plan-alert";
import { endStuckPlanStart, startPlan } from "@/lib/stripe";
import { stripeCards } from "@/lib/stripe-subscriptions";

vi.mock("server-only", () => ({}));

const SENT = { status: "sent", emailId: "email-1" } as const;
const child: MemoryBillingChild = { parentId: "p1", childId: "c1", firstName: "Leah", card: { id: "card-1", customer: "cus_1", saved: true } };
const session = (id: string, created: number, method: string) => ({
  id, mode: "setup", status: "complete", created, customer: "cus_1", metadata: { source: "card_update", ref: "card-1" },
  setup_intent: { status: "succeeded", customer: "cus_1", payment_method: method },
});
const SESSIONS = { cs_test_a: session("cs_test_a", 100, "pm_a"), cs_test_b: session("cs_test_b", 200, "pm_b") };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const NOW = 5_000_000_000;

type StripeWrite = { kind: "customer" | "subscription"; card: string; subscription?: string } | { kind: "create"; card: string; key: string };

function stripeFake({ customerDefault = "pm_old", newestMethod, plans = [] as string[], lose, refuse, decline }: { customerDefault?: string | null; newestMethod?: string | null; plans?: string[]; lose?: (write: StripeWrite) => boolean; refuse?: (write: StripeWrite) => boolean; decline?: (write: StripeWrite) => boolean } = {}) {
  const state = { customerDefault, plans: Object.fromEntries(plans.map((id) => [id, { default: "pm_old", status: "active", startKey: null as string | null }])) };
  const events: { type: string; customer: string }[] = [];
  const log: StripeWrite[] = [];
  const out: (() => void)[] = [];
  const byKey = new Map<string, string>();
  const declined = new Set<string>();
  let count = 0;
  const makePlan = (card: string, key: string) => {
    const known = byKey.get(key);
    if (known) return known;
    const id = `sub_made_${++count}`;
    byKey.set(key, id);
    state.plans[id] = { default: card, status: "trialing", startKey: key };
    events.push({ type: "customer.subscription.created", customer: "cus_1" });
    return id;
  };
  const declineAnswer = (replayed: boolean) => new Response(JSON.stringify({ error: { type: "card_error", code: "card_declined", message: "Synthetic decline" } }), { status: 402, headers: { "Content-Type": "application/json", ...(replayed ? { "Idempotent-Replayed": "true" } : {}) } });
  const planBody = (id: string) => ({ id, status: state.plans[id].status, default_payment_method: state.plans[id].default, metadata: state.plans[id].startKey ? { start_key: state.plans[id].startKey } : {}, trial_end: 1_900_000_000 });
  const client = new Stripe("sk_test_synthetic", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = new URLSearchParams(String(init?.body ?? ""));
    const id = url.pathname.split("/").at(-1)!;
    if (url.pathname.startsWith("/v1/checkout/sessions/")) return json(SESSIONS[id as keyof typeof SESSIONS]);
    if (url.pathname === "/v1/prices") return Response.json({data:[{id:"price_7999",active:true,currency:"cad",product:"unica_math",unit_amount:7999,recurring:{interval:"month",interval_count:1,usage_type:"licensed"}}],has_more:false});
    if (url.pathname.startsWith("/v1/products/")) return json({ id: "unica_math" });
    if (method === "GET" && url.pathname === "/v1/subscriptions") return json({ object: "list", has_more: false, data: Object.keys(state.plans).map(planBody) });
    if (method === "GET" && url.pathname === "/v1/payment_methods") {
      return json({ object: "list", has_more: false, data: [newestMethod ?? state.customerDefault, "pm_allowed"].filter(id => id !== null).map(id => ({ id, type: "card" })) });
    }
    if (method === "GET" && url.pathname.startsWith("/v1/customers/")) return json({ id, invoice_settings: { default_payment_method: state.customerDefault && url.search.includes("expand") ? { id: state.customerDefault, type: "card" } : state.customerDefault } });
    if (method !== "POST") throw new Error(`Unexpected ${method} ${url.pathname}`);
    let write: StripeWrite;
    let land: () => Response;
    if (url.pathname.startsWith("/v1/customers/")) {
      const card = body.get("invoice_settings[default_payment_method]")!;
      write = { kind: "customer", card };
      land = () => { state.customerDefault = card; return json({ id }); };
    } else if (url.pathname === "/v1/subscriptions") {
      const card = body.get("default_payment_method")!;
      const key = new Headers(init?.headers).get("Idempotency-Key")!;
      write = { kind: "create", card, key };
      land = () => declined.has(key) ? declineAnswer(true) : json(planBody(makePlan(card, key)));
    } else if (url.pathname.startsWith("/v1/subscriptions/")) {
      const card = body.get("default_payment_method")!;
      write = { kind: "subscription", card, subscription: id };
      land = () => {
        state.plans[id].default = card;
        events.push({ type: "customer.subscription.updated", customer: "cus_1" });
        return json(planBody(id));
      };
    } else throw new Error(`Unexpected POST ${url.pathname}`);
    log.push(write);
    if (write.kind === "create" && declined.has(write.key)) return declineAnswer(true);
    if (decline?.(write)) {
      if (write.kind === "create") declined.add(write.key);
      return declineAnswer(false);
    }
    if (refuse?.(write)) return json({ error: { type: "invalid_request_error", message: "Synthetic refusal" } }, 400);
    if (lose?.(write)) {
      out.push(() => { land(); });
      throw new Error("Synthetic connection lost");
    }
    return land();
  }) });
  return {
    client, state, events, log,
    writes: () => log.filter((w) => w.kind !== "create").length,
    creates: () => log.filter((w) => w.kind === "create"),
    land: () => { for (const write of out.splice(0)) write(); },
    forgetKeys: () => { byKey.clear(); declined.clear(); },
  };
}

function family({ stripe = stripeFake(), children = [child], freeMonth = false }: { stripe?: ReturnType<typeof stripeFake>; children?: MemoryBillingChild[]; freeMonth?: boolean } = {}) {
  const b = memoryBilling({ children, freeMonth });
  const announced: string[] = [];
  const alerts: number[] = [];
  const seams: CardCheckSeams = {
    rows: b.store, stripe: stripeCards(stripe.client), canWrite: () => true,
    announcePlan: async (_row, start) => { announced.push(start.subscription!); return SENT; },
    planEmailClaim: async () => "sent",
    alertTeam: async (_row, start) => { alerts.push(start.generation); return SENT; },
  };
  const updates: CardUpdates = { store: b.store, provider: stripeBillingProvider(stripe.client) };
  const deliver = async () => {
    let delivered = 0;
    while (stripe.events.length > 0) {
      const event = stripe.events.shift()!;
      delivered++;
      await checkCustomerCard(event.customer, seams, Date.now());
      if (delivered > 20) throw new Error("The events never end");
    }
    return delivered;
  };
  const sweep = () => sweepCards(seams, { now: () => Date.now(), startBy: Date.now() + 25_000 });
  const start = (purpose: "initial" | "restart" = "initial") => startPlan(stripe.client, { purpose, cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, b.store);
  return { b, stripe, seams, updates, announced, alerts, deliver, sweep, start };
}
const dropEvents = (f: ReturnType<typeof family>) => f.stripe.events.splice(0);
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const row = (f: ReturnType<typeof family>) => f.b.updates.get("c1")!;
const record = (f: ReturnType<typeof family>) => f.b.planStarts.get("card-1")?.at(-1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("an older card's write lands late (the review's first case)", () => {
  const customerLandsLate = async () => {
    const f = family({ stripe: stripeFake({ plans: ["sub_1"], lose: (w) => w.kind === "customer" && w.card === "pm_a" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("unconfirmed");
    expect(row(f)).toMatchObject({ sessionId: "cs_test_a", needsRepair: true });
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(row(f)).toMatchObject({ sessionId: "cs_test_b", needsRepair: false });
    f.stripe.land();
    expect(f.stripe.state.customerDefault).toBe("pm_a");
    expect(f.stripe.state.plans.sub_1.default).toBe("pm_b");
    return f;
  };

  it("leaves no return able to bring the older card back, and neither address opened again says more", async () => {
    const f = await customerLandsLate();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("stale");
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("stale");
  });

  it("is corrected by the sweep, as the Customer's write raises no event we listen to", async () => {
    const f = await customerLandsLate();
    dropEvents(f);
    expect(await f.sweep()).toMatchObject({ checked: 1, corrected: 1, failed: 0 });
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(f.stripe.state.plans.sub_1.default).toBe("pm_b");
    expect(row(f)).toMatchObject({ needsRepair: false });
  });

  it("is corrected by the next subscription event too", async () => {
    const f = await customerLandsLate();
    dropEvents(f);
    f.stripe.events.push({ type: "customer.subscription.updated", customer: "cus_1" });
    await f.deliver();
    expect(f.stripe.state.customerDefault).toBe("pm_b");
  });

  const planLandsLate = async () => {
    const f = family({ stripe: stripeFake({ plans: ["sub_1"], lose: (w) => w.kind === "subscription" && w.card === "pm_a" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("unconfirmed");
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    dropEvents(f);
    f.stripe.land();
    expect(f.stripe.state.plans.sub_1.default).toBe("pm_a");
    return f;
  };

  it("is corrected by the webhook when the plan's write lands late, and the correction's own event changes nothing", async () => {
    const f = await planLandsLate();
    const before = f.stripe.writes();
    expect(await f.deliver()).toBe(2);
    expect(f.stripe.state.plans.sub_1.default).toBe("pm_b");
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(f.stripe.writes()).toBe(before + 1);
    expect(row(f)).toMatchObject({ needsRepair: false });
  });

  it("is corrected by the sweep when the event never arrives, and the next sweep writes nothing", async () => {
    const f = await planLandsLate();
    dropEvents(f);
    expect(await f.sweep()).toMatchObject({ corrected: 1, failed: 0 });
    expect(f.stripe.state.plans.sub_1.default).toBe("pm_b");
    const writes = f.stripe.writes();
    expect(await f.sweep()).toMatchObject({ checked: 1, corrected: 0, failed: 0 });
    expect(f.stripe.writes()).toBe(writes);
  });

  it("answers updated to a write that Stripe confirmed, and unconfirmed only to one whose outcome is unknown", async () => {
    const lost = family({ stripe: stripeFake({ lose: (w) => w.kind === "customer" }) });
    expect(await finishCardUpdate("p1", "cs_test_b", lost.updates)).toBe("unconfirmed");
    const refused = family({ stripe: stripeFake({ refuse: (w) => w.kind === "customer" }) });
    expect(await finishCardUpdate("p1", "cs_test_b", refused.updates)).toBe("failed");
    const fine = family();
    expect(await finishCardUpdate("p1", "cs_test_b", fine.updates)).toBe("updated");
  });
});

describe("a plan creation lands late (the review's second case)", () => {
  const creationLandsLate = async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    expect(record(f)).toMatchObject({ state: "open", generation: 1, card: "pm_old", key: expect.stringMatching(/^start-plan-card-1-/) });
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(row(f)).toMatchObject({ needsRepair: false });
    expect(record(f)).toMatchObject({ state: "open", card: "pm_old" });
    f.stripe.land();
    expect(Object.values(f.stripe.state.plans).map((p) => p.default)).toEqual(["pm_old"]);
    return f;
  };
  const plans = (f: ReturnType<typeof family>) => Object.values(f.stripe.state.plans);

  it("is resolved by the webhook: the plan moves to the newest card, the record ends and the parent hears once", async () => {
    const f = await creationLandsLate();
    later(PLAN_ANSWER_MS + 1);
    expect(await f.deliver()).toBe(2);
    expect(plans(f).map((p) => p.default)).toEqual(["pm_b"]);
    expect(row(f)).toMatchObject({ needsRepair: false });
    expect(record(f)).toMatchObject({ state: "started", subscription: "sub_made_1", email: "sent" });
    expect(f.announced).toEqual(["sub_made_1"]);
  });

  it("corrects the card at once, and leaves the record while the start may still be answering for itself", async () => {
    const f = await creationLandsLate();
    await f.deliver();
    expect(plans(f).map((p) => p.default)).toEqual(["pm_b"]);
    expect(record(f)?.state).toBe("open");
    expect(f.announced).toEqual([]);
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 0 });
    expect(record(f)?.state).toBe("started");
    expect(f.announced).toEqual(["sub_made_1"]);
  });

  it("is resolved by the sweep when the event never arrives", async () => {
    const f = await creationLandsLate();
    dropEvents(f);
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ corrected: 1, plans: 1, failed: 0 });
    expect(plans(f).map((p) => p.default)).toEqual(["pm_b"]);
    expect(record(f)?.state).toBe("started");
    expect(f.announced).toEqual(["sub_made_1"]);
  });

  it("writes the plan state for the plan gate when it closes the record, with no event at all (#plan-access)", async () => {
    const f = await creationLandsLate();
    dropEvents(f);
    const written: [string, string | null][] = [];
    f.seams.planStarted = async (card, start) => { written.push([card.cardId, start.subscription]); };
    expect(await f.sweep()).toMatchObject({ plans: 0 });
    expect(written).toEqual([]);
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 0 });
    expect(written).toEqual([["card-1", "sub_made_1"]]);
    await f.sweep();
    expect(written).toHaveLength(1);
  });

  it("a failed plan state write fails neither the record nor the email", async () => {
    const f = await creationLandsLate();
    dropEvents(f);
    f.seams.planStarted = async () => { throw new Error("Database down"); };
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 0 });
    expect(record(f)?.state).toBe("started");
    expect(f.announced).toEqual(["sub_made_1"]);
  });

  it("closes the record when the parent cannot be told yet, and a later sweep tells them", async () => {
    const f = await creationLandsLate();
    dropEvents(f);
    later(PLAN_ANSWER_MS + 1);
    f.seams.announcePlan = async () => { throw new Error("Email down"); };
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 1, emails: 0 });
    expect(record(f)).toMatchObject({ state: "started", email: "pending" });
    f.seams.announcePlan = async (_row, start) => { f.announced.push(start.subscription!); return SENT; };
    expect(await f.sweep()).toMatchObject({ plans: 0, failed: 0, emails: 0 });
    expect(f.announced).toEqual([]);
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ plans: 0, failed: 0, emails: 1 });
    expect(record(f)?.email).toBe("sent");
    expect(f.announced).toEqual(["sub_made_1"]);
  });

  it("before 24 hours: a sweep that finds nothing keeps the record, and a retry after a card change creates nothing on the old card", async () => {
    let lost = true;
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" && lost }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    const first = record(f)?.key;
    later(PLAN_RETRY_MS - 1000);
    expect(await f.sweep()).toMatchObject({ plans: 0, failed: 0 });
    expect(record(f)).toMatchObject({ key: first, state: "open" });
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    lost = false;
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(record(f)).toMatchObject({ key: first, state: "open" });
    f.stripe.land();
    expect((await f.start()).ok).toBe(true);
    expect(f.stripe.creates()).toHaveLength(1);
    expect(plans(f).map((p) => p.default)).toEqual(["pm_b"]);
    expect(record(f)).toMatchObject({ key: first, state: "started" });
    expect(await f.start()).toEqual({ ok: false, error: "already" });
  });

  it("an open immediate start with no acceptance does not charge a card a later update replaced", async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    record(f)!.trialEnd = null;
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(record(f)).toMatchObject({ state: "open", card: "pm_old" });
  });

  it("before 24 hours: a retry after the creation landed answers that plan's start and creates nothing, so the route can send the email", async () => {
    const f = await creationLandsLate();
    dropEvents(f);
    const answer = await f.start();
    expect(answer).toEqual({ ok: true, subscription: "sub_made_1", firstChargeAt: new Date(1_900_000_000_000).toISOString(), generation: 1, monthlyPrice: 79.99 });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(plans(f).map((p) => p.default)).toEqual(["pm_b"]);
    expect(record(f)?.state).toBe("started");
    expect(await f.start()).toEqual({ ok: false, error: "already" });
  });

  it("near the key's end: a press neither retries nor starts anew", async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_RETRY_MS);
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toHaveLength(1);
  });

  it("after 24 hours: the sweep finds the plan by listing, corrects it, and the admin cannot start a second one", async () => {
    const f = await creationLandsLate();
    dropEvents(f);
    f.stripe.forgetKeys();
    later(PLAN_KEY_MS + 1);
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 0 });
    expect(plans(f).map((p) => p.default)).toEqual(["pm_b"]);
    expect(record(f)?.state).toBe("started");
    expect(await f.start()).toEqual({ ok: false, error: "already" });
    expect(f.stripe.creates()).toHaveLength(1);
  });

  it("after 24 hours: a sweep that cannot read Stripe keeps the record", async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_KEY_MS + 1);
    f.seams.stripe = { ...f.seams.stripe, cardState: async () => { throw new Error("Stripe down"); } };
    expect(await f.sweep()).toMatchObject({ plans: 0, failed: 1 });
    expect(record(f)?.state).toBe("open");
    expect(f.alerts).toEqual([]);
    expect(row(f).needsRepair).toBe(true);
  });

  it("a creation Stripe refused closes the record, and the next press opens a new generation with a new key", async () => {
    let refuse = true;
    const f = family({ stripe: stripeFake({ refuse: (w) => w.kind === "create" && refuse }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    await expect(f.start()).rejects.toThrow("Synthetic refusal");
    expect(record(f)).toMatchObject({ generation: 1, state: "refused" });
    refuse = false;
    expect((await f.start()).ok).toBe(true);
    const [one, two] = f.stripe.creates();
    expect(one).not.toEqual(two);
    expect(plans(f)).toHaveLength(1);
    expect(record(f)).toMatchObject({ generation: 2, state: "started" });
  });

  it("a double click sends one key", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    const [one, two] = await Promise.all([f.start(), f.start()]);
    expect(plans(f)).toHaveLength(1);
    expect([one, two].filter((a) => a.ok).length).toBeGreaterThanOrEqual(1);
    expect([...new Set(f.stripe.creates().map((c) => (c as { key: string }).key))]).toHaveLength(1);
  });

  it("refuses a second running plan and keeps an unrelated open request unresolved", async () => {
    const f = family({ stripe: stripeFake({ plans: ["sub_live"] }) });
    expect(await f.start()).toEqual({ ok: false, error: "already" });
    expect(f.stripe.creates()).toEqual([]);
    await f.b.store.claimPlanStart("card-1", 1, "key-old", "pm_old", "press-1", { purpose: "initial", monthlyCents: 7999, notice: "2026-12-22" });
    expect(await f.start()).toEqual({ ok: false, error: "already" });
    expect(record(f)).toMatchObject({ state: "open", subscription: null });
  });

  it("keeps the original request open during normal recovery and alerts the team after 24 hours", async () => {
    const f = family({ stripe: stripeFake({ plans: ["sub_live"] }) });
    await f.b.store.claimPlanStart("card-1", 1, "key-old", "pm_old", "press-1", { purpose: "initial", monthlyCents: 7999, notice: "2026-12-22" });
    later(PLAN_ANSWER_MS + 1);
    expect(await checkCustomerCard("cus_1", f.seams, Date.now())).toMatchObject({ plan: "waiting", failure: null });
    expect(record(f)).toMatchObject({ state: "open", subscription: null });
    expect(f.alerts).toEqual([]);
    later(PLAN_KEY_MS);
    expect(await f.sweep()).toMatchObject({ needsTeam: 1, failed: 0 });
    expect(record(f)).toMatchObject({ state: "open", subscription: null });
    expect(f.alerts).toEqual([1]);
    expect(f.announced).toEqual([]);
    expect(f.stripe.creates()).toEqual([]);
  });
});

describe("two presses, and a record that stays", () => {
  const delayedPress = (f: ReturnType<typeof family>) => {
    let reached!: () => void;
    let go!: () => void;
    const atAdmission = new Promise<void>((r) => { reached = r; });
    const released = new Promise<void>((r) => { go = r; });
    const rows = { ...f.b.store, claimPlanStart: async (...args: Parameters<typeof f.b.store.claimPlanStart>) => { reached(); await released; return f.b.store.claimPlanStart(...args); } };
    const answer = startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, rows);
    return { answer, atAdmission, go };
  };

  it("the delayed second admission: B read an empty list, A created and finished, and B then creates nothing", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    const b = delayedPress(f);
    await b.atAdmission;
    expect(await f.start()).toMatchObject({ ok: true, subscription: "sub_made_1" });
    expect(record(f)).toMatchObject({ generation: 1, state: "started" });
    b.go();
    expect(await b.answer).toEqual({ ok: false, error: "already" });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(Object.keys(f.stripe.state.plans)).toEqual(["sub_made_1"]);
    expect(f.b.planStarts.get("card-1")).toHaveLength(1);
  });

  it("the delayed second admission while A's answer is lost: B gets A's key, so Stripe answers one plan", async () => {
    let lost = true;
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" && lost }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    const b = delayedPress(f);
    await b.atAdmission;
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    lost = false;
    f.stripe.land();
    later(PLAN_ANSWER_MS + 1);
    b.go();
    expect(await b.answer).toMatchObject({ ok: true, subscription: "sub_made_1" });
    const creates = f.stripe.creates();
    expect(creates).toHaveLength(2);
    expect(creates[1]).toEqual(creates[0]);
    expect(Object.keys(f.stripe.state.plans)).toEqual(["sub_made_1"]);
  });

  it("a finished record answers already, even when Stripe's list does not show its plan", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect((await f.start()).ok).toBe(true);
    const finished = { ...record(f) };
    delete f.stripe.state.plans.sub_made_1;
    expect(await f.start()).toEqual({ ok: false, error: "already" });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(record(f)).toEqual(finished);
  });

  it("opens a new generation only when the record's plan has really ended in Stripe", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect((await f.start()).ok).toBe(true);
    const first = record(f);
    for (const status of ["trialing", "active", "past_due", "unpaid", "paused", "incomplete"]) {
      f.stripe.state.plans.sub_made_1.status = status;
      expect(await f.start()).toEqual({ ok: false, error: "already" });
    }
    expect(f.stripe.creates()).toHaveLength(1);
    f.stripe.state.plans.sub_made_1.status = "canceled";
    expect(await f.start()).toEqual({ ok: false, error: "restart_required" });
    expect(await f.start("restart")).toMatchObject({ ok: true, subscription: "sub_made_2" });
    expect(record(f)).toMatchObject({ generation: 2, state: "started", subscription: "sub_made_2" });
    expect(record(f)?.key).not.toBe(first?.key);
    expect(f.b.planStarts.get("card-1")?.[0]).toEqual(first);
    expect(await f.start()).toEqual({ ok: false, error: "already" });
    expect(f.stripe.creates()).toHaveLength(2);
  });

  it("one generation holds one key: a second admission gets the first key and card, and a stale generation opens nothing", async () => {
    const f = family();
    const terms = { purpose: "initial", monthlyCents: 7999, notice: "2026-12-22" } as const;
    const { claim, ...first } = await f.b.store.claimPlanStart("card-1", 1, "key-a", "pm_a", "press-1", terms);
    expect(claim).toBe("held");
    expect(await f.b.store.claimPlanStart("card-1", 1, "key-b", "pm_b", "press-2", terms)).toMatchObject({ key: "key-a", card: "pm_a", generation: 1, claim: "busy" });
    expect(await f.b.store.claimPlanStart("card-1", 2, "key-c", "pm_c", "press-3", terms)).toEqual({ ...first, claim: "busy" });
    await f.b.store.finishPlanStart("card-1", 1, { state: "started", subscription: "sub_1", firstCharge: null, email: false });
    expect(await f.b.store.claimPlanStart("card-1", 1, "key-d", "pm_d", "press-4", terms)).toMatchObject({ key: "key-a", state: "started", claim: "busy" });
    expect(f.b.planStarts.get("card-1")).toHaveLength(1);
  });
});

describe("a request settles only the start it claimed", () => {
  const paused = (f: ReturnType<typeof family>, terms: Partial<Parameters<typeof startPlan>[1]> = {}) => {
    let reached!: () => void, go!: () => void;
    const read = new Promise<void>((r) => { reached = r; }), released = new Promise<void>((r) => { go = r; });
    let first = true;
    const rows = { ...f.b.store, cardRow: async (id: string) => {
      const found = await f.b.store.cardRow(id);
      if (first) { first = false; reached(); await released; }
      return found;
    } };
    return { answer: startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true, ...terms }, undefined, rows), read, go };
  };
  const keys = (f: ReturnType<typeof family>) => new Set(f.stripe.creates().map((c) => (c as { key: string }).key)).size;
  const made = (f: ReturnType<typeof family>) => Object.keys(f.stripe.state.plans);

  it.each([
    ["promised a free month that is gone", { expect: { monthlyCents: 7999, free: true } }],
    ["quoted a lower price", { expect: { monthlyCents: 5999, free: false } }],
  ])("a delayed request %s cannot refuse the start another request sent", async (_, terms) => {
    let lost = true;
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" && lost }) });
    const one = paused(f, terms);
    await one.read;
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_ANSWER_MS + 1);
    one.go();
    expect(await one.answer).toEqual({ ok: false, error: "unconfirmed" });
    expect(record(f)).toMatchObject({ generation: 1, state: "open" });
    lost = false;
    later(PLAN_ANSWER_MS + 1);
    expect(await f.start()).toMatchObject({ ok: true, generation: 1 });
    f.stripe.land();
    expect([keys(f), made(f)]).toEqual([1, ["sub_made_1"]]);
  });

  it("a request that sends another's start again closes it once the card is declined, and the first request can then create nothing", async () => {
    let press = 1;
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" && press === 1, decline: (w) => w.kind === "create" && press === 2 }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_ANSWER_MS + 1);
    press = 2;
    expect(await f.start()).toEqual({ ok: false, error: "payment_refused" });
    expect(record(f)).toMatchObject({ generation: 1, state: "refused" });
    f.stripe.land();
    expect(made(f)).toEqual([]);
    press = 3;
    expect(await f.start()).toMatchObject({ ok: true, generation: 2 });
    expect(made(f)).toEqual(["sub_made_1"]);
  });

  it("a request that sends another's start again never closes it on an answer Stripe does not keep, so a late first answer cannot become a second plan", async () => {
    let press = 1;
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" && press === 1, refuse: (w) => w.kind === "create" && press === 2 }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_ANSWER_MS + 1);
    press = 2;
    await expect(f.start()).rejects.toThrow("Synthetic refusal");
    expect(record(f)).toMatchObject({ generation: 1, state: "open" });
    f.stripe.land();
    press = 3;
    later(PLAN_ANSWER_MS + 1);
    expect(await f.start()).toMatchObject({ ok: true, subscription: "sub_made_1", generation: 1 });
    expect([keys(f), made(f)]).toEqual([1, ["sub_made_1"]]);
  });

  it("a request that stalls before it sends anything loses its start to the next one and then sends nothing", async () => {
    const f = family();
    let reached!: () => void, go!: () => void;
    const claimed = new Promise<void>((r) => { reached = r; }), released = new Promise<void>((r) => { go = r; });
    const rows = { ...f.b.store, sendPlanStart: async (...args: Parameters<typeof f.b.store.sendPlanStart>) => { reached(); await released; return f.b.store.sendPlanStart(...args); } };
    const one = startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, rows);
    await claimed;
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_ANSWER_MS + 1);
    expect(await f.start()).toMatchObject({ ok: true, generation: 2 });
    go();
    expect(await one).toEqual({ ok: false, error: "unconfirmed" });
    expect([f.stripe.creates().length, made(f)]).toEqual([1, ["sub_made_1"]]);
    expect(f.b.planStarts.get("card-1")?.map((s) => s.state)).toEqual(["refused", "started"]);
  });

  it.each(["made a plan", "made none", "cannot be read"])("a retry that would send a shorter free month asks Stripe first: the earlier request %s", async (answer) => {
    let press = 1;
    const f = family({ freeMonth: true, stripe: stripeFake({ lose: (w) => w.kind === "create" && press === 1 }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(10 * 3_600_000);
    press = 2;
    const rows = { ...f.b.store, sendPlanStart: async (...args: Parameters<typeof f.b.store.sendPlanStart>) => {
      const sent = await f.b.store.sendPlanStart(...args);
      if (answer === "made a plan") f.stripe.land();
      if (answer === "cannot be read") vi.spyOn(f.stripe.client.subscriptions, "list").mockImplementationOnce(() => { throw new Error("Synthetic read failure"); });
      return sent;
    } };
    const again = startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, rows);
    if (answer === "cannot be read") await expect(again).rejects.toThrow("Synthetic read failure");
    else expect(await again).toMatchObject(answer === "made a plan" ? { ok: true, subscription: "sub_made_1", generation: 1 } : { ok: false, error: "offer_changed" });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(record(f)).toMatchObject({ generation: 1, state: { "made a plan": "started", "made none": "refused", "cannot be read": "open" }[answer] });
    if (answer !== "made none") return;
    expect(await f.start()).toMatchObject({ ok: true, generation: 2 });
    expect(Date.parse(record(f)!.trialEnd!) - Date.now()).toBe(30 * 86_400_000);
  });

  it("a failure before anything was sent leaves no start behind", async () => {
    const f = family();
    const list = vi.spyOn(f.stripe.client.prices, "list").mockRejectedValueOnce(new Error("Synthetic price failure"));
    await expect(f.start()).rejects.toThrow("Synthetic price failure");
    list.mockRestore();
    expect(record(f)).toMatchObject({ generation: 1, state: "refused" });
    expect(await f.start()).toMatchObject({ ok: true, generation: 2 });
    expect(made(f)).toEqual(["sub_made_1"]);
  });
});

describe("the agreement a start is made with", () => {
  const params = { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true };

  it("sends nothing without the parent's agreement, and starts once the parent agreed", async () => {
    const f = family();
    f.b.family.agreed = false;
    expect(await f.start()).toEqual({ ok: false, error: "not_agreed" });
    expect([f.stripe.creates(), record(f)]).toEqual([[], undefined]);
    f.b.family.agreed = true;
    expect(await f.start()).toMatchObject({ ok: true, generation: 1 });
  });

  it("never sends a start again under another notice, and still records its plan when it lands", async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    const earlier = { ...f.b.store, claimPlanStart: (...[id, generation, key, card, claim, terms]: Parameters<typeof f.b.store.claimPlanStart>) =>
      f.b.store.claimPlanStart(id, generation, key, card, claim, { ...terms, notice: "2026-12-01" }) };
    expect(await startPlan(f.stripe.client, params, undefined, earlier)).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_ANSWER_MS + 1);
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toHaveLength(1);
    f.stripe.land();
    expect(await f.start()).toMatchObject({ ok: true, subscription: "sub_made_1", generation: 1 });
  });

  it.each(["Could not find the function public.claim_agreed_plan_start", "fetch failed"])("charges nothing when the agreement cannot be saved: %s", async (message) => {
    const f = family(), log = vi.spyOn(console, "error").mockImplementation(() => {});
    f.b.fail.admit = new Error(message);
    expect(await f.start()).toEqual({ ok: false, error: "not_saved" });
    expect([f.stripe.creates(), record(f)]).toEqual([[], undefined]);
    log.mockRestore();
  });
});

describe("saying that nothing was charged", () => {
  const down = new Error("fetch failed");
  const lost = async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_ANSWER_MS + 1);
    return f;
  };
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { log = vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => log.mockRestore());

  it("never happens after a lost Stripe answer, also when the next claim fails, and the plan still settles", async () => {
    const f = await lost();
    f.b.fail.admit = down;
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    delete f.b.fail.admit;
    f.stripe.land();
    expect(await f.start()).toMatchObject({ ok: true, subscription: "sub_made_1" });
  });

  it("never happens when the parent has not agreed but an earlier start may be at Stripe", async () => {
    const f = await lost();
    f.b.fail.admit = new Error("plan_start_not_agreed");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
  });

  it.each(["fetch failed", "plan_start_not_agreed", "plan_start_free_month"])("never happens when another press started a plan while this claim failed: %s", async (message) => {
    const f = family();
    const rows = { ...f.b.store, claimPlanStart: async () => { expect(await f.start()).toMatchObject({ ok: true }); throw new Error(message); } };
    expect(await startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, rows)).toEqual({ ok: false, error: "unconfirmed" });
  });

  it("never happens when the record cannot be read again", async () => {
    const f = family();
    let reads = 0;
    const rows = { ...f.b.store, cardRow: async (id: string) => { if (reads++) throw down; return f.b.store.cardRow(id); }, claimPlanStart: async () => { throw down; } };
    expect(await startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, rows)).toEqual({ ok: false, error: "unconfirmed" });
  });
});

describe("a creation that may land after 24 hours", () => {
  const stuck = async () => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    dropEvents(f);
    return f;
  };
  const end = (f: ReturnType<typeof family>, generation = 1) => endStuckPlanStart(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", generation, admin: "admin-1" }, f.b.store);

  it("stays open past 24 hours, alerts the team once, and a press answers that it needs the team", async () => {
    const f = await stuck();
    later(PLAN_KEY_MS - 1000);
    expect(await f.sweep()).toMatchObject({ plans: 0, needsTeam: 0 });
    expect(f.alerts).toEqual([]);
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(2000);
    expect(await f.sweep()).toMatchObject({ plans: 0, needsTeam: 1, failed: 0 });
    expect(f.alerts).toEqual([1]);
    expect(record(f)?.state).toBe("open");
    expect(await f.start()).toEqual({ ok: false, error: "needs_team" });
    expect(f.stripe.creates()).toHaveLength(1);
    later(30 * PLAN_KEY_MS);
    expect((await f.sweep()).due).toBe(1);
    expect(await f.start()).toEqual({ ok: false, error: "needs_team" });
    expect(record(f)?.state).toBe("open");
  });

  it("a create that lands after the record is 24 hours old resolves as usual, and no second plan can start", async () => {
    const f = await stuck();
    later(PLAN_KEY_MS + 1);
    expect(await f.sweep()).toMatchObject({ needsTeam: 1 });
    expect(await f.start()).toEqual({ ok: false, error: "needs_team" });
    f.stripe.forgetKeys();
    f.stripe.land();
    dropEvents(f);
    later(3 * PLAN_KEY_MS);
    expect(await f.sweep()).toMatchObject({ plans: 1, needsTeam: 0, failed: 0 });
    expect(record(f)).toMatchObject({ generation: 1, state: "started", subscription: "sub_made_1", email: "sent" });
    expect(f.announced).toEqual(["sub_made_1"]);
    expect(await f.start()).toEqual({ ok: false, error: "already" });
    expect(f.stripe.creates()).toHaveLength(1);
    expect(Object.keys(f.stripe.state.plans)).toEqual(["sub_made_1"]);
  });

  it("a press finds a create that landed late, and answers that plan", async () => {
    const f = await stuck();
    later(PLAN_KEY_MS + 1);
    f.stripe.forgetKeys();
    f.stripe.land();
    expect(await f.start()).toMatchObject({ ok: true, subscription: "sub_made_1" });
    expect(record(f)?.state).toBe("started");
    expect(f.stripe.creates()).toHaveLength(1);
  });

  it("only an admin's press closes it, and the next press then starts one plan with a new key", async () => {
    const f = await stuck();
    const firstKey = record(f)?.key;
    expect(await end(f)).toEqual({ ok: false, error: "too_soon" });
    later(PLAN_KEY_MS + 1);
    expect(await end(f, 2)).toEqual({ ok: false, error: "changed" });
    expect(record(f)?.state).toBe("open");
    expect(await end(f)).toEqual({ ok: true });
    expect(record(f)).toMatchObject({ generation: 1, state: "team_ended" });
    expect(f.b.endedBy.get("card-1:1")).toBe("admin-1");
    expect(await end(f)).toEqual({ ok: false, error: "changed" });
    expect(await f.b.store.refusePlanStart("card-1", 1, f.b.claims.get("card-1:1")!.holder)).toBe(false);
    expect(record(f)?.state).toBe("team_ended");
    expect(await f.sweep()).toMatchObject({ needsTeam: 0 });
    expect(f.alerts).toEqual([]);
    expect(firstKey).toBe(record(f)?.key);
  });

  it("the admin's press reads Stripe first: a plan it finds closes the record as started, and nothing else closes it on a failed read", async () => {
    const f = await stuck();
    later(PLAN_KEY_MS + 1);
    f.stripe.forgetKeys();
    f.stripe.land();
    expect(await end(f)).toEqual({ ok: false, error: "landed" });
    expect(record(f)).toMatchObject({ state: "started", email: "pending" });

    const down = await stuck();
    later(PLAN_KEY_MS + 1);
    const read = vi.spyOn(down.stripe.client.subscriptions, "list").mockRejectedValue(new Error("Stripe down"));
    await expect(end(down)).rejects.toThrow("Stripe down");
    read.mockRestore();
    expect(record(down)?.state).toBe("open");
  });

  it("after team closure the next press starts one plan", async () => {
    let lost = true;
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" && lost }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    later(PLAN_KEY_MS + 1);
    expect(await end(f)).toEqual({ ok: true });
    lost = false;
    expect(record(f)).toMatchObject({ generation: 1, state: "team_ended" });
    expect(await f.start()).toMatchObject({ ok: true, generation: 2 });
    expect([f.stripe.creates().length, Object.keys(f.stripe.state.plans)]).toEqual([2, ["sub_made_1"]]);
  });

  it("the team's alert goes through the delivery module once: a refused send goes again, and an unknown one does not", async () => {
    const f = await stuck();
    later(PLAN_KEY_MS + 1);
    const mail = memoryTransport();
    f.seams.alertTeam = (row, start) => sendPlanStartAlert(f.b.store, row, start, { to: "team@example.test", origin: "https://example.test", transport: mail.transport });
    mail.answerNext("refuse");
    expect(await f.sweep()).toMatchObject({ needsTeam: 0, failed: 1 });
    expect(record(f)?.alert).toBeNull();
    expect(await f.sweep()).toMatchObject({ needsTeam: 1, failed: 0 });
    expect(mail.delivered).toHaveLength(1);
    expect(mail.delivered[0]).toMatchObject({ to: "team@example.test", subject: "A plan start needs the team" });
    expect(mail.delivered[0].text).toContain("card-1");
    expect(record(f)?.alert).toBe("sent");
    await f.sweep();
    expect(mail.delivered).toHaveLength(1);

    const g = await stuck();
    later(PLAN_KEY_MS + 1);
    const lost = memoryTransport();
    g.seams.alertTeam = (row, start) => sendPlanStartAlert(g.b.store, row, start, { to: "team@example.test", origin: "https://example.test", transport: lost.transport });
    lost.answerNext("lose_answer");
    await g.sweep();
    expect(record(g)?.alert).toBe("unknown");
    await g.sweep();
    expect(lost.delivered).toHaveLength(1);
  });
});

describe("the confirmation email's own state", () => {
  const landed = async (answer: () => Response | Promise<Response>) => {
    const f = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
    f.stripe.land();
    dropEvents(f);
    later(PLAN_ANSWER_MS + 1);
    const memory = memoryLedger<string>();
    const ledger = memory.ledger;
    const requests = vi.fn(async () => answer());
    const transport = resendTransport({ fetch: requests });
    f.seams.announcePlan = (_row, start) => sendEmailOnce(ledger, `plan-start-${start.subscription}`, { sender: { to: "parent" }, to: "parent@example.test", subject: "Free month", text: "Started" }, { transport });
    f.seams.planEmailClaim = async () => {
      const state = memory.entry("plan-start-sub_made_1")?.state;
      return state === "sent" ? "sent" : state === "unknown" ? "unknown" : "pending";
    };
    return { f, requests, ledger };
  };

  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Unica Learning <contact@unicalearning.com>");
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("a definite refusal (HTTP 429) keeps the email pending while the record is closed, and the next sweep sends it", async () => {
    let status = 429;
    const { f, requests } = await landed(() => status === 429 ? new Response("rate limited", { status: 429 }) : Response.json({ id: "email-1" }));
    expect(await f.sweep()).toMatchObject({ plans: 1, emails: 0, failed: 1 });
    expect(record(f)).toMatchObject({ state: "started", email: "pending" });
    later(CARD_WATCH_MS + 1);
    await f.b.store.settleCard("card-1", "cs_test_a", true);
    status = 200;
    expect(await f.sweep()).toMatchObject({ due: 1, emails: 1, failed: 0 });
    expect(record(f)?.email).toBe("sent");
    expect(requests).toHaveBeenCalledTimes(2);
    expect((await f.sweep()).due).toBe(0);
  });

  it("an unknown outcome (HTTP 500) is final: nothing sends it again, and the row is no longer due for it", async () => {
    const { f, requests } = await landed(() => new Response("boom", { status: 500 }));
    expect(await f.sweep()).toMatchObject({ plans: 1, emails: 1, failed: 0 });
    expect(record(f)?.email).toBe("unknown");
    later(CARD_WATCH_MS + 1);
    await f.b.store.settleCard("card-1", "cs_test_a", true);
    expect((await f.sweep()).due).toBe(0);
    expect(requests).toHaveBeenCalledTimes(1);
  });

  it("a busy send stays pending while another run holds the claim, and takes the claim's outcome when it has one", async () => {
    const { f, requests, ledger } = await landed(() => Response.json({ id: "email-1" }));
    const handle = await ledger.claim("plan-start-sub_made_1", {});
    expect(await f.sweep()).toMatchObject({ plans: 1, emails: 0, failed: 0 });
    expect(record(f)?.email).toBe("pending");
    expect(requests).not.toHaveBeenCalled();
    await ledger.sent(handle!, "email-other");
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ emails: 1 });
    expect(record(f)?.email).toBe("sent");
    expect(requests).not.toHaveBeenCalled();
  });

  it("a claim that fails sends nothing and stays pending", async () => {
    const { f, requests, ledger } = await landed(() => Response.json({ id: "email-1" }));
    const claim = vi.spyOn(ledger, "claim").mockRejectedValueOnce(new Error("Database down"));
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 1 });
    claim.mockRestore();
    expect(record(f)?.email).toBe("pending");
    expect(requests).not.toHaveBeenCalled();
  });

  it("no email starts when `canWrite` says no, and it stays pending", async () => {
    const { f, requests } = await landed(() => Response.json({ id: "email-1" }));
    await f.b.store.finishPlanStart("card-1", 1, { state: "started", subscription: "sub_made_1", firstCharge: new Date(1_900_000_000_000).toISOString(), email: true });
    later(PLAN_ANSWER_MS + 1);
    f.seams.canWrite = () => false;
    await f.sweep();
    expect(record(f)?.email).toBe("pending");
    expect(requests).not.toHaveBeenCalled();
  });

  it("a press's own close waits for the route's email, and a plan already over asks for no email", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    expect((await f.start()).ok).toBe(true);
    expect(record(f)?.email).toBe("pending");
    expect(await f.sweep()).toMatchObject({ emails: 0 });
    expect(f.announced).toEqual([]);
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ emails: 1 });
    expect(f.announced).toHaveLength(1);

    const over = family({ stripe: stripeFake({ lose: (w) => w.kind === "create" }) });
    expect(await finishCardUpdate("p1", "cs_test_a", over.updates)).toBe("updated");
    await over.start();
    over.stripe.land();
    over.stripe.state.plans.sub_made_1.status = "canceled";
    later(PLAN_ANSWER_MS + 1);
    expect(await over.sweep()).toMatchObject({ plans: 1, emails: 0 });
    expect(record(over)).toMatchObject({ state: "started", email: "none" });
    expect(over.announced).toEqual([]);
  });
});

describe("a plan start with the row", () => {
  it("corrects a card that arrives during the start", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_a", f.updates)).toBe("updated");
    const real = f.b.store.claimPlanStart;
    f.b.store.claimPlanStart = async (...args) => {
      const held = await real(...args);
      expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
      return held;
    };
    expect((await f.start()).ok).toBe(true);
    expect(f.stripe.creates()[0]).toMatchObject({ card: "pm_a" });
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(Object.values(f.stripe.state.plans).map((p) => p.default)).toEqual(["pm_b"]);
  });

  it("charges the row's newest card, even when the Customer's default says another", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    f.stripe.state.customerDefault = "pm_other";
    expect((await f.start()).ok).toBe(true);
    expect(f.stripe.creates()[0]).toMatchObject({ card: "pm_b" });
    expect(f.stripe.state.customerDefault).toBe("pm_b");
  });

  it("repairs a running plan on the 'already' answer", async () => {
    const fixed = family({ stripe: stripeFake({ plans: ["sub_live"] }) });
    expect(await finishCardUpdate("p1", "cs_test_b", fixed.updates)).toBe("updated");
    fixed.stripe.state.plans.sub_live.default = "pm_stray";
    expect(await fixed.start()).toEqual({ ok: false, error: "already" });
    expect(fixed.stripe.state.plans.sub_live.default).toBe("pm_b");
  });

  it("still answers that the plan started when the row cannot be told", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    f.b.fail.settle = new Error("Database down");
    f.b.fail.finish = new Error("Database down");
    expect((await f.start()).ok).toBe(true);
    delete f.b.fail.settle;
    delete f.b.fail.finish;
    expect(record(f)?.state).toBe("open");
    dropEvents(f);
    later(PLAN_ANSWER_MS + 1);
    expect(await f.sweep()).toMatchObject({ plans: 1, failed: 0 });
    expect(record(f)?.state).toBe("started");
  });

  it("starts no plan without the row's store, or for a card setup that does not exist", async () => {
    const f = family({ children: [] });
    await expect(startPlan(f.stripe.client, { cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true }, undefined, null)).rejects.toThrow("No card rows");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await f.start()).toEqual({ ok: false, error: "not_saved" });
    log.mockRestore();
    expect(f.stripe.creates()).toEqual([]);
  });
});

describe("the webhook's part", () => {
  it("changes nothing for a customer with no row, and asks Stripe nothing", async () => {
    const f = family();
    const read = vi.fn(f.seams.stripe.cardState);
    f.seams.stripe = { ...f.seams.stripe, cardState: read };
    expect(await checkCustomerCard("cus_1", f.seams)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(f.stripe.writes()).toBe(0);
  });

  it("leaves a row with no card alone, as it has no truth to enforce", async () => {
    const f = family({ stripe: stripeFake({ plans: ["sub_1"] }) });
    await f.b.store.claimPlanStart("card-1", 1, "key-1", "pm_old", "press-1", { purpose: "initial", monthlyCents: 7999, notice: "2026-12-22" });
    expect(await f.b.store.refusePlanStart("card-1", 1, "press-1")).toBe(true);
    expect(await checkCustomerCard("cus_1", f.seams)).toMatchObject({ wrote: 0, plan: "none", failure: null });
    expect(f.stripe.writes()).toBe(0);
  });

  it("flags the row and reports the failure when Stripe fails, so the sweep comes back past the 7 days", async () => {
    const f = family({ stripe: stripeFake({ plans: ["sub_1"] }) });
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    f.stripe.state.plans.sub_1.default = "pm_stray";
    f.seams.stripe = { ...f.seams.stripe, setSubscriptionCard: async () => { throw new Error("Stripe down"); } };
    expect((await checkCustomerCard("cus_1", f.seams))?.failure).toBeTruthy();
    expect(row(f).needsRepair).toBe(true);
    later(CARD_WATCH_MS + 1);
    f.seams.stripe = stripeCards(f.stripe.client);
    expect(await f.sweep()).toMatchObject({ corrected: 1, failed: 0 });
    expect(row(f).needsRepair).toBe(false);
    expect(f.stripe.state.plans.sub_1.default).toBe("pm_b");
  });

  it("throws when the row cannot be read, so Stripe sends the event again", async () => {
    const f = family();
    f.b.fail.rows = new Error("Database down");
    await expect(checkCustomerCard("cus_1", f.seams)).rejects.toThrow("Database down");
  });
});

describe("the sweep", () => {
  const two: MemoryBillingChild[] = [child, { parentId: "p1", childId: "c2", firstName: "Omar", card: { id: "card-2", customer: "cus_2", saved: true } }];
  const recorded = async (f: ReturnType<typeof family>) => {
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_1", created: 1, paymentMethod: "pm_1" });
    await f.b.store.recordCard("card-2", { parentId: "p1", session: "cs_2", created: 1, paymentMethod: "pm_2" });
  };

  it("clears the flag only after a read confirms the state", async () => {
    const f = family();
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_1", created: 1, paymentMethod: "pm_b" });
    const real = f.seams.stripe.setCustomerCard;
    f.seams.stripe = { ...f.seams.stripe, setCustomerCard: async (customer, card) => { await real(customer, card); f.stripe.state.customerDefault = "pm_stray"; } };
    expect(await f.sweep()).toMatchObject({ corrected: 1, failed: 0 });
    expect(row(f).needsRepair).toBe(true);
    f.seams.stripe = stripeCards(f.stripe.client);
    expect(await f.sweep()).toMatchObject({ corrected: 1 });
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(row(f).needsRepair).toBe(false);
    await f.b.store.settleCard("card-1", "cs_1", false);
    expect(await f.sweep()).toMatchObject({ corrected: 0 });
    expect(row(f).needsRepair).toBe(false);
  });

  it("does not clear the flag for an older card when a newer one was recorded during the look", async () => {
    const f = family();
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_1", created: 1, paymentMethod: "pm_a" });
    const real = f.seams.stripe.setCustomerCard;
    let once = true;
    f.seams.stripe = { ...f.seams.stripe, setCustomerCard: async (customer, card) => {
      await real(customer, card);
      if (once) await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_2", created: 2, paymentMethod: "pm_b" });
      once = false;
    } };
    await f.sweep();
    expect(f.stripe.state.customerDefault).toBe("pm_b");
    expect(row(f)).toMatchObject({ sessionId: "cs_2", needsRepair: false });
  });

  it("stops looking at a clean row 7 days after its card changed, and keeps looking at a flagged one", async () => {
    const f = family();
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    expect((await f.sweep()).due).toBe(1);
    later(CARD_WATCH_MS + 1);
    expect((await f.sweep()).due).toBe(0);
    await f.b.store.settleCard("card-1", "cs_test_b", false);
    expect((await f.sweep()).due).toBe(1);
  });

  it("one row's failure stops only that row, and the next run starts with the row that was not looked at", async () => {
    const f = family({ children: two });
    await recorded(f);
    const read = f.seams.stripe.cardState;
    f.seams.stripe = { ...f.seams.stripe, cardState: async (customer) => { if (customer === "cus_1") throw new Error("Stripe down"); return { ...(await read("cus_1")) }; } };
    expect(await f.sweep()).toMatchObject({ due: 2, checked: 2, failed: 1, corrected: 1 });
    expect(f.b.updates.get("c1")).toMatchObject({ needsRepair: true });
  });

  it("starts no row after its time, and the row looked at longest ago comes first", async () => {
    const f = family({ children: two });
    await recorded(f);
    const start = Date.now();
    const seen: string[] = [];
    const seams: CardCheckSeams = { ...f.seams, stripe: { ...f.seams.stripe, cardState: async (customer) => { seen.push(customer); later(30_000); return f.seams.stripe.cardState("cus_1"); } } };
    expect(await sweepCards(seams, { now: () => Date.now(), startBy: start + 10_000 })).toMatchObject({ due: 2, checked: 1, outOfTime: true });
    expect(seen[0]).toBe("cus_1");
    seen.length = 0;
    await sweepCards(seams, { now: () => Date.now(), startBy: Date.now() + 10_000 });
    expect(seen[0]).toBe("cus_2");
  });

  it("starts no write when `canWrite` says no, and flags the row", async () => {
    const f = family();
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_1", created: 1, paymentMethod: "pm_b" });
    f.seams.canWrite = () => false;
    expect(await f.sweep()).toMatchObject({ corrected: 0, failed: 1 });
    expect(f.stripe.state.customerDefault).toBe("pm_old");
    expect(row(f).needsRepair).toBe(true);
  });

  it("clears the flag for a Customer that no longer exists, as nothing can charge", async () => {
    const f = family();
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_1", created: 1, paymentMethod: "pm_b" });
    f.seams.stripe = { ...f.seams.stripe, cardState: async () => ({ gone: true, customerDefault: null, plans: [] }) };
    expect(await f.sweep()).toMatchObject({ corrected: 0, failed: 0 });
    expect(row(f).needsRepair).toBe(false);
  });
});

describe("the memory store and the provider's rules", () => {
  const running = (): MemorySubscription[] => [{ id: "sub_live", customer: "cus_1", status: "active", defaultCard: "pm_old" }];

  it("refuses another family's card, and records nothing", async () => {
    const b = memoryBilling({ children: [child] });
    expect(await b.store.recordCard("card-1", { parentId: "p2", session: "cs_test_x", created: 1, paymentMethod: "pm_x" })).toEqual({ state: "no_match" });
    expect(b.updates.size).toBe(0);
  });

  it("moves on to the newer card when Stripe refuses the older one", async () => {
    const b = memoryBilling({ children: [child], subscriptions: running() });
    b.addSession({ id: "cs_1", ref: "card-1", customer: "cus_1", created: 1, paymentMethod: "pm_bad" });
    b.refuseOnSubscription.add("pm_bad");
    b.duringNextWrite(async () => { await b.store.recordCard("card-1", { parentId: "p1", session: "cs_2", created: 2, paymentMethod: "pm_good" }); });
    expect(await finishCardUpdate("p1", "cs_1", b)).toBe("stale");
    expect(b.subscriptions[0].defaultCard).toBe("pm_good");
    expect(b.updates.get("c1")).toMatchObject({ sessionId: "cs_2", needsRepair: false });
  });
});


describe("initial billing for an accepted report", () => {
  const terms = {
    cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true,
    acceptance: { id: "acceptance", paymentMethod: "pm_winner" },
  };

  it("waits for a fresh billing decision when admission refuses a superseded report card", async () => {
    const f = family();
    const rows = { ...f.b.store, claimPlanStart: async () => { throw new Error("plan start admission: report_checkout_payment_method_changed"); } };
    expect(await startPlan(f.stripe.client, terms, undefined, rows)).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toEqual([]);
  });

  it("recovers a lost subscription response by its generation key and keeps the accepted card", async () => {
    const f = family({ stripe: stripeFake({ lose: (write) => write.kind === "create" }) });
    const start = () => startPlan(f.stripe.client, terms, undefined, f.b.store);
    expect(await start()).toEqual({ ok: false, error: "unconfirmed" });
    expect(record(f)).toMatchObject({ state: "open", card: "pm_winner" });
    f.stripe.land();
    expect(await start()).toMatchObject({ ok: true, subscription: "sub_made_1" });
    expect(f.stripe.creates()).toEqual([{ kind: "create", card: "pm_winner", key: "report-plan-acceptance-1" }]);
  });

  it("does not charge a superseded card when a later update changed the method of an open immediate-charge start", async () => {
    const f = family({ stripe: stripeFake({ lose: (write) => write.kind === "create" }) });
    const start = (accepted: string) => startPlan(f.stripe.client, { ...terms, acceptance: { ...terms.acceptance, paymentMethod: accepted } }, undefined, f.b.store);
    expect(await start("pm_winner")).toEqual({ ok: false, error: "unconfirmed" });
    expect(record(f)?.trialEnd).toBeNull();
    const open = { ...record(f)! };
    expect(await start("pm_b")).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toEqual([{ kind: "create", card: "pm_winner", key: "report-plan-acceptance-1" }]);
    expect(record(f)).toMatchObject({ state: "open", key: open.key, card: "pm_winner", generation: 1 });
    f.stripe.land();
    expect(await start("pm_b")).toMatchObject({ ok: true, subscription: "sub_made_1" });
    expect(f.stripe.creates()).toHaveLength(1);
  });

  it("does not start a trial on a superseded card when a later update changed the accepted method", async () => {
    const f = family({ freeMonth: true, stripe: stripeFake({ lose: (write) => write.kind === "create" }) });
    const start = (accepted: string) => startPlan(f.stripe.client, { ...terms, acceptance: { ...terms.acceptance, paymentMethod: accepted } }, undefined, f.b.store);
    expect(await start("pm_winner")).toEqual({ ok: false, error: "unconfirmed" });
    expect(record(f)?.trialEnd).toBeTruthy();
    expect(await start("pm_b")).toEqual({ ok: false, error: "unconfirmed" });
    expect(f.stripe.creates()).toEqual([{ kind: "create", card: "pm_winner", key: "report-plan-acceptance-1" }]);
    expect(record(f)).toMatchObject({ state: "open", card: "pm_winner", generation: 1 });
  });

  it("closes the generation when Stripe rejects the accepted card request with a 400", async () => {
    let refused = true;
    const f = family({ stripe: stripeFake({ refuse: (write) => write.kind === "create" && refused }) });
    const start = () => startPlan(f.stripe.client, terms, undefined, f.b.store);
    await expect(start()).rejects.toThrow("Synthetic refusal");
    expect(record(f)).toMatchObject({ state: "refused", generation: 1 });
    refused = false;
    expect(await start()).toMatchObject({ ok: true, generation: 2 });
  });

  it("uses a signed-in card update and a new generation after a card decline", async () => {
    const f = family({ stripe: stripeFake({ decline: (write) => write.kind === "create" && write.card === "pm_winner" }) });
    const start = () => startPlan(f.stripe.client, terms, undefined, f.b.store);
    expect(await start()).toEqual({ ok: false, error: "payment_refused" });
    expect(record(f)).toMatchObject({ state: "refused", generation: 1 });
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    const later = { ...terms, acceptance: { ...terms.acceptance, paymentMethod: "pm_b" } };
    expect(await startPlan(f.stripe.client, later, undefined, f.b.store)).toMatchObject({ ok: true, generation: 2 });
    expect(f.stripe.creates()).toEqual([
      { kind: "create", card: "pm_winner", key: "report-plan-acceptance-1" },
      { kind: "create", card: "pm_b", key: "report-plan-acceptance-2" },
    ]);
  });

  it("leaves the subscription on the accepted card after the start's fix-up, the webhook and the sweep", async () => {
    const f = family();
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_test_old", created: 1, paymentMethod: "pm_old" });
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_report", created: 2, paymentMethod: "pm_winner" });
    expect(await startPlan(f.stripe.client, terms, undefined, f.b.store)).toMatchObject({ ok: true, generation: 1 });
    const defaults = () => ({ customer: f.stripe.state.customerDefault, plans: Object.values(f.stripe.state.plans).map((plan) => plan.default) });
    expect(defaults()).toEqual({ customer: "pm_winner", plans: ["pm_winner"] });
    await f.deliver();
    expect(defaults()).toEqual({ customer: "pm_winner", plans: ["pm_winner"] });
    later(8 * 24 * 3_600_000);
    await f.sweep();
    expect(defaults()).toEqual({ customer: "pm_winner", plans: ["pm_winner"] });
    expect(await finishCardUpdate("p1", "cs_test_b", f.updates)).toBe("updated");
    await f.deliver();
    expect(defaults()).toEqual({ customer: "pm_b", plans: ["pm_b"] });
  });

  it("charges the accepted card, not a saved card from before the acceptance", async () => {
    const f = family();
    await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_test_old", created: 1, paymentMethod: "pm_old" });
    expect(await startPlan(f.stripe.client, terms, undefined, f.b.store)).toMatchObject({ ok: true, generation: 1 });
    expect(f.stripe.creates()).toEqual([{ kind: "create", card: "pm_winner", key: "report-plan-acceptance-1" }]);
  });
});


it.each(["pm_excluded", null])("skips an excluded report card even when Stripe lists it first (default %s)", async (customerDefault) => {
  const f = family({ stripe: stripeFake({ customerDefault, newestMethod: "pm_excluded" }) });
  const result = await startPlan(f.stripe.client, {
    cardSetup: "card-1", customer: "cus_1", price: 79.99, deliveryConfirmed: true, excludedMethods: ["pm_excluded"],
  }, undefined, f.b.store);
  expect(result).toMatchObject({ ok: true });
  expect(f.stripe.creates()).toEqual([expect.objectContaining({ card: "pm_allowed" })]);
});


it("recovers a legacy charge by its key without resending a superseded method", async () => {
  const f = family({ stripe: stripeFake({ lose: write => write.kind === "create" }) });
  expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
  const opened = { ...record(f)! };
  expect(opened).toMatchObject({ state: "open", card: "pm_old", generation: 1 });
  await f.b.store.recordCard("card-1", { parentId: "p1", session: "cs_newer", created: 201, paymentMethod: "pm_b" });
  expect(await f.start()).toEqual({ ok: false, error: "unconfirmed" });
  expect(f.stripe.creates()).toEqual([{ kind: "create", card: "pm_old", key: opened.key }]);
  f.stripe.land();
  expect(await f.start()).toMatchObject({ ok: true, subscription: "sub_made_1" });
  expect(f.stripe.creates()).toHaveLength(1);
});
