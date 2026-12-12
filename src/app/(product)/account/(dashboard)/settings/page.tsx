import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BillingSection } from "@/components/account-billing-section";
import { ParentAccountSettings } from "@/components/parent-account-settings";
import { familyZone, oldestChildRegion } from "@/lib/family-time";
import { pageMetadata } from "@/lib/metadata";
import { PlanClosedNote, closedNoteFor } from "@/components/plan-closed-note";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { childDetails } from "@/components/account-child-details";
import { ACCOUNT_PATH, cardUpdateReturn } from "@/lib/parent-shell";
import { familyRegion } from "@/lib/child-region";
import { parentId, sessionClient } from "@/lib/supabase-auth";

export const metadata = pageMetadata({ path: ACCOUNT_PATH, title: "Your account", description: "Your plan, your invoices, your password and your PIN.", index: false });

// The Account tab (#551, #554): each child's plan and next charge, the family's invoices, the card update, and the family's
// links from Parent home. Cancel stays on the plan page (D-222). A family whose plan stopped has no dashboard frame, and gets
// this page alone with a plain note, so it can pay or leave. Any other family the dashboard does not open to goes to Parent
// home, which has these links, and no billing read runs for it.
export default async function AccountSettings({ searchParams }: PageProps<"/account/settings">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${ACCOUNT_PATH}`);
  const dashboard = await parentDashboard();
  if (!dashboard && !(await planManagementAccess(parent))) redirect("/account");
  const [{ card, retryCard }, { data: family }, { data: kids }, { data: cards }] = await Promise.all([
    searchParams,
    db.from("parents").select("postal, time_zone, phone").maybeSingle(),
    db.from("children").select("id, created_at, province, country, subdivision").order("created_at").order("id"),
    db.from("card_setups").select("card_saved_at"),
  ]);
  const zone = familyZone({ timeZone: family?.time_zone ?? null, postal: family?.postal ?? null, ...oldestChildRegion(kids ?? []) });
  // Only a stopped family reads the note, whatever opens the dashboard (#709); a marked family reads none.
  const note = await closedNoteFor(parent, !!dashboard), closed = note?.closed ?? null;
  const snapshot = crypto.randomUUID();
  return <ParentAccountSettings note={note ? <PlanClosedNote closed={note.closed} dashboardOpen={note.dashboardOpen} on="account" /> : undefined} card={card} retryCard={cardUpdateReturn(retryCard)} hasCard={!!cards?.some(c => c.card_saved_at)} region={familyRegion(kids ?? [])}
    snapshot={snapshot} details={await childDetails(db, snapshot)} mobile={family?.phone ?? null}
    billing={<Suspense fallback={<p role="status">Loading billing...</p>}><BillingSection parent={parent} zone={zone} closed={closed} /></Suspense>} />;
}
