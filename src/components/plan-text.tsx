import { familyPlanWords as w, paymentWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import Link from "next/link";
import { SUPPORT_EMAIL, SUPPORT_HREF } from "@/lib/contact";
import { formatInZone, type FamilyZone } from "@/lib/family-time";
import type { ParentPlan } from "@/lib/parent-plan";
import { PLAN_PATH } from "@/lib/parent-shell";
import { planMoney, type PlanCurrency } from "@/lib/site";

const Email = () => <a href={SUPPORT_HREF}>{SUPPORT_EMAIL}</a>;

export const planDay = (at: string | null, zone: FamilyZone) => (at ? formatInZone(at, zone, { year: "numeric", month: "long", day: "numeric" }) : null);
const money = ({ monthly, currency }: { monthly: number | null; currency?: PlanCurrency }) => (monthly === null ? "the monthly price" : planMoney(monthly, currency));

export function PlanText({ plan, zone, cardUpdate, reasonInNote = false, offer = null }: { plan: ParentPlan; offer?: FamilyPlanOffer | null; zone: FamilyZone; cardUpdate?: "here" | "link"; reasonInNote?: boolean }) {
  switch (plan.kind) {
    case "not_started": return <p>Your card is saved. {w.arrival} {paymentWords(offer)} To stop before the plan starts, email <Email />.</p>;
    case "free_month": return <p>Free first month. On {planDay(plan.firstCharge, zone)}, we charge up to {money(plan)}. Your regular price is {money(plan)} a month until you cancel. An eligible referral benefit gives 50% off one paid month.</p>;
    case "paying": return <p>{money(plan)} a month.{plan.firstCharge ? ` ${w.firstCharge(planDay(plan.firstCharge, zone) ?? "")}` : ""}{plan.nextCharge ? ` Next charge: ${planDay(plan.nextCharge, zone)}.` : ""}</p>;
    case "paused": return <p>Paused.{plan.resumesOn ? ` We will try to resume your plan and charge up to ${money(plan)} on ${planDay(plan.resumesOn, zone)}. An eligible referral benefit gives 50% off one paid month.` : " No resume date is confirmed."}</p>;
    case "payment_failed": return <p>{reasonInNote ? "" : "Your last payment did not go through. "}{cardUpdate === "here" ? "Please update your card." : cardUpdate === "link" ? <>Please <Link href={PLAN_PATH}>update your card</Link>.</> : <>To update your card, email <Email />.</>}</p>;
    case "ending": return <p>Cancelled. {plan.endsOn ? `The plan ends on ${planDay(plan.endsOn, zone)}. ` : ""}We will not charge your card{plan.free ? "" : " again"}.</p>;
    case "ended": return <p>This plan has ended. We will not charge your card.</p>;
    case "unknown": return cardUpdate === "here" ? <p>We cannot load this plan now.</p> : <p>We cannot show this plan right now. To cancel, email <Email />.</p>;
  }
}
