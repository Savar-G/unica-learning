import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ offer: vi.fn(), session: vi.fn(), receipt: vi.fn(), books: vi.fn(), stripe: vi.fn(), customer: vi.fn(), start: vi.fn(), admin: vi.fn(), hold: vi.fn(), release: vi.fn(), confirm: vi.fn(), activity: vi.fn(), billing: vi.fn(), lower: vi.fn(), holdRead: vi.fn(), ownerRead: vi.fn(), startRead: vi.fn(), deleteHold: vi.fn(), subscriptions: vi.fn() }));
vi.mock("@/lib/lower-placement", () => ({ lowerPlacement: f.lower }));
vi.mock("@/lib/admin-store", () => ({ adminSession: f.session }));
vi.mock("@/lib/workbook-delivery-store", () => ({ workbookDeliveryStore: () => ({ receipt: f.receipt }) }));
vi.mock("@/lib/workbook-store", () => ({ workbookStore: () => ({ childWorkbooks: f.books }) }));
vi.mock("@/lib/stripe", () => ({ stripe: f.stripe, startPlan: f.start }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: f.admin }));
vi.mock("@/lib/workbook-email-server", () => ({ sendPlanStartEmail: f.confirm }));
vi.mock("@/lib/referral-server", () => ({ liveReferralStarts: () => ({ reserve: "referral-reservation-seam" }) }));
vi.mock("@/lib/family-deletion-store", () => ({ holdPlanStart: f.hold, endCardOperation: f.release }));
const planStates = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/plan-state-server", () => ({ livePlanStates: () => planStates.value }));
import { POST } from "./route";
import { POST as mainPOST } from "./main-724f38b4.fixture";
import { sweepPlanReads } from "@/lib/card-reconcile";
import { setProductObserver } from "@/lib/product-monitoring";
import { planAccessRule } from "@/lib/plan-access";
import { readChildPlan } from "@/lib/plan-state";
import { memoryPlanStates } from "@/lib/plan-state-memory";
const service = {
  service: true, rpc: (name: string, args: unknown) => name === "report_checkout_billing" ? f.billing(args) : name === "family_plan_offer_v2" ? f.offer(args) : f.activity(name, args),
  from(table: string) {
    let deleting = false;
    const where: Record<string, string> = {};
    const query = {
      select: () => deleting ? f.deleteHold(where) : query,
      eq: (key: string, value: string) => { where[key] = value; return query; },
      order: () => query, limit: () => query,
      delete: () => { deleting = true; return query; },
      maybeSingle: () => table === "family_card_operations" ? f.holdRead() : table === "card_setups" ? f.ownerRead() : f.startRead(),
    };
    return query;
  },
};
const id = "00000000-0000-4000-8000-000000000001";
const book = { id, childId: "child", parentId: "parent", number: 1, status: "shipped" };
const receipt = { workbookId: id, childId: "child", parentId: "parent", number: 1 };
function request(confirmed = true, offer: unknown = null) { return new Request(`https://example.test/api/admin/cards/${id}/start`, { method: "POST", headers: { origin: "https://example.test", "content-type": "application/json" }, body: JSON.stringify({ deliveryConfirmed: confirmed, ...(offer !== undefined && { offer }) }) }); }
const context = { params: Promise.resolve({ id }) };
beforeEach(() => {
  vi.resetAllMocks();
  f.lower.mockResolvedValue(null);
  f.offer.mockResolvedValue({ data: null, error: null });
  f.holdRead.mockResolvedValue({ data: null, error: null });
  f.ownerRead.mockResolvedValue({ data: { stripe_customer_id: "customer" }, error: null });
  f.startRead.mockResolvedValue({ data: { start_key: "start-key" }, error: null });
  f.deleteHold.mockResolvedValue({ data: [{ id }], error: null });
  f.activity.mockResolvedValue({ data: "saved", error: null });
  f.billing.mockResolvedValue({ data: { status: "legacy" }, error: null });
  planStates.value = null;
  const chain = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: { id, child_id: "child", parent_id: "parent", card_saved_at: "2026-10-01", stripe_customer_id: "customer", price: 79.99, plan: "one" } }) };
  chain.select.mockReturnValue(chain); chain.eq.mockReturnValue(chain);
  f.session.mockResolvedValue({ db: { rpc: () => chain } });
  f.books.mockResolvedValue([book]); f.receipt.mockResolvedValue(receipt);
  f.customer.mockResolvedValue({ metadata: {} });
  f.stripe.mockReturnValue({ customers: { retrieve: f.customer } }); f.start.mockResolvedValue({ ok: true, subscription: "sub", firstChargeAt: "2026-12-02", generation: 1 });
  f.confirm.mockResolvedValue({ status: "sent", emailId: "email-1" });
  f.admin.mockReturnValue(service); f.hold.mockResolvedValue("held"); f.release.mockResolvedValue(undefined);
});
it("holds the family before Stripe, so a plan cannot start under a deletion, and lets go after a known result", async () => {
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.hold).toHaveBeenCalledExactlyOnceWith(service, "parent", id);
  expect(f.hold.mock.invocationCallOrder[0]).toBeLessThan(f.start.mock.invocationCallOrder[0]);
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
  f.release.mockClear();
  f.start.mockResolvedValue({ ok: false, error: "already" });
  expect((await POST(request(), context)).status).toBe(409);
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
});
it("starts no plan for a family that asked for deletion", async () => {
  f.hold.mockResolvedValue("fenced");
  const response = await POST(request(), context);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, error: "family_unavailable" });
  expect(f.start).not.toHaveBeenCalled();
  expect(f.release).not.toHaveBeenCalled();
});
it("starts no plan when the hold cannot be taken", async () => {
  f.hold.mockRejectedValue(new Error("Card operation unavailable"));
  expect((await POST(request(), context)).status).toBe(502);
  f.hold.mockResolvedValue("held");
  f.admin.mockReturnValue(null);
  expect((await POST(request(), context)).status).toBe(503);
  expect(f.start).not.toHaveBeenCalled();
});
it("lets go of the hold when startPlan answers unconfirmed: a timeout takes this return path, and the plan start record, not the hold, then refuses a deletion", async () => {
  f.start.mockResolvedValue({ ok: false, error: "unconfirmed" });
  const response = await POST(request(), context);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, error: "unconfirmed" });
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
});
it("releases the route hold even when startPlan throws", async () => {
  f.start.mockRejectedValue(new Error("Store down"));
  expect((await POST(request(), context)).status).toBe(502);
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
  f.release.mockClear();
  f.start.mockResolvedValue({ ok: true, subscription: "sub", firstChargeAt: "2026-12-02", generation: 1 });
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
});
it("sends the confirmation of the start's own generation", async () => {
  f.start.mockResolvedValue({ ok: true, subscription: "sub", firstChargeAt: "2026-12-02", generation: 3 });
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.confirm).toHaveBeenCalledExactlyOnceWith(service, { cardId: id, generation: 3, price: 79.99, firstChargeAt: "2026-12-02", origin: "https://example.test" });
});
it("makes zero billing calls when the first receipt is absent or belongs to book 2", async () => {
  for (const value of [null, { ...receipt, number: 2 }, { ...receipt, childId: "other" }]) {
    f.receipt.mockResolvedValue(value);
    const r = await POST(request(), context);
    expect(r.status).toBe(409); expect(await r.json()).toEqual({ ok: false, error: "delivery_receipt_required" });
  }
  expect(f.stripe).not.toHaveBeenCalled(); expect(f.start).not.toHaveBeenCalled();
});
it("requires the separate existing billing confirmation even with a receipt", async () => {
  expect((await POST(request(false), context)).status).toBe(409);
  expect(f.stripe).not.toHaveBeenCalled(); expect(f.start).not.toHaveBeenCalled();
});
it("passes the existing billing parameters unchanged once workbook 1's receipt exists", async () => {
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.start).toHaveBeenCalledExactlyOnceWith({ customers: { retrieve: f.customer } }, { cardSetup: id, customer: "customer", price: 79.99, deliveryConfirmed: true }, undefined, undefined, { reserve: "referral-reservation-seam" });
});
it("starts no plan and never calls Stripe for a child placed in Level 2, or when that cannot be read", async () => {
  f.lower.mockResolvedValue({ levelId: "level-2", levelName: "2", live: false });
  const placed = await POST(request(), context);
  expect(placed.status).toBe(409); expect(await placed.json()).toEqual({ ok: false, error: "placed_lower" });
  expect(f.lower).toHaveBeenCalledWith(service, "child");
  f.lower.mockRejectedValue(new Error("down"));
  const unread = await POST(request(), context);
  expect(unread.status).toBe(503); expect(await unread.json()).toEqual({ ok: false, error: "unavailable" });
  for (const call of [f.stripe, f.start, f.hold, f.billing, f.confirm]) expect(call).not.toHaveBeenCalled();
  f.lower.mockResolvedValue(null);
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.start).toHaveBeenCalledOnce();
});
it("refuses before calling startPlan when Level 2 comes in after the first placement read", async () => {
  f.lower.mockResolvedValueOnce(null).mockResolvedValueOnce({ levelId: "level-2", levelName: "2", live: false });
  const response = await POST(request(), context);
  expect(await response.json()).toEqual({ ok: false, error: "placed_lower" });
  expect(f.hold.mock.invocationCallOrder[0]).toBeLessThan(f.lower.mock.invocationCallOrder[1]);
  expect(f.start).not.toHaveBeenCalled();
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
});

