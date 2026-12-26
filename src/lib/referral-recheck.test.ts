import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { Database } from "@/lib/database";
import { referralStore } from "@/lib/referral-store";
import { applyReferral, reconcileReferralInvoice, recoverReferrals, referralOverview, type ReferralChange, type ReferralCommand, type ReferralInvoice, type ReferralProvider, type Referrals } from "@/lib/referrals";
import { memoryReferrals } from "@/lib/referrals-memory";

const START = 1_800_000_000_000, RUN_MS = 15 * 60_000, RECHECK_MS = 3 * 3_600_000, MINUTE_MS = 60_000;
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function fixture() {
  const memory = memoryReferrals(() => Date.now()), invoices: ReferralInvoice[] = [], read: string[] = [], commands: ReferralCommand[] = [], changes: ReferralChange[] = [], askedSince: number[] = [];
  memory.addFamily("family", "U-FAMILY1", ["child"]);
  const stripe = { down: false, writes: true };
  const one = (id: string) => invoices.find((i) => i.id === id);
  const provider: ReferralProvider = {
    invoices: async (customer) => { read.push(customer); if (stripe.down) throw Error("Stripe is down"); return invoices.filter((i) => i.customer === customer); },
    changes: async (since) => { askedSince.push(since); return changes; },
    invoice: async (id) => one(id)!,
    look: async (id) => one(id) ?? null,
    coupon: async () => ({ id: "half", product: "unica_math" }),
    apply: async (invoice) => { if (!stripe.writes) throw Error("Response lost"); one(invoice.id)!.couponIds = ["half"]; },
  };
  const send = memory.store.command.bind(memory.store);
  const services: Referrals = { store: { ...memory.store, command: (c) => { commands.push(c); return send(c); } }, provider };
  const invoice = (id: string, child: string, over: Partial<ReferralInvoice> = {}) => {
    const item: ReferralInvoice = { id, customer: `cus-${child}`, subscription: `sub-${child}`, status: "paid", cents: 7999, paidCents: 7999, paidAt: Date.now() + 1000,
      actualPayment: true, modeMatches: true, program: true, monthly: true, renewal: true, risk: "clear", couponIds: [], otherDiscount: false, ...over };
    invoices.push(item);
    return item;
  };
  const run = async () => {
    read.length = commands.length = askedSince.length = 0;
    const result = await recoverReferrals(services, () => true);
    const wrote = (action: ReferralCommand["action"]) => commands.filter((c) => c.action === action).map((c) => c.customer);
    return { result, read: [...new Set(read)].sort(), tried: wrote("tried"), checked: wrote("checked") };
  };
  return { memory, services, stripe, invoice, changes, askedSince, run };
}
type Fixture = ReturnType<typeof fixture>;
const draft = { status: "draft" as const, paidCents: 0, paidAt: null, actualPayment: false };
const redeem = async (f: Fixture) => { f.memory.addFamily("friend", "U-FRIEND1", ["friend"]); await applyReferral("friend", "U-FAMILY1", f.services, "https://unica.test"); };
const earnReward = async (f: Fixture) => { await redeem(f); await reconcileReferralInvoice(f.invoice("first", "friend").id, f.services); };
const renew = async (f: Fixture) => { await earnReward(f); const renewal = f.invoice("renewal", "child", draft); await reconcileReferralInvoice(renewal.id, f.services).catch(() => {}); return renewal; };

describe("referral counts after a missed notification", () => {
  const counts = async (f: Fixture) => (await f.services.store.command({ action: "overview", parent: "family" })).overview;
  const openCard = async (f: Fixture) => {
    const work: (() => Promise<void>)[] = [];
    const card = await referralOverview("friend", f.services, "https://unica.test", task => work.push(task));
    expect(card).toMatchObject({ ok: true, overview: { canApply: false, appliedCode: "U-FAMILY1" } });
    expect(work).toHaveLength(1);
    return work[0];
  };

  it("recovers a missed payment exactly once after both the card refresh and the first recovery fail", async () => {
    const f = fixture();
    await redeem(f);
    await f.run();
    vi.setSystemTime(START + RUN_MS);
    f.invoice("missed", "friend");
    f.stripe.down = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const finish = await openCard(f);
    await finish();
    expect(errors).toHaveBeenCalledWith("[referrals] family history not checked", "Stripe is down");
    expect(await f.run()).toMatchObject({ result: { failed: 1 }, checked: [] });
    expect(await counts(f)).toMatchObject({ pendingReferrals: 1, rewardsEarned: 0, rewardsRemaining: 0 });

    f.stripe.down = false;
    for (const run of [2, 3]) {
      vi.setSystemTime(START + run * RUN_MS);
      expect((await f.run()).checked).toContain("cus-friend");
      expect(await counts(f)).toMatchObject({ pendingReferrals: 0, rewardsEarned: 1, rewardsRemaining: 1 });
    }
  });

  it("keeps a refund found without an event when an older card refresh finishes later", async () => {
    const f = fixture();
    await redeem(f);
    const payment = f.invoice("first", "friend");
    await f.run();
    expect(await counts(f)).toMatchObject({ rewardsEarned: 1, rewardsRemaining: 1 });
    vi.setSystemTime(START + RUN_MS - 1000);
    const old = structuredClone(payment);
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    vi.spyOn(f.services.provider, "invoices").mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      return [{ ...old, detail: async () => old }];
    });
    const finish = await openCard(f);
    await started.promise;
    payment.risk = "revoke";
    vi.setSystemTime(START + RUN_MS);
    expect((await f.run()).checked).toContain("cus-friend");
    expect(await counts(f)).toMatchObject({ rewardsRemaining: 0 });
    release.resolve();
    await finish();
    expect(await counts(f)).toMatchObject({ pendingReferrals: 0, rewardsEarned: 1, rewardsRemaining: 0 });
  });
});

