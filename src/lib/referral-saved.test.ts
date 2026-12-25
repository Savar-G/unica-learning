import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { Database } from "@/lib/database";
import { referralStore } from "@/lib/referral-store";
import { applyReferral, recordReferralInvoice, reconcileReferralInvoice, referralOverview, type ReferralInvoice, type ReferralProvider, type Referrals } from "@/lib/referrals";
import { memoryReferrals } from "@/lib/referrals-memory";

const origin = "https://unica.test", NOW = 1_800_000_000_000;
function fixture() {
  const memory = memoryReferrals(() => NOW), invoices: ReferralInvoice[] = [];
  memory.addFamily("friend", "U-FRIEND1", ["friend"]);
  memory.addFamily("family", "U-FAMILY1", ["child"]);
  memory.addFamily("fresh", "U-FRESH01", []);
  const stripe = { open: true, down: false }, waiting: (() => void)[] = [];
  const answer = async <T>(value: () => T) => {
    if (!stripe.open) await new Promise<void>((resolve) => { waiting.push(resolve); });
    if (stripe.down) throw Error("Stripe is down");
    return value();
  };
  const one = (id: string) => invoices.find((i) => i.id === id);
  const provider: ReferralProvider = {
    familyCustomers: () => answer(() => []),
    invoices: (customer) => answer(() => invoices.filter((i) => i.customer === customer)),
    invoice: (id) => answer(() => one(id)!),
    look: (id) => answer(() => one(id) ?? null),
    coupon: async () => ({ id: "half", product: "unica_math" }),
    apply: async (invoice) => { one(invoice.id)!.couponIds = ["half"]; },
  };
  const services: Referrals = { store: memory.store, provider };
  const invoice = (id: string, child: string, over: Partial<ReferralInvoice> = {}) => {
    const item: ReferralInvoice = { id, customer: `cus-${child}`, subscription: `sub-${child}`, status: "paid", cents: 7999, paidCents: 7999, paidAt: NOW + 1000,
      actualPayment: true, modeMatches: true, program: true, monthly: true, renewal: true, risk: "clear", couponIds: [], otherDiscount: false, ...over };
    invoices.push(item);
    return item;
  };
  const pay = (id: string, child: string, paidAt = NOW + 1000) => recordReferralInvoice(invoice(id, child, { paidAt }), services);
  const get = (parent: string) => {
    const work: (() => Promise<void>)[] = [];
    return { answer: referralOverview(parent, services, origin, (w) => { work.push(w); }), finish: () => Promise.all(work.map((w) => w())) };
  };
  const whileStripeHangs = async (parent = "family") => {
    stripe.open = false;
    const { answer: pending, finish } = get(parent);
    const shown = await Promise.race([pending, new Promise<"waits">((resolve) => setTimeout(() => resolve("waits"), 20))]);
    stripe.open = true;
    for (const go of waiting.splice(0)) go();
    const result = await pending;
    await finish();
    return { shown, result };
  };
  return { memory, services, stripe, invoice, pay, get, whileStripeHangs };
}
type Fixture = ReturnType<typeof fixture>;
const draft = { status: "draft" as const, paidCents: 0, paidAt: null, actualPayment: false };
const earnReward = async (f: Fixture) => {
  await f.pay("own", "child");
  await applyReferral("friend", "U-FAMILY1", f.services, origin);
  await f.pay("theirs", "friend", NOW + 2000);
};

