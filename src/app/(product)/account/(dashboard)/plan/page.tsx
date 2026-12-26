import { redirect } from "next/navigation";
import { AccountBilling } from "@/components/account-billing";
import { familyBilling } from "@/components/account-billing-section";
import { CardNote, ParentPlanView } from "@/components/parent-plan-view";
import { familyZone, oldestChildRegion } from "@/lib/family-time";
import { pageMetadata } from "@/lib/metadata";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { PlanClosedNote, closedNoteFor } from "@/components/plan-closed-note";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { familyPendingControls } from "@/lib/plan-controls-server";
import { familyPlans } from "@/lib/parent-plan-server";
import { cardUpdateReturn } from "@/lib/parent-shell";
import { cardsWaitingForNotice } from "@/lib/plan-agreement-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

export const metadata = pageMetadata({ path: "/account/plan", title: "Plan and billing", description: "Your plan, your invoices and your card.", index: false });

const NONE: ReadonlySet<string> = new Set();

async function waitingForNotice(parent: string): Promise<ReadonlySet<string>> {
  const db = adminClient();
  return db ? cardsWaitingForNotice(db, parent).catch((e: unknown) => {
    console.error("[plan] notice state not read", e instanceof Error ? e.message : "failed");
    return NONE;
  }) : NONE;
}

export default async function PlanPage({ searchParams }: PageProps<"/account/plan">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect("/sign-in?next=/account/plan");
  const access = parentDashboard().then(async dashboard => ({ dashboard, manage: !!dashboard || await planManagementAccess(parent) }));
  const [{ card, retryCard }, { data: family }, { data: kids }, plans, { dashboard, manage }, stored] = await Promise.all([
    searchParams,
    db.from("parents").select("postal, time_zone").maybeSingle(),
    db.from("children").select("id, created_at, province, country, subdivision").order("created_at").order("id"),
    familyPlans(parent),
    access,
    access.then(({ manage }) => (manage ? familyBilling(parent) : null)),
  ]);
  const zone = familyZone({ timeZone: family?.time_zone ?? null, postal: family?.postal ?? null, ...oldestChildRegion(kids ?? []) });
  const [pending, note, unagreed] = await Promise.all([
    manage && plans ? familyPendingControls(parent, plans.map(plan => plan.cardId)) : new Map(),
    closedNoteFor(parent, !!dashboard),
    plans?.some(({ plan }) => plan.kind === "not_started") ? waitingForNotice(parent) : NONE,
  ]);
  const closed = note?.closed ?? null;
  return <ParentPlanView plans={plans} stored={stored} zone={zone} controls={manage} pending={pending} unagreed={unagreed} closed={closed} note={note ? <PlanClosedNote closed={note.closed} dashboardOpen={note.dashboardOpen} on="plan" /> : undefined}
    notice={manage ? <CardNote card={card} retryCard={cardUpdateReturn(retryCard)} /> : undefined}
    billing={stored ? <AccountBilling billing={stored} zone={zone} /> : undefined} />;
}
