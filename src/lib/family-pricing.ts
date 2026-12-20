import { PLAN_REMINDER_DAYS } from "@/lib/plan-reminder";
import { ADDITIONAL_CHILD_PRICE, PLANS, TRIAL_DAYS, cad } from "@/lib/site";
import { planTerms } from "@/lib/subscription-plan";

const firstCents = planTerms(PLANS.one.price).monthlyCents;
const siblingCents = planTerms(ADDITIONAL_CHILD_PRICE).monthlyCents;

export function familyMonthly(children: number): string {
  if (!Number.isSafeInteger(children) || children < 1) throw new RangeError("Expected a positive number of children");
  const totalCents = firstCents + (children - 1) * siblingCents;
  return (totalCents / 100).toFixed(2);
}

const joinDay = 14;
export const familyPricing = {
  budgetQuestion: "Can two children get math help for under CAD 150 a month in BC?",
  budgetAnswer: `Yes. Unica Learning costs CAD ${familyMonthly(2)} a month for two children on the BC curriculum, including delivery across Canada.`,
  rates: `Your first child is CAD ${familyMonthly(1)} a month, and each additional child is CAD ${cad(ADDITIONAL_CHILD_PRICE)} a month.`,
  freeMonth: `Your family’s free month starts when the first workbook arrives at your home and lasts ${TRIAL_DAYS} days. A sibling shares the remaining days and does not start a new free month.`,
  example: `If your second child joins ${joinDay} days after the first delivery, both children have ${TRIAL_DAYS - joinDay} free days left. The regular total due on day ${TRIAL_DAYS} is CAD ${familyMonthly(2)} for both children before discounts.`,
  lateStart: "If a sibling joins after the free month ends, we charge for that child immediately.",
  reminder: `If a plan starts with at least ${PLAN_REMINDER_DAYS} free days left, we email you a reminder ${PLAN_REMINDER_DAYS} days before the first charge. It includes a link to manage or cancel the plan.`,
};
