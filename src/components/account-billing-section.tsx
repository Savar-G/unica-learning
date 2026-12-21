import { AccountBilling } from "@/components/account-billing";
import { UpdateCard } from "@/components/account-plan";
import { BillingPlans } from "@/components/parent-plan-view";
import { canUpdateCard, loadFamilyBilling, type FamilyBilling } from "@/lib/billing";
import { liveFamilyBilling } from "@/lib/billing-server";
import type { FamilyZone } from "@/lib/family-time";
import type { ClosedPlan } from "@/lib/plan-access";

export function familyBilling(parent: string): Promise<FamilyBilling> {
  const seams = liveFamilyBilling();
  return seams ? loadFamilyBilling(parent, seams) : Promise.resolve({ state: "unavailable" });
}

export async function BillingSection({ billing, zone }: { billing: Promise<FamilyBilling>; zone: FamilyZone }) {
  return <AccountBilling billing={await billing} zone={zone} />;
}

export async function BillingCardUpdate({ billing, cardId, name }: { billing: Promise<FamilyBilling>; cardId: string; name: string }) {
  const family = await billing;
  const plan = family.state === "loaded" ? family.plans.find(row => row.cardId === cardId)?.plan : null;
  return plan && canUpdateCard(plan) ? <UpdateCard cardId={cardId} name={name} /> : null;
}

export async function BillingOnlyPlans({ billing, shown, zone, closed }: { billing: Promise<FamilyBilling>; shown: readonly string[]; zone: FamilyZone; closed?: ClosedPlan | null }) {
  const family = await billing;
  if (family.state !== "loaded") return null;
  const rows = family.plans.filter(row => row.cardId && !shown.includes(row.cardId));
  return rows.length > 0 ? <BillingPlans rows={rows} zone={zone} closed={closed} /> : null;
}
