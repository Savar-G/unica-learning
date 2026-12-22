import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
vi.mock("server-only", () => ({}));
import { SIGNUP_COUPON_ID, signupDiscount } from "@/lib/signup-discount-server";

const COUPON = { id: SIGNUP_COUPON_ID, valid: true, percent_off: 50, amount_off: null, duration: "once", applies_to: { products: ["unica_math"] } };
function world({ promo = "STMATTHEWS" as string | null, window = "none", paid = {} as Record<string, number[]>, coupon = COUPON as object | null, hadPaid = null as boolean | null, usedBy = null as string | null, failing = "" } = {}) {
  const writes: string[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic", { auth: { persistSession: false, autoRefreshToken: false }, db: { retry: false }, global: { fetch: async (input) => {
    const url = new URL(String(input));
    if (failing && url.pathname.endsWith(failing)) return Response.json({ message: "down" }, { status: 503 });
    if (url.pathname.endsWith("/family_signup_promo")) return Response.json(promo);
    if (url.pathname.endsWith("/family_plan_offer_v2")) return Response.json({ monthly_cents: 7999, window, ends_at: window === "open" ? "2027-01-10T00:00:00Z" : null });
    if (url.pathname.endsWith("/referral_accounts")) return Response.json(hadPaid === null && !usedBy ? [] : [{ had_paid: hadPaid === true, signup_start_key: usedBy && "start" }]);
    if (url.pathname.endsWith("/plan_starts")) return Response.json(usedBy === "deleted" ? [] : [{ state: usedBy }]);
    if (url.pathname.endsWith("/card_setups")) return Response.json(url.searchParams.has("parent_id") ? [{ stripe_customer_id: "cus" }, { stripe_customer_id: "cus_sibling" }] : [{ parent_id: "parent", child_id: "child" }]);
    return Response.json([]);
  } } });
  const s = new Stripe("sk_test_signup", { maxNetworkRetries: 0, httpClient: Stripe.createFetchHttpClient(async (input, init) => {
    const url = new URL(String(input));
    if ((init?.method ?? "GET") !== "GET") writes.push(url.pathname);
    if (url.pathname === "/v1/invoices") return Response.json({ data: (paid[url.searchParams.get("customer") ?? ""] ?? []).map((amount_paid, i) => ({ id: `in_${i}`, amount_paid })), has_more: false });
    if (url.pathname === `/v1/coupons/${SIGNUP_COUPON_ID}`) return coupon ? Response.json(coupon) : Response.json({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such coupon" } }, { status: 404 });
    throw new Error(`Unexpected ${url.pathname}`);
  }) });
  return { writes, ask: (purpose: "initial" | "restart" = "initial") => signupDiscount(db, s, { customer: "cus", purpose }) };
}

it("finds the St. Matthew's discount for a family that has not paid yet", async () => {
  expect(await world().ask()).toEqual({ coupon: SIGNUP_COUPON_ID });
  expect(await world({ paid: { cus: [0] } }).ask("restart")).toEqual({ coupon: SIGNUP_COUPON_ID });
});
it("leaves every other family alone", async () => {
  expect(await world({ promo: null, coupon: null }).ask()).toBeNull();
  expect(await world({ paid: { cus_sibling: [0, 7999] }, coupon: null }).ask()).toBeNull();
});
it("is used once, also after the child whose first payment had it was deleted", async () => {
  expect(await world({ hadPaid: true }).ask()).toBeNull();
  expect(await world({ hadPaid: false }).ask()).toEqual({ coupon: SIGNUP_COUPON_ID });
});
it("counts as used from the start that took it, before the payment is recorded and after that child was deleted", async () => {
  expect(await world({ usedBy: "started" }).ask()).toBeNull();
  expect(await world({ usedBy: "deleted" }).ask("restart")).toBeNull();
  expect(await world({ usedBy: "open" }).ask()).toEqual({ coupon: SIGNUP_COUPON_ID });
});
it.each(["refused", "team_ended"])("stays available when the start that held it closes without a plan between the two reads: %s", async (state) => {
  for (const purpose of ["initial", "restart"] as const) {
    expect(await world({ hadPaid: false }).ask(purpose)).toEqual({ coupon: SIGNUP_COUPON_ID });
    expect(await world({ usedBy: state }).ask(purpose)).toEqual({ coupon: SIGNUP_COUPON_ID });
  }
});
it.each([
  null, { ...COUPON, valid: false }, { ...COUPON, percent_off: 40 }, { ...COUPON, amount_off: 500, percent_off: null },
  { ...COUPON, duration: "forever" }, { ...COUPON, applies_to: { products: ["another"] } },
])("reports the discount missing and creates nothing in Stripe: %j", async (coupon) => {
  const w = world({ coupon });
  expect(await w.ask()).toBe("missing");
  expect(w.writes).toEqual([]);
});
it.each(["new", "open"])("does not start a first plan whose first payment comes after a free month: %s", async (window) => {
  expect(await world({ window }).ask()).toBe("missing");
  expect(await world({ window }).ask("restart")).toEqual({ coupon: SIGNUP_COUPON_ID });
});
it.each(["/family_signup_promo", "/card_setups", "/referral_accounts", "/plan_starts"])("stops instead of guessing when %s cannot be read", async (failing) => {
  await expect(world({ failing, usedBy: "started" }).ask()).rejects.toThrow("Sign-up discount");
});
