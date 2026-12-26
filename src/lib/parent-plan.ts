import type { PlanCurrency } from "@/lib/site";

export interface PlanSubscription {
  status: string;
  cancelAtPeriodEnd: boolean;
  trialEnd: number | null;
  periodEnd: number | null;
  cents: number | null;
  currency?: PlanCurrency;
  created: number;
  firstCharge?: number;
  endedAt?: number | null;
  pauseResume?: number | null;
  nextCharge?: number | null;
}

type PlanMoney = { monthly: number | null; currency?: PlanCurrency };

export type ParentPlan =
  | { kind: "not_started" }
  | { kind: "free_month"; firstCharge: string } & PlanMoney
  | { kind: "paying"; nextCharge: string | null; cancelAt?: string | null; firstCharge?: string } & PlanMoney
  | { kind: "payment_failed" }
  | { kind: "paused"; resumesOn: string | null } & PlanMoney
  | { kind: "ending"; endsOn: string | null; free: boolean }
  | { kind: "ended"; endedOn?: string }
  | { kind: "unknown" };

export type KnownPlan = Exclude<ParentPlan, { kind: "unknown" }>;

const iso = (seconds: number | null) => (seconds ? new Date(seconds * 1000).toISOString() : null);
const dollars = (cents: number | null) => (cents === null ? null : cents / 100);

export const RUNNING_PLAN: ReadonlySet<string> = new Set(["trialing", "active", "past_due", "unpaid", "paused", "incomplete"]);

export function parentPlan(subscriptions: readonly PlanSubscription[]): KnownPlan {
  if (subscriptions.length === 0) return { kind: "not_started" };
  const running = subscriptions.filter((s) => RUNNING_PLAN.has(s.status)).sort((a, b) => b.created - a.created)[0];
  if (!running) {
    const ended = Math.max(0, ...subscriptions.map((s) => s.endedAt ?? 0));
    return ended ? { kind: "ended", endedOn: iso(ended)! } : { kind: "ended" };
  }
  const money: PlanMoney = { monthly: dollars(running.cents), ...(running.currency && running.currency !== "CAD" && { currency: running.currency }) };
  if (running.status === "paused") return { kind: "paused", resumesOn: iso(running.pauseResume ?? null), ...money };
  const free = running.status === "trialing";
  const end = free ? running.trialEnd : running.periodEnd;
  if ((free || running.status === "active") && running.cancelAtPeriodEnd) return { kind: "ending", endsOn: iso(end), free };
  if (free && end) return { kind: "free_month", firstCharge: iso(end)!, ...money };
  if (running.status === "active") return { kind: "paying", nextCharge: iso(running.nextCharge ?? end), ...money,
    ...(running.nextCharge ? { cancelAt: iso(end) } : {}), ...(running.firstCharge ? { firstCharge: iso(running.firstCharge)! } : {}) };
  return { kind: "payment_failed" };
}

export const canCancel = (plan: ParentPlan) => plan.kind === "free_month" || plan.kind === "paying" || plan.kind === "payment_failed" || plan.kind === "paused";
