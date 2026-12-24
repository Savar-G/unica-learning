import "server-only";
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { readFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import { hasFreeMonth } from "@/lib/family-plan-words";
import { referralPages } from "@/lib/referral-stripe";
import { ST_MATTHEWS_PROMO_CODE } from "@/lib/signup-promo";
import { CARD_READ } from "@/lib/stripe-subscriptions";
import { PLAN_PRODUCT } from "@/lib/subscription-plan";

export const SIGNUP_COUPON_ID = "unica-st-matthews-half-v1";

async function signupCoupon(s: Stripe): Promise<{ coupon: string } | "missing"> {
  let coupon: Stripe.Coupon;
  try { coupon = await s.coupons.retrieve(SIGNUP_COUPON_ID, { expand: ["applies_to"] }, CARD_READ); }
  catch (e) {
    if (e instanceof Stripe.errors.StripeInvalidRequestError && e.code === "resource_missing") return "missing";
    throw e;
  }
  const products = coupon.applies_to?.products;
  const exact = coupon.valid && coupon.percent_off === 50 && coupon.amount_off === null && coupon.duration === "once"
    && (!products || products.includes(PLAN_PRODUCT.id));
  return exact ? { coupon: coupon.id } : "missing";
}

export async function signupDiscount(db: SupabaseClient<Database>, s: Stripe, input: { customer: string; purpose: "initial" | "restart" }): Promise<{ coupon: string } | "missing" | null> {
  const owner = await db.from("card_setups").select("parent_id, child_id").eq("stripe_customer_id", input.customer).maybeSingle();
  if (owner.error || !owner.data) throw new Error("Sign-up discount owner unreadable");
  const { parent_id: parent, child_id: child } = owner.data;
  const promo = await db.rpc("family_signup_promo", { p_parent: parent });
  if (promo.error) throw new Error(`Sign-up discount: ${promo.error.message}`);
  if (promo.data !== ST_MATTHEWS_PROMO_CODE) return null;
  const account = await db.from("referral_accounts").select("had_paid, signup_start_key").eq("parent_id", parent).maybeSingle();
  if (account.error) throw new Error(`Sign-up discount history: ${account.error.message}`);
  if (account.data?.had_paid) return null;
  if (account.data?.signup_start_key) {
    const start = await db.from("plan_starts").select("state").eq("start_key", account.data.signup_start_key).maybeSingle();
    if (start.error) throw new Error(`Sign-up discount start: ${start.error.message}`);
    if (!start.data || start.data.state === "started") return null;
  }
  const cards = await db.from("card_setups").select("stripe_customer_id").eq("parent_id", parent).not("stripe_customer_id", "is", null);
  if (cards.error) throw new Error(`Sign-up discount customers: ${cards.error.message}`);
  for (const { stripe_customer_id: customer } of cards.data) {
    if (!customer) continue;
    const paid = await referralPages((after) => s.invoices.list({ customer, status: "paid", limit: 100, ...(after ? { starting_after: after } : {}) }, CARD_READ));
    if (paid.some((invoice) => invoice.amount_paid > 0)) return null;
  }
  if (input.purpose === "initial" && hasFreeMonth(await readFamilyPlanOffer(db, parent, child))) return "missing";
  return signupCoupon(s);
}
