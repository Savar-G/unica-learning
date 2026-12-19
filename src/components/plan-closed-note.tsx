import Link from "next/link";
import type { ReactNode } from "react";
import { ACCOUNT_PATH } from "@/lib/parent-shell";
import { familyClosedPlan, type ClosedPlan } from "@/lib/plan-access";
import { markedFamily } from "@/lib/scan-pages-access";
import { adminClient } from "@/lib/supabase-auth";

export type { ClosedPlan };

export const planClosedFamily = (parentId: string): Promise<ClosedPlan | null> => familyClosedPlan({ parentId });

export type ClosedNote = { closed: ClosedPlan; dashboardOpen: boolean };

export async function closedNoteFor(parentId: string, dashboard: boolean): Promise<ClosedNote | null> {
  if (dashboard && await markedFamily(parentId, adminClient())) return null;
  const closed = await planClosedFamily(parentId);
  return closed ? { closed, dashboardOpen: dashboard } : null;
}

type NotePage = "home" | "plan" | "account";

function action(button: string, on: NotePage, pages: readonly NotePage[], link: { href: string; label: string }): ReactNode {
  return <>use <b>{button}</b> {pages.includes(on) ? "below" : <>on your <Link href={link.href}>{link.label}</Link></>}</>;
}
const ACCOUNT_PAGE = { href: ACCOUNT_PATH, label: "account page" };
const PLAN_PAGE = { href: "/account/plan", label: "plan page" };

const Note = ({ children }: { children: ReactNode }) => <div role="status" className="acct-alert plan-closed-note">{children}</div>;

export function PlanClosedNote({ closed: { reason, child }, on, dashboardOpen = false }: { closed: ClosedPlan; on: NotePage; dashboardOpen?: boolean }) {
  const plan = child ? `${child}'s plan` : "Your family's plan";
  const closed = dashboardOpen ? "so Scan pages and Maya are closed" : "so Scan pages, Maya and your dashboard are closed";
  switch (reason) {
    case "payment_failed":
      return (
        <Note>
          <p>Your last payment{child ? ` for ${child}` : ""} did not go through, {closed} for now.</p>
          <p>To pay, {action("Update card", on, ["account"], ACCOUNT_PAGE)}. Access comes back after the next payment goes through, which can take a few days.</p>
          <p>To stop the plan, {action("Cancel plan", on, ["plan"], PLAN_PAGE)}.</p>
        </Note>
      );
    case "ended":
      return (
        <Note>
          <p>{plan} has ended, {closed}.</p>
          <p>To start again, {action("Restart plan", on, ["plan", "account"], PLAN_PAGE)}.</p>
        </Note>
      );
    case "paused":
      return <Note><p>{plan} is paused, {closed} until it resumes.</p></Note>;
    default:
      return <Note><p>{plan} is not running, {closed} for now.</p></Note>;
  }
}
