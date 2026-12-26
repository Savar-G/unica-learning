import { redirect } from "next/navigation";
import { ParentAccountSettings } from "@/components/parent-account-settings";
import { pageMetadata } from "@/lib/metadata";
import { PlanClosedNote, closedNoteFor } from "@/components/plan-closed-note";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { childRows } from "@/components/account-child-details";
import { ACCOUNT_PATH, PLAN_PATH } from "@/lib/parent-shell";
import { familyRegion } from "@/lib/child-region";
import { parentId, sessionClient } from "@/lib/supabase-auth";

export const metadata = pageMetadata({ path: ACCOUNT_PATH, title: "Settings", description: "Your children, your password, your PIN and your account.", index: false });

const CARD_NOTICES = new Set(["updated", "unchanged", "unconfirmed", "failed"]);

function planNotice(card: unknown, retryCard: unknown): string | null {
  if (typeof card !== "string" || !CARD_NOTICES.has(card)) return null;
  const query = new URLSearchParams({ card });
  if (typeof retryCard === "string") query.set("retryCard", retryCard);
  return `${PLAN_PATH}?${query}`;
}

export default async function AccountSettings({ searchParams }: PageProps<"/account/settings">) {
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${ACCOUNT_PATH}`);
  const dashboard = await parentDashboard();
  if (!dashboard && !(await planManagementAccess(parent))) redirect("/account");
  const { card, retryCard } = await searchParams;
  const notice = planNotice(card, retryCard);
  if (notice) redirect(notice);
  const [kids, note, { data: cards }] = await Promise.all([childRows(db), closedNoteFor(parent, !!dashboard), db.from("card_setups").select("card_saved_at")]);
  return <ParentAccountSettings note={note ? <PlanClosedNote closed={note.closed} dashboardOpen={note.dashboardOpen} on="account" /> : undefined}
    kids={kids} region={familyRegion(kids ?? [])} snapshot={crypto.randomUUID()} email={dashboard?.parent?.email ?? null} hasCard={!!cards?.some(c => c.card_saved_at)} />;
}
