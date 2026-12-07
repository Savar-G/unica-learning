import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryBilling } from "@/lib/billing-memory";
import { readChildPlan } from "@/lib/plan-state";
import { memoryPlanStates } from "@/lib/plan-state-memory";

const f = vi.hoisted(() => ({ seams: vi.fn(), cards: vi.fn(), referrals: vi.fn(), checkout: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/plan-state-server", () => ({ livePlanStates: f.seams }));
vi.mock("@/lib/referral-server", () => ({ REFERRAL_EVENTS: new Set(["invoice.created","invoice.paid"]), handleReferralEvent: f.referrals }));
vi.mock("@/lib/card-sweep-server", () => ({ liveCardChecks: f.cards }));
vi.mock("@/lib/card-checkout-server", () => ({ liveCheckoutCards: f.checkout }));
import { POST } from "./route";
import { memorySavedCards } from "@/lib/saved-card-memory";
import { checkCard, findSavedCard, recordConfirmedCard, recordFoundCards, recordSavedCard, type CardEvidence } from "@/lib/saved-card";

const SECRET = "whsec_test_secret";
const key = { parentId: "parent-1", childId: "child-1" };
const created = 1_799_000_000;

const payload = (over: Record<string, unknown> = {}, object: Record<string, unknown> = { customer: "cus_1" }) => JSON.stringify({
  id: "evt_1", object: "event", type: "customer.subscription.updated", created, livemode: false, data: { object }, ...over,
});
const signed = (body: string, secret = SECRET) => new Request("https://unica.test/api/stripe-webhook", {
  method: "POST", body, headers: { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload: body, secret }) },
});
const family = () => memoryPlanStates({
  cards: [{ ...key, customer: "cus_1", cardSaved: true }],
  subscriptions: { cus_1: [{ status: "past_due", cancelAtPeriodEnd: false, trialEnd: null, periodEnd: 1_800_000_000, cents: 7999, created: 1 }] },
});

let states: ReturnType<typeof family>;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  states = family();
  f.seams.mockReturnValue(states);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("answers 503 without the secret, and reads nothing", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
  expect((await POST(signed(payload()))).status).toBe(503);
  expect(f.seams).not.toHaveBeenCalled();
});

it("refuses a wrong signature, a changed body and no signature, and stores nothing", async () => {
  expect((await POST(signed(payload(), "whsec_other"))).status).toBe(400);
  const changed = new Request("https://unica.test/api/stripe-webhook", {
    method: "POST", body: payload({ id: "evt_changed" }),
    headers: { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload: payload(), secret: SECRET }) },
  });
  expect((await POST(changed)).status).toBe(400);
  expect((await POST(new Request("https://unica.test/api/stripe-webhook", { method: "POST", body: payload() }))).status).toBe(400);
  expect(states.rows).toEqual([]);
  expect(f.seams).not.toHaveBeenCalled();
});

it("refuses a signature from outside the time limit", async () => {
  const body = payload();
  const late = new Request("https://unica.test/api/stripe-webhook", {
    method: "POST", body,
    headers: { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET, timestamp: Math.floor(Date.now() / 1000) - 3600 }) },
  });
  expect((await POST(late)).status).toBe(400);
  expect(states.rows).toEqual([]);
});

it.each(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "invoice.paid", "invoice.payment_failed"])(
  "stores the plan from a signed %s", async (type) => {
    const response = await POST(signed(payload({ type })));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(await readChildPlan(key, states.store)).toEqual({ kind: "payment_failed" });
    expect(states.rows[0]).toMatchObject({ eventId: "evt_1", eventAt: new Date(created * 1000).toISOString() });
  });

it("takes a type the site does not keep, and reads nothing", async () => {
  expect((await POST(signed(payload({ type: "customer.created" })))).status).toBe(204);
  expect(f.seams).not.toHaveBeenCalled();
  expect(states.rows).toEqual([]);
});

it("takes a duplicate and an older event, and stores each once", async () => {
  expect((await POST(signed(payload()))).status).toBe(204);
  expect((await POST(signed(payload()))).status).toBe(204);
  expect(states.writes).toBe(1);
  expect((await POST(signed(payload({ id: "evt_old", created: created - 100 })))).status).toBe(204);
  expect(states.rows[0]).toMatchObject({ eventId: "evt_1" });
});

