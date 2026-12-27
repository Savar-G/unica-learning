import Stripe from "stripe";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("./stripe", () => ({ stripeWithin: vi.fn() }));
import { stripeWithin } from "./stripe";
import { assessmentReceipts, syncReceipts } from "./assessment-revenue-server";

const due = { attempt: "a", customer: "cus_1", subscription: "sub_1", observed_at: "2026-12-18T18:00:00Z" };
const paidAt = Date.parse("2026-12-17T18:00:00Z") / 1000;

function provider(overrides: Record<string, unknown> = {}, refund = 0, disputed = false, captured = 7999) {
  const client = new Stripe("sk_test_fixture", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.method ?? "GET").toBe("GET");
    const list = (data: unknown[]) => Response.json({ data, has_more: false });
    if (url.pathname === "/v1/invoices") {
      if (url.searchParams.get("subscription") === "sub_failed") return Response.json({ error: { message: "Unavailable" } }, { status: 400 });
      if (url.searchParams.has("created[gte]") && Number(overrides.created) < Number(url.searchParams.get("created[gte]"))) return list([]);
      expect(url.searchParams.get("subscription")).toBe(due.subscription);
      expect(url.searchParams.get("customer")).toBe(due.customer);
      return list([{ id: "in_1", status: "paid", amount_paid: 7999, currency: "cad", livemode: true, customer: due.customer,
        parent: { subscription_details: { subscription: due.subscription } }, status_transitions: { paid_at: paidAt }, ...overrides }]);
    }
    if (url.pathname === "/v1/invoice_payments") return list([{ id: "ip_1", status: "paid", amount_paid: 7999, payment: { type: "charge", charge: "ch_1" } }]);
    if (url.pathname === "/v1/charges/ch_1") return Response.json({
      id: "ch_1", livemode: true, customer: due.customer, paid: true, status: "succeeded", captured: true, amount_captured: captured, amount_refunded: refund,
    });
    if (url.pathname === "/v1/disputes") return list(disputed ? [{ livemode: true, status: "needs_response" }] : []);
    throw new Error("Unexpected payment request");
  }) });
  return client;
}

it("reads captured CAD after refunds with no payment writes", async () => {
  expect(await assessmentReceipts(provider({}, 1200), due)).toEqual([{ invoice: "in_1", paid_at: "2026-12-17T18:00:00.000Z", net_cents: 6799 }]);
});
it.each([{ status: "open" }, { currency: "eur" }, { amount_paid: 0 }, { status_transitions: { paid_at: paidAt + 86401 } }])("excludes ineligible invoices %o", async invoice => {
  expect(await assessmentReceipts(provider(invoice), due)).toEqual([]);
});
it("counts a US dollar invoice in Canadian dollars", async () => {
  expect(await assessmentReceipts(provider({ currency: "usd", amount_paid: 5599 }, 0, false, 5599), due, { usdToCad: 1.4 })).toEqual([{ invoice: "in_1", paid_at: "2026-12-17T18:00:00.000Z", net_cents: 7839 }]);
});
it.each([{ customer: "cus_other" }, { parent: { subscription_details: { subscription: "sub_other" } } }, { livemode: false }])("fails closed for %o", async invoice => {
  await expect(assessmentReceipts(provider(invoice), due)).rejects.toThrow();
});
it("replaces previously counted receipts with zero on full refund or dispute", async () => {
  for (const client of [provider({}, 7999), provider({}, 0, true)]) {
    expect(await assessmentReceipts(client, due)).toMatchObject([{ invoice: "in_1", net_cents: 0 }]);
  }
});

it("gives each plan its own deadline and saves the sibling payment when one lookup fails", async () => {
  const rpc = vi.fn().mockResolvedValue({ error: null });
  vi.mocked(stripeWithin).mockReset().mockReturnValue(provider());
  await expect(syncReceipts({ rpc } as unknown as Parameters<typeof syncReceipts>[0], "parent", [
    { ...due, attempt: "failed", subscription: "sub_failed" }, due,
  ])).rejects.toThrow();
  expect(stripeWithin).toHaveBeenCalledTimes(2);
  const [first, second] = vi.mocked(stripeWithin).mock.calls;
  expect(first[0]).not.toBe(second[0]);
  expect(rpc).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenCalledWith("save_assessment_receipts", expect.objectContaining({ p_attempt: "a", p_subscription: "sub_1" }));
});

it("counts late payments and reconciles a historic first receipt even on old invoices", async () => {
  const created = paidAt - 150 * 86400;
  expect(await assessmentReceipts(provider({ created }), due)).toMatchObject([{ net_cents: 7999 }]);
  expect(await assessmentReceipts(provider({ created, status_transitions: { paid_at: created } }, 7999), due))
    .toMatchObject([{ net_cents: 0 }]);
});

it("allocates only the invoice share of a refund on a shared charge", async () => {
  expect(await assessmentReceipts(provider({}, 2000, false, 15998), due)).toMatchObject([{ net_cents: 6999 }]);
  expect(await assessmentReceipts(provider({}, 10000, false, 15998), due)).toMatchObject([{ net_cents: 2999 }]);
});