describe("the referral card without a wait for Stripe", () => {
  it.each<[string, string, (f: Fixture) => unknown]>([
    ["has no Stripe customer", "fresh", () => {}],
    ["has a payment on record", "family", (f) => f.pay("own", "child")],
    ["has a code", "family", (f) => applyReferral("family", "U-FRIEND1", f.services, origin)],
    ["has a reward that waits", "family", earnReward],
  ])("gives a family that %s the same answer as the full read", async (_name, parent, arrange) => {
    const f = fixture();
    await arrange(f);
    const { shown } = await f.whileStripeHangs(parent);
    expect(shown).toMatchObject({ ok: true, overview: { canApply: parent === "fresh" } });
    expect(await referralOverview(parent, f.services, origin)).toEqual(shown);
  });

  it.each([true, false])("distinguishes a newly recorded payment from incomplete history while Stripe is slow (paid=%s)", async (paid) => {
    const f = fixture();
    const { store } = f.services;
    const saved = store.saved.bind(store);
    vi.spyOn(store, "saved").mockImplementationOnce(async (parent) => {
      const before = await saved(parent);
      await store.command({ action: "history", parent, customers: [], paid, complete: paid });
      return before;
    });
    expect((await f.whileStripeHangs("fresh")).shown).toMatchObject({ ok: true, overview: { canApply: !paid } });
  });

  it("shows a code applied between the overview and the eligibility recheck", async () => {
    const f = fixture();
    const { store } = f.services;
    await store.command({ action: "history", parent: "fresh", customers: [], complete: false });
    const command = store.command.bind(store);
    vi.spyOn(store, "command").mockImplementation(async (request) => {
      const reply = await command(request);
      if (request.action === "overview" && !reply.overview?.appliedCode) {
        await command({ action: "history", parent: "fresh", customers: [], complete: true });
        await command({ action: "apply", parent: "fresh", code: "U-FRIEND1" });
      }
      return reply;
    });
    expect((await f.whileStripeHangs("fresh")).shown).toMatchObject({
      ok: true, overview: { canApply: false, appliedCode: "U-FRIEND1", benefitApplied: true },
    });
  });

  it("waits for Stripe while a family with a customer and no payment on record could have paid", async () => {
    const f = fixture();
    expect((await f.whileStripeHangs()).shown).toBe("waits");
    f.invoice("not-recorded", "child");
    const { shown, result } = await f.whileStripeHangs();
    expect(shown).toBe("waits");
    expect(result).toMatchObject({ ok: true, overview: { canApply: false } });
  });

  it("shows a code confirmed in another tab while the free-month read stalls", async () => {
    const f = fixture(), offer = Promise.withResolvers<boolean>();
    f.services.freeMonth = () => offer.promise;
    f.stripe.down = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { answer, finish } = f.get("fresh");
      const otherTab = { store: f.services.store, provider: fixture().services.provider };
      expect(await applyReferral("fresh", "U-FRIEND1", otherTab, origin)).toMatchObject({ ok: true });
      offer.reject(Error("Offer unavailable"));
      expect(await answer).toMatchObject({ ok: true, overview: { canApply: false, appliedCode: "U-FRIEND1", benefitApplied: true } });
      await finish();
    } finally { logged.mockRestore(); }
  });

  it.each([true, false])("checks a new customer who paid after the empty history refresh while the offer was loading (final lookup succeeds=%s)", async (readable) => {
    const f = fixture(), offer = Promise.withResolvers<boolean>();
    f.services.freeMonth = () => offer.promise;
    const { store } = f.services, command = store.command.bind(store);
    vi.spyOn(store, "command").mockImplementation(async (request) => {
      const reply = await command(request);
      if (request.action === "history" && !request.customers?.length) {
        f.memory.addChild("fresh", "new");
        await command({ action: "history", parent: "fresh", customers: ["cus-new"], complete: true });
        f.invoice("new-payment", "new");
        if (!readable) vi.spyOn(store, "saved").mockRejectedValueOnce(Error("Final lookup failed"));
        offer.resolve(false);
      }
      return reply;
    });
    const { answer, finish } = f.get("fresh");
    expect(await answer).toMatchObject({ ok: true, overview: { canApply: false } });
    await finish();
  });

  it("waits for Stripe while a reward is on an invoice that could be paid", async () => {
    const f = fixture();
    await earnReward(f);
    const renewal = f.invoice("renewal", "child", draft);
    await reconcileReferralInvoice(renewal.id, f.services);
    Object.assign(renewal, { status: "paid", paidCents: 4000, actualPayment: true, paidAt: NOW + 3000 });
    const { shown, result } = await f.whileStripeHangs();
    expect(shown).toBe("waits");
    expect(result).toMatchObject({ ok: true, overview: { rewardsEarned: 1, rewardsRemaining: 0 } });
  });

  it("still records what Stripe shows after the answer", async () => {
    const f = fixture();
    await applyReferral("family", "U-FRIEND1", f.services, origin);
    f.invoice("not-recorded", "child");
    expect((await f.whileStripeHangs()).shown).not.toBe("waits");
    expect(f.memory.snapshot().rewards.map((r) => r.kind)).toEqual(["incoming", "earned"]);
  });

  it("keeps the answer and the records when the read after it fails", async () => {
    const f = fixture(), logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await f.pay("own", "child");
    const before = f.memory.snapshot();
    f.stripe.down = true;
    const { answer, finish } = f.get("family");
    expect(await answer).toMatchObject({ ok: true, overview: { canApply: false } });
    await finish();
    expect(logged).toHaveBeenCalledWith("[referrals] family history not checked", "Stripe is down");
    expect(f.memory.snapshot()).toEqual(before);
    logged.mockRestore();
  });

  it("does the full read when the saved state cannot be read", async () => {
    const f = fixture();
    f.services.store = { ...f.services.store, saved: async () => { throw Error("Saved state unreadable"); } };
    const { shown, result } = await f.whileStripeHangs("fresh");
    expect(shown).toBe("waits");
    expect(result).toMatchObject({ ok: true, overview: { canApply: true } });
  });

  it("never lets the saved state accept a code", async () => {
    const f = fixture(), saved = vi.fn(async () => ({ codeClosed: false, noCustomer: true, unsettled: false }));
    f.services.store = { ...f.services.store, saved };
    f.invoice("not-recorded", "child");
    expect(await applyReferral("family", "U-FRIEND1", f.services, origin)).toEqual({ ok: false, error: "already_paid" });
    f.stripe.down = true;
    expect(await applyReferral("fresh", "U-FRIEND1", f.services, origin)).toEqual({ ok: false, error: "unavailable" });
    expect(saved).not.toHaveBeenCalled();
  });
});

