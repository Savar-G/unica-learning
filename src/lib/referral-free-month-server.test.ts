import { describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

// The live reads behind "Your free month stays." (Cedric, 2026-12-12): card_setups, report_checkout_billing,
// Stripe's customer for an unversioned save, and family_plan_offer's window, "unknown" included.

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => null }));
const { oldOfferFreeMonth } = await import("@/lib/referral-free-month-server");

type Card = { id: string; child_id: string; stripe_customer_id: string | null };
function live(cards: Card[], billing: Record<string, unknown>, window: unknown, metadata: Record<string, string> = {}) {
  const query = { select: () => query, eq: () => query, not: () => query, order: () => query, then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: cards, error: null }).then(ok) };
  const rpc = vi.fn(async (name: string, args: { p_card?: string }) =>
    name === "report_checkout_billing" ? { data: billing[args.p_card!], error: null }
      : name === "family_plan_offer" ? { data: { monthly_cents: 4999, window }, error: null }
      : { data: null, error: { message: `unexpected ${name}` } });
  const retrieve = vi.fn(async () => ({ deleted: false, metadata }));
  const db = { from: () => query, rpc } as unknown as SupabaseClient<Database>;
  const client = { customers: { retrieve } } as unknown as Stripe;
  return { keeps: oldOfferFreeMonth(db, client), rpc, retrieve };
}

describe("the live free-month read", () => {
  it.each([["new", true], ["open", true], ["unknown", true], ["ended", false]] as const)("an old-offer family whose window is %s keeps it: %s", async (window, expected) => {
    const { keeps } = live([{ id: "card-1", child_id: "child-1", stripe_customer_id: "cus_1" }], { "card-1": { status: "legacy", explicit: true } }, window);
    expect(await keeps("parent")).toBe(expected);
  });

  it("a family with no saved card never reads the window", async () => {
    const { keeps, rpc } = live([], {}, "new");
    expect(await keeps("parent")).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a card saved under the new checkout does not keep it", async () => {
    const { keeps } = live([{ id: "card-1", child_id: "child-1", stripe_customer_id: "cus_1" }], { "card-1": { status: "final", id: "a", paymentMethod: "pm" } }, "new");
    expect(await keeps("parent")).toBe(false);
  });

  it("reads Stripe once per customer for unversioned saves", async () => {
    const cards = [{ id: "card-1", child_id: "child-1", stripe_customer_id: "cus_1" }, { id: "card-2", child_id: "child-2", stripe_customer_id: "cus_1" }];
    const { keeps, retrieve } = live(cards, { "card-1": { status: "legacy" }, "card-2": { status: "legacy" } }, "new", { v2_attempt_id: "attempt" });
    expect(await keeps("parent")).toBe(false);
    expect(retrieve).toHaveBeenCalledTimes(1);
  });
});
