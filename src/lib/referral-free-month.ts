import type { FamilyPlanOffer } from "@/lib/family-plan-words";

export interface FreeMonthCard { card: string; child: string; customer: string | null }

export interface FreeMonthReads {
  savedCards(parent: string): Promise<FreeMonthCard[]>;
  billing(card: string): Promise<{ status: string; explicit?: true }>;
  legacyCard(customer: string): Promise<string>;
  window(parent: string, child: string): Promise<FamilyPlanOffer["window"] | null>;
}

export async function keepsOldFreeMonth(parent: string, reads: FreeMonthReads): Promise<boolean> {
  try {
    const cards = await reads.savedCards(parent);
    const billings = await Promise.all(cards.map(card => reads.billing(card.card)));
    for (const [index, card] of cards.entries()) {
      const billing = billings[index]!;
      if (billing.status !== "legacy") continue;
      if (billing.explicit !== true && (!card.customer || await reads.legacyCard(card.customer) !== "allowed")) continue;
      const window = await reads.window(parent, card.child);
      return window !== null && window !== "ended";
    }
    return false;
  } catch { return false; }
}
