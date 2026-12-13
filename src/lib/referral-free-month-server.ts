import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { familyPlanWindow } from "@/lib/family-plan-offer-server";
import { keepsOldFreeMonth } from "@/lib/referral-free-month";
import { legacyReportCardStatus, reportCheckoutBilling } from "@/lib/report-checkout-store";

/** The live reads for keepsOldFreeMonth: card_setups, report_checkout_billing, Stripe's customer, family_plan_offer. */
export function oldOfferFreeMonth(db: SupabaseClient<Database>, client: Stripe) {
  return (parent: string) => {
    // One Stripe read per customer, even when two old-offer cards share it.
    const customers = new Map<string, Promise<string>>();
    return keepsOldFreeMonth(parent, {
      async savedCards(id) {
        const { data, error } = await db.from("card_setups").select("id, child_id, stripe_customer_id")
          .eq("parent_id", id).not("card_saved_at", "is", null).order("card_saved_at").order("id");
        if (error) throw new Error(`Free month cards: ${error.message}`);
        return data.map(row => ({ card: row.id, child: row.child_id, customer: row.stripe_customer_id }));
      },
      billing: card => reportCheckoutBilling(db, card),
      legacyCard: customer => {
        if (!customers.has(customer)) customers.set(customer, legacyReportCardStatus(client, customer));
        return customers.get(customer)!;
      },
      window: (id, child) => familyPlanWindow(db, id, child),
    });
  };
}