it("rechecks Stripe before releasing a reused staff hold when the second placement read is lower", async () => {
  f.hold.mockResolvedValue("reused");
  f.lower.mockResolvedValueOnce(null).mockResolvedValueOnce({ levelId: "level-2", levelName: "2", live: false });
  f.holdRead.mockResolvedValue({ data: { started_at: "2026-12-17T07:00:00Z" }, error: null });
  f.stripe.mockReturnValue({ customers: { retrieve: f.customer }, subscriptions: { list: f.subscriptions } });
  f.subscriptions.mockRejectedValue(new Error("synthetic Stripe read failure"));
  const alert = vi.fn();
  setProductObserver(alert);
  try {
    expect(await (await POST(request(), context)).json()).toEqual({ ok: false, error: "placed_lower" });
    expect(f.subscriptions).toHaveBeenCalledOnce();
    expect(f.start).not.toHaveBeenCalled();
    expect(f.deleteHold).not.toHaveBeenCalled();
    expect(f.release).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason: "retry", cardId: id } });
  } finally { setProductObserver(null); }
});

it.each(["lower", "unread"] as const)("alerts without changing the successful staff start response when the confirmed placement is %s", async (placement) => {
  const normal = await (await POST(request(), context)).json();
  const alert = vi.fn();
  setProductObserver(alert);
  try {
    f.lower.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    if (placement === "lower") f.lower.mockResolvedValueOnce({ levelId: "level-2", levelName: "2", live: false });
    else f.lower.mockRejectedValueOnce(new Error("synthetic read failure"));
    const response = await POST(request(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(normal);
    expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason: placement === "lower" ? "plan_started" : "placement_unread", cardId: id } });
  } finally { setProductObserver(null); }
});

