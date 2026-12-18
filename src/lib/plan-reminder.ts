// External (Stripe Billing): sends trial-ending reminders only when a trial starts with at least PLAN_REMINDER_DAYS (7 days) remaining.
export const PLAN_REMINDER_DAYS = 7;
const DAY_MS = 86_400_000;

export function planReminderDue(startedAt: number, firstChargeAt: number): boolean {
  return firstChargeAt - startedAt >= PLAN_REMINDER_DAYS * DAY_MS;
}

export const PLAN_REMINDER_PARENT = `We will email you a reminder ${PLAN_REMINDER_DAYS} days before the first charge.`;

export const PLAN_REMINDER_ADMIN = `If at least ${PLAN_REMINDER_DAYS} days remain when the plan starts, Stripe emails the parent a reminder ${PLAN_REMINDER_DAYS} days before the first charge`;
