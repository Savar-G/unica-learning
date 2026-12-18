import { PLANS, TRIAL_DAYS, type PlanId } from "@/lib/site";

export const PLAN_PRODUCT = { id: "unica_math", name: "Unica Learning math program" } as const;

export interface PlanTerms {
  monthlyCents: number;
  trialDays: number;
}

const cents = (dollars: number) => Math.round(dollars * 100);

export function planPrice(saved: number, plan: string): number {
  const current = Object.hasOwn(PLANS, plan) ? PLANS[plan as PlanId].price : null;
  return current !== null && current < saved ? current : saved;
}

export function planTerms(price: number): PlanTerms {
  return { monthlyCents: cents(price), trialDays: TRIAL_DAYS };
}

export const firstChargeAt = (start: Date, trialDays = TRIAL_DAYS) => new Date(start.getTime() + trialDays * 86_400_000);