it("takes a customer with no card setup and logs it, so Stripe does not send it again", async () => {
  const warn = vi.mocked(console.warn);
  expect((await POST(signed(payload({}, { customer: "cus_old_booking" })))).status).toBe(204);
  expect(states.rows).toEqual([]);
  expect(warn.mock.calls.flat().join(" ")).toContain("cus_old_booking");
});

it("takes and logs an event with no customer", async () => {
  expect((await POST(signed(payload({}, { customer: null })))).status).toBe(204);
  expect(vi.mocked(console.warn)).toHaveBeenCalled();
  expect(states.rows).toEqual([]);
});

it("reads the customer from an object as well as from an id", async () => {
  expect((await POST(signed(payload({}, { customer: { id: "cus_1" } })))).status).toBe(204);
  expect(states.rows).toHaveLength(1);
});

it("answers 503 when the database or Stripe key is missing, so Stripe sends the event again", async () => {
  f.seams.mockReturnValue(null);
  expect((await POST(signed(payload()))).status).toBe(503);
});

it("answers 500 when Stripe or the store fails, so Stripe sends the event again", async () => {
  states.fail.plan = new Error("Stripe down");
  expect((await POST(signed(payload()))).status).toBe(500);
  expect(states.rows).toEqual([]);
  states.fail.plan = undefined;
  states.fail.save = new Error("family_unavailable");
  expect((await POST(signed(payload()))).status).toBe(500);
  expect(states.rows).toEqual([]);
  states.fail.save = undefined;
  expect((await POST(signed(payload()))).status).toBe(204);
  expect(states.rows).toHaveLength(1);
});

describe("the card comparison", () => {
  const withRow = async () => {
    const b = memoryBilling({ children: [{ parentId: "parent-1", childId: "child-1", firstName: "Leah", card: { id: "card-1", customer: "cus_1", saved: true } }], subscriptions: [{ id: "sub_1", customer: "cus_1", status: "active", defaultCard: "pm_stray" }], customerDefaults: { cus_1: "pm_new" } });
    await b.store.recordCard("card-1", { parentId: "parent-1", session: "cs_1", created: 1, paymentMethod: "pm_new" });
    await b.store.settleCard("card-1", "cs_1", true);
    const announced: string[] = [];
    f.cards.mockReturnValue({ rows: b.store, stripe: b.provider, canWrite: () => true, announcePlan: async (_row: unknown, plan: { id: string }) => { announced.push(plan.id); } });
    return { b, announced };
  };

  it.each(["customer.subscription.created", "customer.subscription.updated"])("%s brings the plan to the row's card, and keeps the plan state's work and its answer", async (type) => {
    const { b } = await withRow();
    expect((await POST(signed(payload({ type })))).status).toBe(204);
    expect(b.subscriptions[0].defaultCard).toBe("pm_new");
    expect(states.rows).toHaveLength(1);
  });

  it.each(["customer.subscription.deleted", "invoice.paid", "invoice.payment_failed"])("%s does not", async (type) => {
    const { b } = await withRow();
    expect((await POST(signed(payload({ type })))).status).toBe(204);
    expect(b.subscriptions[0].defaultCard).toBe("pm_stray");
    expect(f.cards).not.toHaveBeenCalled();
  });

  it("the event of a correction finds nothing to change", async () => {
    const { b } = await withRow();
    await POST(signed(payload()));
    const reads = b.calls.state;
    const writes = b.calls.setDefault;
    expect((await POST(signed(payload({ id: "evt_2" })))).status).toBe(204);
    expect(b.calls.state).toBe(reads + 1);
    expect(b.calls.setDefault).toBe(writes);
  });

  it("does nothing for a customer with no row", async () => {
    const b = memoryBilling({ children: [] });
    f.cards.mockReturnValue({ rows: b.store, stripe: b.provider, canWrite: () => true, announcePlan: async () => {} });
    expect((await POST(signed(payload()))).status).toBe(204);
    expect(b.calls.state).toBe(0);
  });

  it("answers 204 when Stripe fails, as the row is flagged and the sweep comes back", async () => {
    const { b } = await withRow();
    b.fail.setDefault = new Error("Stripe down");
    expect((await POST(signed(payload()))).status).toBe(204);
    expect(b.updates.get("child-1")).toMatchObject({ needsRepair: true });
    expect(states.rows).toHaveLength(1);
  });

  it("answers 500 when the row cannot be read, and still stores the plan state", async () => {
    const { b } = await withRow();
    b.fail.rows = new Error("Database down");
    expect((await POST(signed(payload()))).status).toBe(500);
    expect(states.rows).toHaveLength(1);
  });

  it("still compares the card when the plan state fails, and answers 500", async () => {
    const { b } = await withRow();
    states.fail.plan = new Error("Stripe down");
    expect((await POST(signed(payload()))).status).toBe(500);
    expect(b.subscriptions[0].defaultCard).toBe("pm_new");
  });
});