describe("how often recovery reads a family from Stripe", () => {
  it("keeps the original expiry if an event leads to a failed read and then disappears", async () => {
    const f = fixture();
    await f.run();
    vi.setSystemTime(START + RUN_MS);
    f.invoice("missed", "child");
    f.changes.push({ customer: "cus-child", at: Date.now() });
    f.stripe.down = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await f.run()).toMatchObject({ result: { failed: 1 }, read: ["cus-child"], checked: [] });
    f.changes.length = 0;
    f.stripe.down = false;
    vi.setSystemTime(START + RECHECK_MS);
    expect((await f.run()).checked).toEqual(["cus-child"]);
    expect(f.memory.snapshot().families[0].hadPaid).toBe(true);
  });
  it("reads a family with nothing waiting once in 3 hours when Stripe lists no change", async () => {
    const f = fixture();
    expect((await f.run()).read).toEqual(["cus-child"]);
    f.invoice("missed", "child");
    vi.setSystemTime(START + RECHECK_MS - 1);
    expect(await f.run()).toEqual({ result: { checked: 0, failed: 0 }, read: [], tried: [], checked: [] });
    vi.setSystemTime(START + RECHECK_MS);
    expect(await f.run()).toMatchObject({ result: { checked: 1, failed: 0 }, read: ["cus-child"] });
    expect(f.memory.snapshot().families[0].hadPaid).toBe(true);
    expect((await f.run()).read).toEqual([]);
  });
  it("checks a payment if the last check expires while Stripe lists events", async () => {
    const f = fixture();
    await f.run();
    f.invoice("missed", "child");
    vi.setSystemTime(START + RECHECK_MS - 500);
    f.services.provider.changes = async () => { vi.setSystemTime(Date.now() + 1000); return []; };
    expect((await f.run()).read).toEqual(["cus-child"]);
    expect(f.memory.snapshot().families[0].hadPaid).toBe(true);
  });
  it("reads a family that used a code on every run until its payment is on record", async () => {
    const f = fixture();
    await redeem(f);
    await f.run();
    for (let n = 0; n < 3; n++) expect((await f.run()).read).toEqual(["cus-friend"]);
    f.invoice("missed", "friend");
    await f.run();
    expect(f.memory.snapshot().rewards.map((r) => r.kind)).toEqual(["incoming", "earned"]);
  });
  it.each<[string, (f: Fixture) => unknown]>([
    ["earned or gave a reward that is not used", earnReward],
    ["has a reward that a refund took back", async (f) => { await earnReward(f); f.services.provider.invoice = async (id) => ({ ...(await f.services.provider.invoices("cus-friend")).find((i) => i.id === id) as ReferralInvoice, risk: "revoke" }); await reconcileReferralInvoice("first", f.services); }],
    ["has a discount that Stripe did not confirm", async (f) => { f.stripe.writes = false; await renew(f); }],
    ["has a discount on an invoice that is not paid", renew],
  ])("reads both families on every run while one of them %s", async (_name, arrange) => {
    const f = fixture();
    await arrange(f);
    for (let n = 0; n < 3; n++) {
      expect((await f.run()).read).toEqual(["cus-child", "cus-friend"]);
      vi.setSystemTime(Date.now() + RUN_MS);
    }
  });
  it("sees a reward that an earlier family's check found in the same run", async () => {
    const f = fixture();
    f.memory.addFamily("friend", "U-FRIEND1", ["friend"]);
    const send = f.services.store.command;
    f.services.store.command = async (c) => { const reply = await send(c); reply.due?.customers.sort((a) => a.parent === "friend" ? -1 : 1); return reply; };
    await redeem(f);
    await f.run();
    f.invoice("missed", "friend");
    const renewal = f.invoice("renewal", "child", draft);
    await f.run();
    expect(renewal.couponIds).toEqual(["half"]);
  });
  it("stops when both families have paid with their discounts", async () => {
    const f = fixture();
    await redeem(f);
    for (const child of ["friend", "child"]) {
      const invoice = f.invoice(`discounted-${child}`, child, draft);
      await reconcileReferralInvoice(invoice.id, f.services);
      expect(invoice.couponIds).toEqual(["half"]);
      Object.assign(invoice, { status: "paid", paidCents: 4000, paidAt: Date.now() + 1000, actualPayment: true });
      await f.run();
    }
    expect(f.memory.snapshot().operations.map((o) => o.state)).toEqual(["used", "used"]);
    expect((await f.run()).read).toEqual([]);
  });
  it("reads a family on every run until a check succeeds", async () => {
    const f = fixture(), logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await f.run();
    vi.setSystemTime(START + RECHECK_MS + 1);
    f.stripe.down = true;
    for (let n = 0; n < 3; n++) expect(await f.run()).toMatchObject({ result: { failed: 1 }, read: ["cus-child"], checked: [] });
    f.stripe.down = false;
    expect(await f.run()).toMatchObject({ result: { checked: 1 }, checked: ["cus-child"] });
    expect((await f.run()).read).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(3);
  });
  it("moves skipped families to the back only when others can be behind them, and never calls them checked", async () => {
    const f = fixture();
    for (let n = 0; n < 6; n++) f.memory.addFamily(`family-${n}`, `U-OTHER0${n}`, [`child-${n}`]);
    await f.run();
    expect(await f.run()).toMatchObject({ read: [], tried: [], checked: [] });
    f.memory.addFamily("eighth", "U-EIGHTH1", ["eighth"]);
    await f.run();
    const idle = vi.spyOn(f.services.store, "idle"), full = await f.run();
    expect(idle).toHaveBeenCalledTimes(1);
    expect(full).toMatchObject({ read: [], checked: [] });
    expect(full.tried).toHaveLength(8);
  });
  it.each<[string, string | null]>([["that family", "cus-child"], ["a customer it does not name", null]])("reads a family on the next run when Stripe lists a change for %s, and only once", async (_name, customer) => {
    const f = fixture();
    await f.run();
    vi.setSystemTime(START + RUN_MS);
    f.invoice("missed", "child");
    f.changes.push({ customer, at: Date.now() });
    vi.setSystemTime(START + 2 * RUN_MS);
    expect((await f.run()).read).toEqual(["cus-child"]);
    expect(f.memory.snapshot().families[0].hadPaid).toBe(true);
    vi.setSystemTime(START + 3 * RUN_MS);
    expect((await f.run()).read).toEqual([]);
  });
  it.each([0, 999])("includes the whole first second of the Stripe overlap when a check ends %i ms into a second", async (offset) => {
    const f = fixture();
    vi.setSystemTime(START + offset);
    await f.run();
    f.changes.push({ customer: "cus-other", at: START + 1 }, { customer: "cus-child", at: START - 5 * MINUTE_MS - 1 });
    vi.setSystemTime(START + RUN_MS);
    expect((await f.run()).read).toEqual([]);
    expect(f.askedSince).toEqual([START + RUN_MS - RECHECK_MS - 5 * MINUTE_MS]);
    f.changes.push({ customer: "cus-child", at: START - 5 * MINUTE_MS });
    expect((await f.run()).read).toEqual(["cus-child"]);
  });
  it.each<[string, (f: Fixture) => unknown, string]>([
    ["are refused", (f) => { f.services.provider.changes = async () => { throw Error("Referral events incomplete"); }; }, "Referral events incomplete"],
    ["are not supported", (f) => { delete f.services.provider.changes; }, "Referral changes unavailable"],
  ])("reads every family when Stripe's changes %s, and asks once", async (_name, arrange, message) => {
    const f = fixture(), logged = vi.spyOn(console, "error").mockImplementation(() => {});
    f.memory.addFamily("other", "U-OTHER01", ["other"]);
    await f.run();
    arrange(f);
    expect(await f.run()).toMatchObject({ result: { checked: 2, failed: 0 }, read: ["cus-child", "cus-other"] });
    expect(logged.mock.calls).toEqual([["[referrals] last checks not checked", message]]);
  });
  it("asks for the last checks once and not for Stripe's changes when no family can be skipped", async () => {
    const f = fixture();
    f.memory.addFamily("other", "U-OTHER01", ["other"]);
    await f.run();
    vi.setSystemTime(START + RECHECK_MS + 1);
    const idle = vi.spyOn(f.services.store, "idle");
    expect((await f.run()).read).toEqual(["cus-child", "cus-other"]);
    expect([idle.mock.calls.length, f.askedSince.length]).toEqual([1, 0]);
  });
  it("asks for Stripe's changes once in a run that asks for the last checks again", async () => {
    const f = fixture();
    for (const n of [1, 2, 3]) f.memory.addFamily(`other-${n}`, `U-OTHER0${n}`, [`other-${n}`]);
    await f.run();
    f.changes.push({ customer: "cus-child", at: START }, { customer: "cus-other-1", at: START });
    const idle = vi.spyOn(f.services.store, "idle");
    expect((await f.run()).read).toEqual(["cus-child", "cus-other-1"]);
    expect([idle.mock.calls.length, f.askedSince.length]).toEqual([2, 1]);
  });
  it("reads every family when the last checks cannot be read", async () => {
    const f = fixture(), logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await f.run();
    f.services.store.idle = async () => { throw Error("Referral last checks: 57P01"); };
    expect(await f.run()).toMatchObject({ result: { checked: 1, failed: 0 }, read: ["cus-child"], checked: ["cus-child"] });
    expect(logged).toHaveBeenCalledWith("[referrals] last checks not checked", "Referral last checks: 57P01");
  });
});