describe("the saved state of a family", () => {
  const account = { had_paid: false, referrer: null, history_complete: false, referral_customers: [] };
  const family = { created_at: "2026-12-20T00:00:00Z", referral_accounts: null, card_setups: [], referral_operations: [] };
  const read = async (row: object, status = 200) => {
    const urls: URL[] = [];
    const answer = async (input: RequestInfo | URL) => { urls.push(new URL(String(input))); return Response.json(row, { status }); };
    const db = createClient<Database>("http://db.test", "key", { auth: { persistSession: false }, global: { fetch: answer } });
    return { saved: await referralStore(db).saved("parent"), asked: urls[0].searchParams };
  };
  it.each<[string, object, boolean]>([
    ["is new", {}, true],
    ["has a card row without a customer", { card_setups: [{ stripe_customer_id: null }] }, true],
    ["has a customer on a card row", { card_setups: [{ stripe_customer_id: null }, { stripe_customer_id: "cus" }] }, false],
    ["has a customer of a deleted child", { referral_accounts: { ...account, history_complete: true, referral_customers: [{ customer: "cus" }] } }, false],
    ["joined before a deleted child's customer was kept", { created_at: "2026-10-20T00:00:00Z", referral_accounts: account }, false],
    ["joined before that, with a full read since", { created_at: "2026-10-20T00:00:00Z", referral_accounts: { ...account, history_complete: true } }, true],
  ])("tells whether Stripe can know a family that %s", async (_name, over, noCustomer) => {
    expect((await read({ ...family, ...over })).saved).toEqual({ codeClosed: false, noCustomer, unsettled: false });
  });
  it.each([{ had_paid: true }, { referrer: "account" }])("closes the code box for good after %o", async (over) => {
    expect((await read({ ...family, referral_accounts: { ...account, ...over } })).saved.codeClosed).toBe(true);
  });
  it("counts every discount that is not used as unsettled", async () => {
    const { saved, asked } = await read({ ...family, referral_operations: [{ id: "operation" }] });
    expect(saved.unsettled).toBe(true);
    expect([asked.get("id"), asked.get("referral_operations.state")]).toEqual(["eq.parent", "neq.used"]);
  });
  it("refuses an answer that it cannot read", async () => {
    await expect(read({ code: "42501", message: "denied" }, 403)).rejects.toThrow("Referral saved state: 42501");
  });
});
