import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BillingCardUpdate, BillingOnlyPlans, BillingSection, familyBilling } from "@/components/account-billing-section";
import { CardNote, ParentPlanView } from "@/components/parent-plan-view";
import { familyZone, oldestChildRegion } from "@/lib/family-time";
import { pageMetadata } from "@/lib/metadata";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { PlanClosedNote, closedNoteFor } from "@/components/plan-closed-note";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { familyPendingControls } from "@/lib/plan-controls-server";
import { familyPlans } from "@/lib/parent-plan-server";
import { cardUpdateReturn } from "@/lib/parent-shell";
import { parentId, sessionClient } from "@/lib/supabase-auth";

export const metadata = pageMetadata({ path: "/account/plan", title: "Plan and billing", description: "Your plan, your invoices and your card.", index: false });

export default async function PlanPage({ searchParams }: PageProps<"/account/plan">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect("/sign-in?next=/account/plan");
  const [{ card, retryCard }, { data: family }, { data: kids }, plans, dashboard] = await Promise.all([
    searchParams,
    db.from("parents").select("postal, time_zone").maybeSingle(),
    db.from("children").select("id, created_at, province, country, subdivision").order("created_at").order("id"),
    familyPlans(parent),
    parentDashboard(),
  ]);
  const zone = familyZone({ timeZone: family?.time_zone ?? null, postal: family?.postal ?? null, ...oldestChildRegion(kids ?? []) });
  const manage = !!dashboard || await planManagementAccess(parent);
  const billing = manage ? familyBilling(parent) : null;
  const pending = manage && plans ? await familyPendingControls(parent, plans.map(plan => plan.cardId)) : new Map();
  const note = await closedNoteFor(parent, !!dashboard), closed = note?.closed ?? null;
  return <ParentPlanView plans={plans} zone={zone} controls={manage} pending={pending} closed={closed} note={note ? <PlanClosedNote closed={note.closed} dashboardOpen={note.dashboardOpen} on="plan" /> : undefined}
    notice={manage ? <CardNote card={card} retryCard={cardUpdateReturn(retryCard)} /> : undefined}
    cardUpdate={billing ? row => <Suspense fallback={null}><BillingCardUpdate billing={billing} cardId={row.cardId} name={row.childName} /></Suspense> : undefined}
    more={billing ? <Suspense fallback={null}><BillingOnlyPlans billing={billing} shown={plans?.map(row => row.cardId) ?? []} zone={zone} closed={closed} /></Suspense> : undefined}
    billing={billing ? <Suspense fallback={<p role="status">Loading billing...</p>}><BillingSection billing={billing} zone={zone} /></Suspense> : undefined} />;
}