describe("which families the database calls idle", () => {
  const used = { started_at: "2026-12-01T00:00:00Z", referral_entitlements: [{ child_id: "child", used_at: "2026-12-02T00:00:00Z", referral_operations: [{ state: "absent" }, { state: "used" }] }] };
  const detached = { child_id: null, used_at: null, referral_operations: [] };
  const idle = async (family: object, status = 200) => {
    const asked: URLSearchParams[] = [];
    const answer = async (input: RequestInfo | URL) => { asked.push(new URL(String(input)).searchParams); return Response.json(status === 200 ? [{ customer: "cus", checked_at: "2026-12-10T00:00:00.5+00:00", family: { referrer: null, first_invoice: null, moved: [], got: [], gave: [], ...family } }] : family, { status }); };
    const db = createClient<Database>("http://db.test", "key", { auth: { persistSession: false }, global: { fetch: answer } });
    return { idle: [...await referralStore(db).idle(["cus", "other"], START)].map(([customer, at]) => [customer, new Date(at).toISOString()]), asked: asked[0] };
  };
  it("asks only for the given customers with a check since the given time", async () => {
    const { asked } = await idle({});
    expect([asked.get("customer"), asked.get("checked_at")]).toEqual(["in.(cus,other)", `gte.${new Date(START).toISOString()}`]);
  });
  it.each<[string, object]>([
    ["no referral", {}],
    ["a code and a first payment", { referrer: "account", first_invoice: "in", got: [used], gave: [used, used] }],
    ["a reward whose only child was deleted", { got: [{ ...used, referral_entitlements: [detached] }] }],
    ["a returned reward whose replacement was used", { gave: [{ ...used, referral_entitlements: [detached, ...used.referral_entitlements] }] }],
    ["a reward that moved away before its last check", { moved: [{ applied_at: "2026-12-09T23:59:59Z" }, { applied_at: null }] }],
  ])("counts a family with %s", async (_name, family) => { expect((await idle(family)).idle).toEqual([["cus", "2026-12-10T00:00:00.500Z"]]); });
  const waiting: [string, object][] = [
    ["reserved for a deleted child", { ...used, referral_entitlements: [{ ...detached, referral_operations: [{ state: "reserved" }] }] }],
    ["not started", { started_at: null, referral_entitlements: [] }],
    ["unused for one child", { ...used, referral_entitlements: [...used.referral_entitlements, { child_id: "other", used_at: null, referral_operations: [] }] }],
    ...["reserved", "applied"].map((state): [string, object] => [`used, with another discount ${state}`, { ...used, referral_entitlements: [{ ...used.referral_entitlements[0], referral_operations: [{ state }] }] }]),
  ];
  it.each([["a code and no payment", { referrer: "account" }], ["a reward that moved away since its last check", { moved: [{ applied_at: null }, { applied_at: "2026-12-10T00:00:01Z" }] }], ...waiting.flatMap(([name, reward]): [string, object][] => [[`an earned reward ${name}`, { got: [used, reward] }], [`a given reward ${name}`, { gave: [used, reward] }]])])("leaves out a family with %s", async (_name, family) => {
    expect((await idle(family)).idle).toEqual([]);
  });
  it("refuses an answer that it cannot read", async () => {
    await expect(idle({ code: "42501", message: "denied" }, 403)).rejects.toThrow("Referral last checks: 42501");
  });
});
