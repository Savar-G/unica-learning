import type { ReactNode } from "react";
import Link from "next/link";
import { AccountFrame } from "@/components/account-frame";
import { CancelPlan, PlanControl, UpdateCard } from "@/components/account-plan";
import { ParentCard } from "@/components/parent-ui";
import { noteGivesCardReason } from "@/components/plan-closed-card";
import { PlanText, planDay as day } from "@/components/plan-text";
import { ReferralCard } from "@/components/referral-card";
import { canUpdateCard, type ChildBilling } from "@/lib/billing";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { familyPlanWords as w } from "@/lib/family-plan-words";
import type { FamilyZone } from "@/lib/family-time";
import type { ClosedPlan } from "@/lib/plan-access";
import { canCancel, type ParentPlan } from "@/lib/parent-plan";
import type { familyPlans } from "@/lib/parent-plan-server";
import { cad } from "@/lib/site";

const Email = () => <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>;
type PlanRow = NonNullable<Awaited<ReturnType<typeof familyPlans>>>[number];
const TERMS = { label: "Read the terms", href: "/terms" };

export function CardNote({ card, retryCard }: { card: unknown; retryCard?: string | null }) {
  if (card === "updated") return <p role="status" className="acct-alert">Your new card is saved. We use it for your plan&apos;s next charge.</p>;
  if (card === "unchanged") return <p role="status" className="acct-alert">Your card did not change.</p>;
  if (card === "unconfirmed") return <p role="status" className="acct-alert">We could not confirm your card update. {retryCard ? <a href={retryCard}>Try again</a> : "Try again"} in a few minutes, or email <Email />.</p>;
  if (card === "failed") return <p role="alert" className="acct-alert">We could not update your card. Try again, or email <Email />.</p>;
  return null;
}

function PlanSummary({ plan, zone, cardUpdate, reasonInNote }: { plan: ParentPlan; zone: FamilyZone; cardUpdate?: "here"; reasonInNote: boolean }) {
  if (plan.kind !== "paying" || plan.monthly === null) return <PlanText plan={plan} zone={zone} cardUpdate={cardUpdate} reasonInNote={reasonInNote} />;
  const next = plan.nextCharge ? day(plan.nextCharge, zone) : null;
  return (
    <>
      <p className="pb-price"><span className="pb-amount">CAD {cad(plan.monthly)}</span> a month</p>
      {(plan.firstCharge || next) && <p className="pb-next">{plan.firstCharge ? `${w.firstCharge(day(plan.firstCharge, zone) ?? "")}${next ? " " : ""}` : ""}{next && <>Next charge: <b>{next}</b>.</>}</p>}
    </>
  );
}

export function BillingPlans({ rows, zone, closed }: { rows: readonly ChildBilling[]; zone: FamilyZone; closed?: ClosedPlan | null }) {
  return rows.map(({ childId, firstName, cardId, plan, pending }) => (
    <ParentCard key={childId} title={`${firstName}'s plan`} action={TERMS} labelledBy={`pb-plan-${cardId ?? childId}`} className="pb-plan">
      {plan ? <PlanText plan={plan} zone={zone} cardUpdate="here" reasonInNote={noteGivesCardReason(closed, firstName)} /> : <p>No plan yet.</p>}
      <div className="pb-acts">
        {cardId && (pending === "pause" || pending === "restart") && <PlanControl cardId={cardId} name={firstName} mode={pending} pending />}
        {pending === "cancel" && <p role="status">Cancellation is not confirmed. Please email <Email />.</p>}
        {!pending && plan && cardId && (plan.kind === "paying" || plan.kind === "free_month" || plan.kind === "ended") && <PlanControl cardId={cardId} name={firstName} mode={plan.kind === "ended" ? "restart" : "pause"} />}
        {plan && cardId && canUpdateCard(plan) && <UpdateCard cardId={cardId} name={firstName} />}
      </div>
    </ParentCard>
  ));
}

export function ParentPlanView({ plans, zone, controls, pending, control, cancellation, cardUpdate, more, note, closed, notice, billing }: {
  plans: Awaited<ReturnType<typeof familyPlans>>; zone: FamilyZone; controls: boolean;
  note?: ReactNode;
  notice?: ReactNode;
  billing?: ReactNode;
  more?: ReactNode;
  cardUpdate?: (row: PlanRow) => ReactNode;
  closed?: ClosedPlan | null;
  control?: (row: PlanRow) => ReactNode;
  cancellation?: (row: PlanRow) => ReactNode;
  pending?: ReadonlyMap<string, "pause" | "restart" | "cancel">;
}) {
  return (
    <AccountFrame title="Plan and billing" className="acct-pg pb-pg">
      {note}
      {notice}
      {plans === null && <p role="alert" className="acct-alert">We cannot show your plan right now. To cancel, email <Email />.</p>}
      <div className="pb-top">
        <div className="pb-plans">
          {plans?.length === 0 && <ParentCard title="Your plan" action={TERMS} labelledBy="pb-plan-none"><p>You do not have a saved card or a plan. Nothing will be charged.</p></ParentCard>}
          {plans?.map(({ cardId, childName, plan }) => {
            const waiting = pending?.get(cardId);
            return (
              <ParentCard key={cardId} title={`${childName}'s plan`} action={TERMS} labelledBy={`pb-plan-${cardId}`} className="pb-plan">
                <PlanSummary plan={plan} zone={zone} cardUpdate={controls && plan.kind !== "unknown" ? "here" : undefined} reasonInNote={noteGivesCardReason(closed, childName)} />
                <div className="pb-acts">
                  {!control && (waiting === "pause" || waiting === "restart") && <PlanControl cardId={cardId} name={childName} mode={waiting === "restart" ? "restart" : "pause"} pending />}
                  {waiting === "cancel" && <p role="status">Cancellation is not confirmed. Please email <Email />.</p>}
                  {!control && controls && !waiting && (plan.kind === "paying" || plan.kind === "free_month" || plan.kind === "ended") && <PlanControl cardId={cardId} name={childName} mode={plan.kind === "ended" ? "restart" : "pause"} />}
                  {control?.({ cardId, childName, plan })}
                  {canCancel(plan) && (cancellation?.({ cardId, childName, plan }) ?? <CancelPlan cardId={cardId} name={childName} consequence={consequence(plan, zone)} />)}
                  {controls && (cardUpdate ? cardUpdate({ cardId, childName, plan }) : canUpdateCard(plan) && <UpdateCard cardId={cardId} name={childName} />)}
                </div>
              </ParentCard>
            );
          })}
          {controls && more}
        </div>
        {controls && <ReferralCard look="parent" />}
      </div>
      {controls && billing}
      <p className="small acct-out pb-out"><Link href="/account">Back to your account</Link>. <Link href="/terms">Read the terms</Link>.</p>
    </AccountFrame>
  );
}

function consequence(plan: ParentPlan, zone: FamilyZone): string {
  if (plan.kind === "free_month") return `The plan ends on ${day(plan.firstCharge, zone)}, and you pay nothing.`;
  if (plan.kind === "paused") return "The plan ends now. It will not resume, and we will not charge your card again.";
  if (plan.kind === "paying") {
    const endsAt = plan.cancelAt ?? plan.nextCharge;
    return `The plan ends${endsAt ? ` on ${day(endsAt, zone)}` : " at the end of this month"}. We will not charge your card again.`;
  }
  return "The plan ends now. We will not try your card again.";
}
