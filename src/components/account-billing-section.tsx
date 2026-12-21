import { AccountBilling } from "@/components/account-billing";
import { loadFamilyBilling, type FamilyBilling } from "@/lib/billing";
import { liveFamilyBilling } from "@/lib/billing-server";
import type { FamilyZone } from "@/lib/family-time";

export function familyBilling(parent: string): Promise<FamilyBilling> {
  const seams = liveFamilyBilling();
  return seams ? loadFamilyBilling(parent, seams) : Promise.resolve({ state: "unavailable" });
}

export async function BillingSection({ billing, zone }: { billing: Promise<FamilyBilling>; zone: FamilyZone }) {
  return <AccountBilling billing={await billing} zone={zone} />;
}