it("verifies the signature before referral work and retries a referral failure while preserving plan work", async () => {
  expect((await POST(signed(payload({ type: "invoice.paid" }), "wrong"))).status).toBe(400);
  expect(f.referrals).not.toHaveBeenCalled();
  f.referrals.mockRejectedValue(new Error("Referral store unavailable"));
  expect((await POST(signed(payload({ type: "invoice.paid" })))).status).toBe(500);
  expect(states.rows).toHaveLength(1);
});
it("retries a draft-invoice referral failure without requiring a plan event", async () => {
  f.referrals.mockRejectedValue(new Error("Referral provider unavailable"));
  expect((await POST(signed(payload({ type: "invoice.created" })))).status).toBe(500);
  expect(f.seams).not.toHaveBeenCalled();
});

describe("a report's finished card setup (checkout.session.completed, UNI-360)", () => {
  const CARD = "11111111-1111-4111-8111-111111111111";
  const metadata = { ref: CARD, plan: "one", price: "79.99", source: "report", v2_attempt_id: "a-1" };
  const session = (id: string, over: Record<string, unknown> = {}) => ({
    id, object: "checkout.session", mode: "setup", status: "complete", created: created - 60, customer: "cus_r", client_reference_id: CARD,
    metadata, setup_intent: { id: `seti_${id}`, status: "succeeded", customer: "cus_r", payment_method: `pm_${id}` }, ...over,
  });
  const completed = (id = "cs_r1", object: Record<string, unknown> = session(id)) =>
    payload({ id: `evt_${id}`, type: "checkout.session.completed" }, { ...object, setup_intent: `seti_${id}` });
  const evidence = (id: string): CardEvidence => ({
    ref: CARD, customer: "cus_r", savedFor: { plan: "one", price: 79.99 }, savedAt: new Date((created - 60) * 1000).toISOString(),
    metadata, session: id, setupIntent: `seti_${id}`, paymentMethod: `pm_${id}`,
  });

  /** A family whose child is in Canada until `moveToUs`; Stripe holds `sessions`. */
  const world = (sessions = ["cs_r1"]) => {
    const region = { us: false };
    const cards = memorySavedCards({
      rows: [{ id: CARD, ...key, reportId: null, plan: "one", price: 79.99, stripe_customer_id: "cus_r", card_saved_at: null }],
      saved: sessions.map(evidence),
      offered: () => !region.us,
    });
    const retrieve = vi.fn(async (id: string) => session(id));
    const record = vi.fn((e: CardEvidence) => recordConfirmedCard(e, cards));
    f.checkout.mockReturnValue({ retrieve, record });
    return { cards, region, retrieve, record };
  };

  it("records the card when the parent closed the tab before the thank-you page, and reads the session from Stripe", async () => {
    const w = world();
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.retrieve).toHaveBeenCalledWith("cs_r1");
    expect(w.cards.rows[0]).toMatchObject({ card_saved_at: new Date(created * 1000).toISOString(), savedSession: "cs_r1" });
    expect(w.cards.alerts).toEqual([]);
    expect(f.seams).not.toHaveBeenCalled();
  });

  it("writes one alert, and records nothing, when the child moved to the US before the tab closed", async () => {
    const w = world();
    w.region.us = true;
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.cards.rows[0].card_saved_at).toBeNull();
    expect(w.cards.alerts).toEqual([{ session: "cs_r1", ref: CARD }]);
  });

  it("keeps one alert when the webhook, the thank-you page and the sweep all meet the refused card", async () => {
    const w = world();
    w.region.us = true;
    const sweep = async () => {
      const answer = await findSavedCard({ id: CARD, stripe_customer_id: "cus_r" }, w.cards.provider);
      return answer.state === "saved" ? recordFoundCards(answer.all, w.cards) : answer;
    };
    const [hook, thanks, swept, check] = await Promise.all([
      POST(signed(completed())), recordSavedCard(evidence("cs_r1"), w.cards), sweep(), checkCard(key, w.cards),
    ]);
    expect(hook.status).toBe(204);
    expect(thanks).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(swept).toEqual({ state: "refused", savedBefore: false, removed: true });
    expect(check).toEqual({ state: "unknown" });
    // Stripe sends the event again: still one alert.
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.cards.alerts).toHaveLength(1);
    expect(w.cards.rows[0].card_saved_at).toBeNull();
  });

  it("records once when the webhook and the thank-you page meet a card the report offers", async () => {
    const w = world();
    const [hook, thanks] = await Promise.all([POST(signed(completed())), recordSavedCard(evidence("cs_r1"), w.cards)]);
    expect(hook.status).toBe(204);
    expect(thanks).toEqual({ state: "saved", plan: "one" });
    expect(w.cards.calls.keepPlan).toBe(1);
  });

  it("refuses a second session after the first was saved, with its own alert, and keeps the first card", async () => {
    const w = world(["cs_r1", "cs_r2"]);
    expect((await POST(signed(completed("cs_r1")))).status).toBe(204);
    w.region.us = true;
    expect((await POST(signed(completed("cs_r2")))).status).toBe(204);
    expect(w.cards.alerts).toEqual([{ session: "cs_r2", ref: CARD }]);
    expect(w.cards.rows[0]).toMatchObject({ savedSession: "cs_r1", card_saved_at: new Date(created * 1000).toISOString() });
    expect(await recordSavedCard(evidence("cs_r2"), w.cards)).toEqual({ state: "refused", savedBefore: true, removed: true });
    // Only the second session's card left the customer: the first card stays, for the plan start to charge.
    expect([...w.cards.attached.get("cus_r")!]).toEqual(["pm_cs_r1"]);
  });

  it("removes a refused card from the customer, and a card already removed counts as done", async () => {
    const w = world();
    w.region.us = true;
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.cards.attached.get("cus_r")?.size).toBe(0);
    // Stripe sends the event again: the card is gone already, and the answer is still 204.
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.cards.calls.release).toBe(2);
  });

  it("answers 500 when a refused card's removal does not finish, so Stripe sends the event again", async () => {
    const w = world();
    w.region.us = true;
    w.cards.fail.release = new Error("Stripe down");
    expect((await POST(signed(completed()))).status).toBe(500);
    expect(await recordSavedCard(evidence("cs_r1"), w.cards)).toEqual({ state: "unknown" });
    delete w.cards.fail.release;
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.cards.alerts).toHaveLength(1);
  });

  it("takes the event with 204, and records nothing, when the family or child is being deleted", async () => {
    const w = world();
    w.record.mockResolvedValueOnce({ state: "unavailable" });
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.cards.rows[0].card_saved_at).toBeNull();
    expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("being deleted");
  });

  it("answers 500 when the record does not finish, and when Stripe's read fails, so Stripe sends the event again", async () => {
    const w = world();
    w.cards.fail.record = new Error("Card record failed");
    expect((await POST(signed(completed()))).status).toBe(500);
    expect(w.cards.rows[0].card_saved_at).toBeNull();
    delete w.cards.fail.record;
    w.record.mockResolvedValueOnce({ state: "unknown" });
    expect((await POST(signed(completed()))).status).toBe(500);
    w.retrieve.mockRejectedValueOnce(new Error("Stripe down"));
    expect((await POST(signed(completed()))).status).toBe(500);
  });

  it("answers 503 without the database or Stripe key", async () => {
    f.checkout.mockReturnValue(null);
    expect((await POST(signed(completed()))).status).toBe(503);
  });

  it("takes a card row that is gone with 204 and logs it, so Stripe does not send it for days", async () => {
    const w = world();
    w.cards.rows.splice(0);
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("cs_r1");
  });

  it("takes any other Checkout with 204 and reads nothing", async () => {
    world();
    for (const object of [session("cs_pay", { mode: "payment" }), session("cs_signup", { metadata: { ref: CARD, source: "signup" } }), session("cs_noref", { metadata: { source: "report" } })]) {
      expect((await POST(signed(completed(String(object.id), object)))).status).toBe(204);
    }
    expect(f.checkout).not.toHaveBeenCalled();
  });

  it("ignores a session whose SetupIntent did not succeed", async () => {
    const w = world();
    w.retrieve.mockResolvedValueOnce(session("cs_r1", { setup_intent: { id: "seti_x", status: "requires_action", customer: "cus_r" } }));
    expect((await POST(signed(completed()))).status).toBe(204);
    expect(w.record).not.toHaveBeenCalled();
  });

  it("refuses a wrong signature before any read", async () => {
    world();
    expect((await POST(signed(completed(), "whsec_other"))).status).toBe(400);
    expect(f.checkout).not.toHaveBeenCalled();
  });
});
