import { familyPlanWords } from "@/lib/family-plan-words";
import { DELIVERY_AREA, PLAN_PRICES, planMoney, type PlanCurrency } from "@/lib/site";
import { planTerms } from "@/lib/subscription-plan";

export function familyMonthly(children: number, currency: PlanCurrency = "CAD"): string {
  if (!Number.isSafeInteger(children) || children < 1) throw new RangeError("Expected a positive number of children");
  const { first, sibling } = PLAN_PRICES[currency];
  const totalCents = planTerms(first).monthlyCents + (children - 1) * planTerms(sibling).monthlyCents;
  return (totalCents / 100).toFixed(2);
}

const { CAD, USD } = PLAN_PRICES;

export const familyPricing = {
  budgetQuestion: "Can two children get math help for under CAD 150 a month in BC?",
  budgetAnswer: `Yes. Unica Learning costs CAD ${familyMonthly(2)} a month for two children on the BC curriculum, including delivery across Canada.`,
  rates: `In Canada, your first child is ${planMoney(CAD.first)} a month and each additional child is ${planMoney(CAD.sibling)}. In the United States, your first child is ${planMoney(USD.first, "USD")} a month and each additional child is ${planMoney(USD.sibling, "USD")}.`,
  delivery: `Delivery across ${DELIVERY_AREA} is included.`,
  payment: `${familyPlanWords.firstPayment} We then charge the monthly price for each enrolled child each month until you cancel.`,
  cancel: familyPlanWords.cancel,
};