it.each(["slow", "stuck"] as const)("runs a %s post-start placement read alongside the remaining staff work", async (kind) => {
  const baseline = await (await POST(request(), context)).json();
  f.confirm.mockClear();
  vi.useFakeTimers();
  const alert = vi.fn();
  setProductObserver(alert);
  try {
    f.lower.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      .mockImplementationOnce(() => new Promise((resolve) => {
        if (kind === "slow") setTimeout(() => resolve(null), 1000);
      }));
    const result = POST(request(), context);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.confirm).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(alert).not.toHaveBeenCalled();
    if (kind === "stuck") await vi.advanceTimersByTimeAsync(2000);

    const response = await result;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(baseline);
    if (kind === "stuck") {
      expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason: "placement_unread", cardId: id } });
    } else expect(alert).not.toHaveBeenCalled();
  } finally {
    setProductObserver(null);
    vi.useRealTimers();
  }
});

it.each([
  { scenario: "no matching plan", plans: [], reason: null, release: true },
  { scenario: "matching plan", plans: [{ customer: "customer", metadata: { start_key: "start-key" } }], reason: "plan_found", release: true },
  { scenario: "Stripe unreadable", plans: null, reason: "retry", release: false },
  { scenario: "card unreadable", plans: [], reason: "retry", release: false },
  { scenario: "customer changed", plans: [], reason: "customer_changed", release: false },
  { scenario: "replacement hold", plans: [], reason: "retry", release: false },
])("reconciles only an existing staff start hold with $scenario", async ({ scenario, plans, reason, release }) => {
  const alert = vi.fn();
  setProductObserver(alert);
  try {
    f.lower.mockResolvedValue({ levelId: "level-2", levelName: "2", live: false });
    f.holdRead.mockResolvedValue({ data: { started_at: "2026-12-17T07:00:00Z" }, error: null });
    f.stripe.mockReturnValue({ subscriptions: { list: f.subscriptions } });
    if (plans) f.subscriptions.mockResolvedValue({ data: plans, has_more: false });
    else f.subscriptions.mockRejectedValue(new Error("synthetic Stripe read failure"));
    if (scenario === "card unreadable") f.ownerRead.mockResolvedValue({ data: null, error: {} });
    if (scenario === "customer changed") f.ownerRead.mockResolvedValue({ data: { stripe_customer_id: "different" }, error: null });
    if (scenario === "replacement hold") f.deleteHold.mockResolvedValue({ data: [], error: null });

    expect(await (await POST(request(), context)).json()).toEqual({ ok: false, error: "placed_lower" });
    expect(f.subscriptions).toHaveBeenCalledOnce();
    if (f.ownerRead.mock.calls.length) expect(f.subscriptions.mock.invocationCallOrder[0]).toBeLessThan(f.ownerRead.mock.invocationCallOrder[0]);
    expect(f.deleteHold).toHaveBeenCalledTimes(release || scenario === "replacement hold" ? 1 : 0);
    if (release) expect(f.deleteHold).toHaveBeenCalledWith({ id, parent_id: "parent", started_at: "2026-12-17T07:00:00Z" });
    expect(f.hold).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
    if (reason) expect(alert).toHaveBeenCalledExactlyOnceWith({ code: "billing.lower_placement_hold", attributes: { reason, cardId: id } });
    else expect(alert).not.toHaveBeenCalled();
  } finally { setProductObserver(null); }
});

