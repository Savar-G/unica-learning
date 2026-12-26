import type { ReactNode } from "react";
import Link from "next/link";
import { AccountFrame } from "@/components/account-frame";
import { CancelPlan, PlanControl, UpdateCard } from "@/components/account-plan";
import { ParentCard } from "@/components/parent-ui";
import { noteGivesCardReason } from "@/components/plan-closed-card";
import { PlanText, planDay as day } from "@/components/plan-text";
import { ReferralCard } from "@/components/referral-card";
import { canUpdateCard, type FamilyBilling } from "@/lib/billing";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { familyPlanWords as w, type FamilyPlanOffer } from "@/lib/family-plan-words";
import type { FamilyZone } from "@/lib/family-time";
import type { ClosedPlan } from "@/lib/plan-access";
import { canCancel, type ParentPlan } from "@/lib/parent-plan";
import type { familyPlans } from "@/lib/parent-plan-server";
import { planMoney } from "@/lib/site";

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

function PlanSummary({ plan, offer, zone, cardUpdate, reasonInNote }: { plan: ParentPlan; offer?: FamilyPlanOffer | null; zone: FamilyZone; cardUpdate?: "here"; reasonInNote: boolean }) {
  if (plan.kind !== "paying" || plan.monthly === null) return <PlanText plan={plan} offer={offer} zone={zone} cardUpdate={cardUpdate} reasonInNote={reasonInNote} />;
  const next = plan.nextCharge ? day(plan.nextCharge, zone) : null;
  return (
    <>
      <p className="pb-price"><span className="pb-amount">{planMoney(plan.monthly, plan.currency)}</span> a month</p>
      {(plan.firstCharge || next) && <p className="pb-next">{plan.firstCharge ? `${w.firstCharge(day(plan.firstCharge, zone) ?? "")}${next ? " " : ""}` : ""}{next && <>Next charge: <b>{next}</b>.</>}</p>}
    </>
  );
}

const NoticeAsk = () => <p role="status" className="acct-alert">Before we can start this plan, please read and agree to <Link href="/account/maya-notice" prefetch={false}>how Maya, our AI Teaching Assistant, works</Link>.</p>;

type Waiting = "pause" | "restart" | "cancel";
interface PlanCard extends PlanRow {
  cancelBy: ParentPlan;
  waiting?: Waiting | null;
}

export function planCards(plans: Awaited<ReturnType<typeof familyPlans>>, stored: FamilyBilling | null | undefined, pending?: ReadonlyMap<string, Waiting | null>): PlanCard[] {
  const rows = stored?.state === "loaded" ? stored.plans : [];
  const storedOf = (cardId: string) => rows.find(row => row.cardId === cardId && row.plan);
  const cards: PlanCard[] = (plans ?? []).map(({ cardId, childName, plan: live, offer }) => {
    const row = storedOf(cardId);
    const plan = row?.plan ?? live;
    return { cardId, childName, plan, offer, cancelBy: live.kind === "unknown" ? plan : live, waiting: row?.pending ?? pending?.get(cardId) };
  });
  for (const { cardId, firstName, plan, pending: waiting } of rows) {
    if (!cardId || !plan || cards.some(card => card.cardId === cardId)) continue;
    cards.push({ cardId, childName: firstName, plan, cancelBy: plan, waiting });
  }
  return cards;
}

export function ParentPlanView({ plans, stored, zone, controls, pending, unagreed, control, cancellation, note, closed, notice, billing }: {
  plans: Awaited<ReturnType<typeof familyPlans>>; zone: FamilyZone; controls: boolean;
  stored?: FamilyBilling | null;
  note?: ReactNode;
  notice?: ReactNode;
  billing?: ReactNode;
  closed?: ClosedPlan | null;
  control?: (row: PlanRow) => ReactNode;
  cancellation?: (row: PlanRow) => ReactNode;
  pending?: ReadonlyMap<string, Waiting | null>;
  unagreed?: ReadonlySet<string>;
}) {
  const cards = planCards(plans, controls ? stored : null, pending);
  return (
    <AccountFrame title="Plan and billing" className="acct-pg pb-pg">
      {note}
      {notice}
      {plans === null && cards.length === 0 && <p role="alert" className="acct-alert">We cannot show your plan right now. To cancel, email <Email />.</p>}
      <div className="pb-top">
        <div className="pb-plans">
          {plans?.length === 0 && cards.length === 0 && <ParentCard title="Your plan" action={TERMS} labelledBy="pb-plan-none"><p>You do not have a saved card or a plan. Nothing will be charged.</p></ParentCard>}
          {cards.map(({ cardId, childName, plan, offer, cancelBy, waiting }) => (
            <ParentCard key={cardId} title={`${childName}'s plan`} action={TERMS} labelledBy={`pb-plan-${cardId}`} className="pb-plan">
              <PlanSummary plan={plan} offer={offer} zone={zone} cardUpdate={controls && plan.kind !== "unknown" ? "here" : undefined} reasonInNote={noteGivesCardReason(closed, childName)} />
              {plan.kind === "not_started" && unagreed?.has(cardId) && <NoticeAsk />}
              <div className="pb-acts">
                {!control && (waiting === "pause" || waiting === "restart") && <PlanControl cardId={cardId} name={childName} mode={waiting} pending />}
                {waiting === "cancel" && <p role="status">Cancellation is not confirmed. Please email <Email />.</p>}
                {!control && controls && !waiting && (plan.kind === "paying" || plan.kind === "free_month" || plan.kind === "ended") && <PlanControl cardId={cardId} name={childName} mode={plan.kind === "ended" ? "restart" : "pause"} />}
                {control?.({ cardId, childName, plan })}
                {canCancel(cancelBy) && (cancellation?.({ cardId, childName, plan: cancelBy }) ?? <CancelPlan cardId={cardId} name={childName} consequence={consequence(cancelBy, zone)} />)}
                {controls && canUpdateCard(plan) && <UpdateCard cardId={cardId} name={childName} />}
              </div>
            </ParentCard>
          ))}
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
