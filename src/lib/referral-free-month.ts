import type { FamilyPlanOffer } from "@/lib/family-plan-words";

/** One saved card of the family, as card_setups holds it. */
export interface FreeMonthCard { card: string; child: string; customer: string | null }

/** The reads that decide whether a family still has the old offer's free month. Each is an existing rule, reused as is. */
export interface FreeMonthReads {
  /** The family's card_setups rows with a saved card. */
  savedCards(parent: string): Promise<FreeMonthCard[]>;
  /** report_checkout_billing: "legacy" is a save under the old free-month terms; "explicit" when the row records v1. */
  billing(card: string): Promise<{ status: string; explicit?: true }>;
  /** An unversioned legacy save needs Stripe's own evidence that no v2 Checkout won the card (as the admin plan start checks). */
  legacyCard(customer: string): Promise<string>;
  /** family_plan_offer's window for the family: "ended" means the free month is used up. */
  window(parent: string, child: string): Promise<FamilyPlanOffer["window"] | null>;
}

/**
 * True only for a family that saved a card under the old free-month offer and has not used that month up
 * (Cedric, 2026-12-08 and 2026-12-12). Every other family, and any read that fails, gets false: the page then
 * makes no free-month promise.
 */
export async function keepsOldFreeMonth(parent: string, reads: FreeMonthReads): Promise<boolean> {
  try {
    const cards = await reads.savedCards(parent);
    // The billing reads are independent, so they run together; Stripe and the window are read only for the deciding card.
    const billings = await Promise.all(cards.map(card => reads.billing(card.card)));
    for (const [index, card] of cards.entries()) {
      const billing = billings[index]!;
      if (billing.status !== "legacy") continue;
      if (billing.explicit !== true && (!card.customer || await reads.legacyCard(card.customer) !== "allowed")) continue;
      // The free month is the family's window, so the first old-offer card decides.
      const window = await reads.window(parent, card.child);
      return window !== null && window !== "ended";
    }
    return false;
  } catch { return false; }
}