it("refuses a non-admin before any billing or workbook read", async () => {
  f.session.mockResolvedValue(null);
  expect((await POST(request(), context)).status).toBe(404);
  expect(f.books).not.toHaveBeenCalled(); expect(f.stripe).not.toHaveBeenCalled();
});

describe("the start opens access with no webhook", () => {
  const key = { parentId: "parent", childId: "child" };
  const trial = { status: "trialing", cancelAtPeriodEnd: false, trialEnd: 4_000_000_000, periodEnd: 4_000_000_000, cents: 7999, created: 3_900_000_000 };
  const live = (subscriptions = [trial]) => {
    const states = memoryPlanStates({ cards: [{ ...key, customer: "customer", cardSaved: true }], subscriptions: { customer: subscriptions } });
    planStates.value = states;
    return states;
  };
  const access = async (states: ReturnType<typeof live>) => planAccessRule(await readChildPlan(key, states.store), Date.parse("2026-11-07T00:00:00Z"));

  it("closed before, open after, with the plan email after the write", async () => {
    const states = live();
    expect((await access(states)).open).toBe(false);
    const response = await POST(request(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, access: "open", confirmation: "sent" });
    expect(await access(states)).toEqual({ open: true, reason: "open" });
    expect(f.confirm).toHaveBeenCalledTimes(1);
  });

  it("replaces a not_started row", async () => {
    const states = live([]);
    await states.store.save("customer", { plan: { kind: "not_started" }, eventAt: null, eventId: null, readOrder: await states.store.takeReadOrder() });
    states.subscriptions.customer = [trial];
    expect((await POST(request(), context)).status).toBe(200);
    expect((await access(states)).open).toBe(true);
  });

  it("a failed write does not read as a failed start, and the email still goes", async () => {
    const states = live();
    states.fail.save = new Error("Database down");
    const response = await POST(request(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, access: "pending", confirmation: "sent" });
    expect(f.confirm).toHaveBeenCalledTimes(1);
    expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
    expect((await access(states)).open).toBe(false);
  });

  it("a failed write and a lost webhook: the next daily re-read opens access (#713)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const states = live();
    states.fail.save = new Error("Database down");
    expect(await (await POST(request(), context)).json()).toMatchObject({ ok: true, access: "pending" });
    delete states.fail.save;
    states.starts.push({ childId: "child", generation: 1, state: "started", finishedAt: Date.now() });
    expect((await access(states)).open).toBe(false);
    expect(await sweepPlanReads(states.reads, states, { now: Date.now, startBy: Date.now() + 60_000 })).toMatchObject({ due: 1, read: 1, changed: 1, failed: 0 });
    expect(await access(states)).toEqual({ open: true, reason: "open" });
  });

  it("a failed Stripe read does not read as a failed start", async () => {
    const states = live();
    states.fail.plan = new Error("Stripe down");
    const response = await POST(request(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, access: "pending" });
  });

  it("no plan state seams answer pending, not a failure", async () => {
    planStates.value = null;
    const response = await POST(request(), context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, access: "pending" });
  });

  it.each(["unconfirmed", "needs_team", "already", "restart_required"])("%s opens nothing and writes nothing", async (error) => {
    const states = live();
    f.start.mockResolvedValue({ ok: false, error });
    expect((await POST(request(), context)).status).toBe(409);
    expect(states.rows).toEqual([]);
    expect(states.calls.plan).toBe(0);
    expect((await access(states)).open).toBe(false);
    expect(f.confirm).not.toHaveBeenCalled();
  });

  it("a Stripe start that throws writes nothing", async () => {
    const states = live();
    f.start.mockRejectedValue(new Error("Stripe down"));
    expect((await POST(request(), context)).status).toBe(502);
    expect(states.rows).toEqual([]);
  });
});

