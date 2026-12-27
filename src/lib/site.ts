export const BRAND = "Unica Learning";

export const SOCIAL_LINKS = [
  { id: "instagram", label: "Instagram", href: "https://www.instagram.com/unicalearning/" },
  { id: "facebook", label: "Facebook", href: "https://www.facebook.com/profile.php?id=61595239304716" },
  { id: "linkedin", label: "LinkedIn", href: "https://www.linkedin.com/company/unica-learning/" },
] as const;

const gradeRange = "Grades 3 to 12";

export const PLANS = {
  one: { id: "one", name: "Math", price: 79.99, note: gradeRange },
} as const;

export const ASSESSMENT_ELIGIBILITY = `The online math assessment and report are free for ${gradeRange} in Canada and the United States.`;

export const ADDITIONAL_CHILD_PRICE = 59.99;

export type PlanId = keyof typeof PLANS;
export type SavedPlanId = PlanId | "both";

export const TRIAL_DAYS = 30;

export const PLAN_CURRENCIES = ["CAD", "USD"] as const;
export type PlanCurrency = (typeof PLAN_CURRENCIES)[number];

export const PLAN_PRICES: Readonly<Record<PlanCurrency, { first: number; sibling: number }>> = {
  CAD: { first: PLANS.one.price, sibling: ADDITIONAL_CHILD_PRICE },
  USD: { first: 55.99, sibling: 39.99 },
};

export const isPlanCurrency = (value: unknown): value is PlanCurrency => PLAN_CURRENCIES.some((c) => c === value);

export const cad = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export const planMoney = (amount: number, currency: PlanCurrency = "CAD") => `${currency} ${cad(amount)}`;

export const priceWithOffer = (price: number, currency: PlanCurrency = "CAD") => `${planMoney(price, currency)}/month, cancel anytime`;

export const DELIVERY_AREA = "Canada and the United States";

export const HERO = {
  kicker: `For ${gradeRange}.`,
  title: "A personalized math program made for",
  child: "your child",
  join: "to",
  highlight: "excel.",
  lead: "Unica mails you paper workbooks. You scan the pages with your phone, we mark them, and an AI Teaching Assistant helps when they're stuck.",
};
