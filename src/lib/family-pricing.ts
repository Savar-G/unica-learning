import { familyPlanWords } from "@/lib/family-plan-words";
import { ADDITIONAL_CHILD_PRICE, PLANS, cad } from "@/lib/site";
import { planTerms } from "@/lib/subscription-plan";

const firstCents = planTerms(PLANS.one.price).monthlyCents;
const siblingCents = planTerms(ADDITIONAL_CHILD_PRICE).monthlyCents;

export function familyMonthly(children: number): string {
  if (!Number.isSafeInteger(children) || children < 1) throw new RangeError("Expected a positive number of children");
  const totalCents = firstCents + (children - 1) * siblingCents;
  return (totalCents / 100).toFixed(2);
}

export const familyPricing = {
  budgetQuestion: "Can two children get math help for under CAD 150 a month in BC?",
  budgetAnswer: `Yes. Unica Learning costs CAD ${familyMonthly(2)} a month for two children on the BC curriculum, including delivery across Canada.`,
  rates: `Your first child is CAD ${familyMonthly(1)} a month, and each additional child is CAD ${cad(ADDITIONAL_CHILD_PRICE)} a month.`,
  payment: `${familyPlanWords.firstPayment} We then charge the monthly price for each enrolled child each month until you cancel.`,
  cancel: familyPlanWords.cancel,
};