it("main maps the legacy sibling refusal to its existing generic failure", async () => {
  f.start.mockRejectedValue(new Error("plan start admission: family_plan_upgrade_required"));
  const response = await mainPOST(request(), context);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ ok: false, error: "failed" });
});
it("PR B returns a typed sibling stop for the admin card", async () => {
  f.start.mockRejectedValue(new Error("plan start admission: family_plan_upgrade_required"));
  const response = await POST(request(), context);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, error: "family_plan_upgrade_required" });
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it("opens access and releases the hold within the activity deadline while that write stays pending", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  f.activity.mockReturnValue(new Promise(() => {}));
  const states = memoryPlanStates({ cards: [{ parentId: "parent", childId: "child", customer: "customer", cardSaved: true }], subscriptions: { customer: [{ status: "trialing", cancelAtPeriodEnd: false, trialEnd: 4_000_000_000, periodEnd: 4_000_000_000, cents: 7999, created: 3_900_000_000 }] } });
  planStates.value = states;
  const pending = POST(request(), context);
  expect(await (await pending).json()).toMatchObject({ ok: true, access: "open", confirmation: "sent" });
  expect(f.confirm).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
});
it("keeps successful access and confirmation when activity rejects", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  f.activity.mockRejectedValue(new Error("activity offline"));
  expect(await (await POST(request(), context)).json()).toMatchObject({ ok: true, confirmation: "sent" });
  expect(f.release).toHaveBeenCalledExactlyOnceWith(service, id);
});


