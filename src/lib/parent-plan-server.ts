import "server-only";
import type Stripe from "stripe";
import { tellFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import type { FamilyPlanOffer } from "@/lib/family-plan-words";
import { sendEmail } from "@/lib/email-delivery";
import { parentPlan, type KnownPlan, type ParentPlan, type PlanSubscription } from "@/lib/parent-plan";
import { isPlanCurrency } from "@/lib/site";
import { cancelPlan, stripe, type CancelPlanOutcome } from "@/lib/stripe";
import { customerSubscriptions } from "@/lib/stripe-subscriptions";
import { adminClient } from "@/lib/supabase-auth";
import { alertOpenCancel } from "@/lib/plan-cancel-recovery-server";

export interface ChildPlan {
  cardId: string;
  childName: string;
  plan: ParentPlan;
  offer?: FamilyPlanOffer | null;
}

const READ = { timeout: 4000, maxNetworkRetries: 1 };

function planSubscription(s: Stripe.Subscription): PlanSubscription {
  const item = s.items.data[0], currency = item?.price.currency?.toUpperCase();
  return {
    status: s.status, cancelAtPeriodEnd: s.cancel_at_period_end, trialEnd: s.trial_end, created: s.created,
    periodEnd: item?.current_period_end ?? null, cents: item?.price.unit_amount ?? null, endedAt: s.ended_at,
    ...(isPlanCurrency(currency) && { currency }),
    ...((s.metadata?.start_reason === "family_window_ended" || s.metadata?.start_reason === "paid_restart") && Number.isFinite(s.created) ? { firstCharge: s.created } : {}),
  };
}

export async function customerPlan(s: Stripe, customer: string): Promise<KnownPlan> {
  const subscriptions = await customerSubscriptions(s, customer, READ);
  const states = await Promise.all(subscriptions.map(async (subscription) => {
    const state = planSubscription(subscription);
    if ((subscription.status === "paused" || subscription.status === "active") && subscription.schedule) {
      const schedule = await s.subscriptionSchedules.retrieve(typeof subscription.schedule === "string" ? subscription.schedule : subscription.schedule.id, {}, READ);
      const pause = schedule.pause_schedules?.[0];
      state.pauseResume = pause?.resume?.status.type === "scheduled" ? pause.resume.resume_at : null;
      if (subscription.status === "active" && pause?.pause.pause_at === state.periodEnd
        && pause.pause.status.type === "scheduled" && pause.resume?.status.type === "scheduled"
        && pause.resume.settings.billing_cycle_anchor === "resume_at") state.nextCharge = pause.resume.resume_at;
    }
    return state;
  }));
  return parentPlan(states);
}

export async function familyPlans(parent: string): Promise<ChildPlan[] | null> {
  const db = adminClient();
  if (!db) return null;
  const { data, error } = await db.from("card_setups").select("id, stripe_customer_id, child:children!inner(id, first_name, created_at)")
    .eq("parent_id", parent).not("card_saved_at", "is", null);
  if (error) return null;
  const s = stripe();
  const rows = [...(data ?? [])].sort((a, b) => a.child.created_at.localeCompare(b.child.created_at));
  return Promise.all(rows.map(async (row) => {
    const entry = { cardId: row.id, childName: row.child.first_name };
    if (!s || !row.stripe_customer_id) return { ...entry, plan: { kind: "unknown" } as const };
    try {
      const plan = await customerPlan(s, row.stripe_customer_id);
      if (plan.kind !== "not_started") return { ...entry, plan };
      return { ...entry, plan, offer: await tellFamilyPlanOffer(db, parent, row.child.id).catch(() => null) };
    } catch (e) {
      console.error("[plan] Stripe read failed", e instanceof Error ? e.message : "failed");
      return { ...entry, plan: { kind: "unknown" } as const };
    }
  }));
}

export type CancelFamilyPlan =
  | (Extract<CancelPlanOutcome, { ok: true }> & { child: string; childId: string })
  | Extract<CancelPlanOutcome, { ok: false }>
  | { ok: false; error: "not_found" | "unavailable" | "pending" };

export async function cancelFamilyPlan(parent: string, cardId: string): Promise<CancelFamilyPlan> {
  const db = adminClient();
  const s = stripe();
  if (!db || !s) return { ok: false, error: "unavailable" };
  const { data, error } = await db.from("card_setups").select("stripe_customer_id, child:children!inner(id, first_name)")
    .eq("id", cardId).eq("parent_id", parent).maybeSingle();
  if (error) return { ok: false, error: "unavailable" };
  if (!data?.stripe_customer_id) return { ok: false, error: "not_found" };
  const admission = await db.rpc("admit_plan_cancel", { p_parent: parent, p_card: cardId });
  if (admission.error) throw new Error(`plan cancel admission: ${admission.error.message}`);
  if (typeof admission.data !== "string" || !admission.data) return { ok: false, error: "pending" };
  const operation = admission.data, child = data.child.first_name, childId = data.child.id;
  let attemptedWrite = false;
  let result: CancelPlanOutcome;
  try {
    result = await cancelPlan(s, data.stripe_customer_id, () => { attemptedWrite = true; });
  } catch (e) {
    if (!attemptedWrite) await finishOrAlert(db, parent, operation, "refused");
    else await planCancelCheckAlert(db, parent, operation);
    throw e;
  }
  await finishOrAlert(db, parent, operation, result.ok ? "applied" : "refused");
  return result.ok ? { ...result, child, childId } : result;
}

export async function planCancelledAlert(cardId: string, child: string, endsAt: string | null, family: { parentId: string; childId: string }) {
  const to = process.env.SIGNUP_NOTIFY_EMAIL;
  if (!to) return;
  const outcome = await sendEmail({
    sender: { to: "savar" }, to, subject: `Plan cancelled: ${child}`, log: { kind: "plan_cancelled_alert", ...family },
    text: [`A parent cancelled ${child}'s plan from their account.`, endsAt ? `The plan ends: ${endsAt}` : "The plan ended now, after a failed payment.", `Card setup: ${cardId}`, "Do not prepare another workbook for this child."].join("\n"),
  });
  if (outcome.status !== "sent") console.error("[plan] cancel alert failed", outcome.status);
}

async function finishOrAlert(db: NonNullable<ReturnType<typeof adminClient>>, parent: string, operation: string, state: "applied" | "refused") {
  try {
    const { data, error } = await db.rpc("close_plan_cancel", { p_parent: parent, p_id: operation, p_state: state });
    if (error || data !== true) throw new Error("Plan cancellation could not be closed");
  } catch (e) {
    await planCancelCheckAlert(db, parent, operation);
    throw e;
  }
}

async function planCancelCheckAlert(db: NonNullable<ReturnType<typeof adminClient>>, parent: string, operation: string) {
  try {
    const outcome = await alertOpenCancel(db, operation, parent, {
      origin: "https://unicalearning.com", to: process.env.SIGNUP_NOTIFY_EMAIL || null,
    });
    if (outcome.status !== "sent" && outcome.status !== "busy") console.error("[plan] cancel check alert failed", outcome.status, operation);
  } catch { console.error("[plan] cancel check alert failed", operation); }
}
