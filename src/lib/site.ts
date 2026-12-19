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

export const cad = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export const priceWithOffer = (price: number) => `CAD ${cad(price)}/month, first month free`;

export const HERO = {
  kicker: `For ${gradeRange}.`,
  title: "A personalized math program made for",
  child: "your child",
  join: "to",
  highlight: "excel.",
  lead: "Unica mails you paper workbooks. You scan the pages with your phone, we mark them, and an AI Teaching Assistant helps when they're stuck.",
};