it("refuses v2 billing without a final acceptance even with a delivery receipt", async () => {
  f.billing.mockResolvedValueOnce({ data: { status: "refused" }, error: null });
  const response = await POST(request(), context);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, error: "report_acceptance_required" });
  expect(f.start).not.toHaveBeenCalled();
});

it("refuses a pre-acceptance v2 card that the database still sees as legacy", async () => {
  f.customer.mockResolvedValue({ metadata: { v2_attempt_id: "older-attempt" } });
  const response = await POST(request(), context);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, error: "report_acceptance_required" });
  expect(f.customer).toHaveBeenCalledExactlyOnceWith("customer", {}, expect.objectContaining({ timeout: 4000 }));
  expect(f.hold).not.toHaveBeenCalled();
  expect(f.start).not.toHaveBeenCalled();
});

it("bills a card the database recorded as v1 without trusting the customer's v2 marker", async () => {
  f.billing.mockResolvedValueOnce({ data: { status: "legacy", explicit: true }, error: null });
  f.customer.mockResolvedValue({ metadata: { v2_attempt_id: "refused-attempt" } });
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.customer).not.toHaveBeenCalled();
  expect(f.start).toHaveBeenCalledOnce();
  expect(f.start.mock.calls[0][1]).not.toHaveProperty("acceptance");
});

it("fails closed if Stripe cannot identify the source of a legacy saved card", async () => {
  f.customer.mockRejectedValue(new Error("Stripe unavailable"));
  expect((await POST(request(), context)).status).toBe(502);
  expect(f.start).not.toHaveBeenCalled();
});

it("sends the final acceptance and its winning payment method to initial billing", async () => {
  const acceptance = { status: "final", id: "acceptance", paymentMethod: "pm_winner" };
  f.billing.mockResolvedValueOnce({ data: acceptance, error: null });
  expect((await POST(request(), context)).status).toBe(200);
  expect(f.start.mock.calls[0][1]).toMatchObject({ acceptance });
  expect(f.customer).not.toHaveBeenCalled();
});

describe("the offer the admin read", () => {
  const read = (monthly_cents: number, window: string) => f.offer.mockResolvedValue({ data: { monthly_cents, window, ends_at: null }, error: null });
  it.each([
    ["the free month was taken back", { monthly: 79.99, window: "new" }, 7999, "none"],
    ["the free month was given", { monthly: 79.99, window: "none" }, 7999, "new"],
    ["a sibling started first", { monthly: 79.99, window: "none" }, 5999, "ended"],
    ["the offer could not be read before", null, 7999, "none"],
  ])("starts nothing when %s in another tab", async (_, seen, cents, window) => {
    read(cents, window);
    const response = await POST(request(true, seen), context);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, error: "offer_changed" });
    expect(f.start).not.toHaveBeenCalled();
    expect(f.hold).not.toHaveBeenCalled();
  });
  it("starts nothing for a page that does not say which offer it showed", async () => {
    const old = new Request(`https://example.test/api/admin/cards/${id}/start`, { method: "POST", headers: { origin: "https://example.test", "content-type": "application/json" }, body: JSON.stringify({ deliveryConfirmed: true }) });
    const response = await POST(old, context);
    expect(await response.json()).toEqual({ ok: false, error: "offer_changed" });
    expect(f.start).not.toHaveBeenCalled();
  });
  it("starts the plan on the terms the admin read and hands them to billing", async () => {
    read(7999, "none");
    expect((await POST(request(true, { monthly: 79.99, window: "none" }), context)).status).toBe(200);
    expect(f.start.mock.calls[0][1]).toMatchObject({ expect: { monthlyCents: 7999, free: false } });
  });
  it("starts nothing when the offer cannot be read again", async () => {
    f.offer.mockResolvedValue({ data: null, error: { message: "down" } });
    const response = await POST(request(true, { monthly: 79.99, window: "none" }), context);
    expect(await response.json()).toEqual({ ok: false, error: "unavailable" });
    expect(f.start).not.toHaveBeenCalled();
  });
});
