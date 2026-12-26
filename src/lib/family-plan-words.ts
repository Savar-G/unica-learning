import { SUPPORT_EMAIL } from "@/lib/contact";
import { ADDITIONAL_CHILD_PRICE, PLAN_PRICES, TRIAL_DAYS, cad, planMoney, type PlanCurrency } from "@/lib/site";

const REFERRAL_LESS = "an eligible referral benefit gives 50% off one paid month.";

export const familyPlanWords = {
  siblingStop: `This child is a sibling. Their price (CAD ${cad(ADDITIONAL_CHILD_PRICE)}) can start once the sibling update ships.`,
  adminAction: "Workbook delivered: start plan",
  adminConfirm: (child: string) => `Has ${child}'s first workbook arrived at their home?`,
  monthly: (price: number, currency?: PlanCurrency) => `${planMoney(price, currency)} a month.`,
  firstCharge: (date: string) => `First payment due: ${date}.`,
  emailUnconfirmed: "We could not confirm the plan start email.",
  reportButton: "Start plan",
  reportHeading: (child: string) => `Start ${child}'s plan`,
  whenReady: "Start the plan when you are ready.",
  arrival: "Your plan starts when the first workbook arrives at your home.",
  firstPayment: "Your first payment is taken after delivery of your first workbook is confirmed.",
  siblingPrice: `Each child after the first is ${planMoney(ADDITIONAL_CHILD_PRICE)} a month in Canada or ${planMoney(PLAN_PRICES.USD.sibling, "USD")} a month in the United States.`,
  cancel: `To stop before the plan starts, email ${SUPPORT_EMAIL} and you pay nothing. After it starts, you can cancel in your account at any time.`,
  cancelFree: `To stop before the plan starts, email ${SUPPORT_EMAIL}. After it starts, cancel in your account before your first payment and you pay nothing.`,
  referral: "An eligible referral benefit gives 50% off one paid month.",
  emailSubject: (child: string) => `Welcome to Unica Learning: ${child}'s plan`,
  planStarted: (child: string) => `${child}'s plan has started.`,
  emailPreview: "Your plan has started.",
} as const;

export const NOT_CHARGED_ADDING = "Nothing was charged when you added your card.";
export const ADDING_CHARGES_NOTHING = "Nothing is charged when you add your card.";

export const PLAN_WINDOWS = ["new", "own", "none", "open", "ended"] as const;
export const SHOWN_FREE_MONTHS = ["own", "family"] as const;
export const FREE_MONTH_SOURCES = ["founder", "earlier_offer", "checkout"] as const;

export type FamilyPlanOffer = { currency?: PlanCurrency } & (
  | { monthly: number; window: "new" | "own" | "none" | "ended" }
  | { monthly: number; window: "open"; endsAt: string; endsOn: string });

const offerMoney = (offer: FamilyPlanOffer) => planMoney(offer.monthly, offer.currency);

export const hasFreeMonth = (offer: FamilyPlanOffer | null) => offer?.window === "new" || offer?.window === "own" || offer?.window === "open";

export const offerTerms = (offer: FamilyPlanOffer) => ({ monthlyCents: Math.round(offer.monthly * 100), free: hasFreeMonth(offer) });

export function sameOffer(seen: unknown, now: FamilyPlanOffer | null): boolean {
  if (!seen || typeof seen !== "object") return seen === null && now === null;
  if (!now || !("monthly" in seen) || seen.monthly !== now.monthly || !("window" in seen) || seen.window !== now.window) return false;
  if ((("currency" in seen && seen.currency) || "CAD") !== (now.currency ?? "CAD")) return false;
  return now.window !== "open" || ("endsAt" in seen && typeof seen.endsAt === "string" && Date.parse(seen.endsAt) === Date.parse(now.endsAt));
}

export type PriceStyle = "at most" | "plain";

const styledPrice = (offer: FamilyPlanOffer, style: PriceStyle) => `${style === "plain" ? "" : "at most "}${offerMoney(offer)}`;

export function firstPaymentWords(offer: FamilyPlanOffer | null, style: PriceStyle = "at most"): string {
  if (!offer) return familyPlanWords.firstPayment;
  const price = styledPrice(offer, style);
  switch (offer.window) {
    case "new": return `Your family has one free month. It starts when we confirm your family's first workbook has arrived. Your first payment is ${TRIAL_DAYS} days later and is ${price}.`;
    case "own": return `Your child's first ${TRIAL_DAYS} days are free. They start when we confirm your child's first workbook has arrived. Your first payment is ${TRIAL_DAYS} days later and is ${price}.`;
    case "open": return `Your family's free month ends on ${offer.endsOn}. If we confirm before then that your child's first workbook has arrived, your first payment is on that date. If it arrives later, your first payment is when we confirm it. Either way, it is ${price}.`;
    case "none":
    case "ended": return `Your first payment is ${price}, charged when we confirm your child's first workbook has arrived.`;
  }
}

const lessWords = ({ monthly, currency = "CAD" }: FamilyPlanOffer) => monthly <= PLAN_PRICES[currency].sibling ? `It can be less: ${REFERRAL_LESS}`
  : `It can be less: each child after the first is ${planMoney(PLAN_PRICES[currency].sibling, currency)} a month, and ${REFERRAL_LESS}`;

export const paymentWords = (offer: FamilyPlanOffer | null, style: PriceStyle = "at most") =>
  offer ? `${firstPaymentWords(offer, style)} After that, it's ${styledPrice(offer, style)} a month until you cancel. ${lessWords(offer)}` : firstPaymentWords(null);

export const cancelWords = (offer: FamilyPlanOffer | null) => (hasFreeMonth(offer) ? familyPlanWords.cancelFree : familyPlanWords.cancel);

export const siblingWords = (offer: FamilyPlanOffer | null) => (offer ? "" : familyPlanWords.siblingPrice);

export function deliveryWords(offer: FamilyPlanOffer | null): string {
  const place = !offer ? "Canada and the United States" : offer.currency === "USD" ? "the United States" : "Canada";
  return `Delivery within ${place} is included.`;
}

export const cardTerms = (offer: FamilyPlanOffer) =>
  [ADDING_CHARGES_NOTHING, paymentWords(offer), cancelWords(offer)].join(" ");

export function adminStartCharge(offer: FamilyPlanOffer | null): string {
  switch (offer?.window) {
    case "new": return `This starts the family's free month. Stripe charges up to ${offerMoney(offer)} in ${TRIAL_DAYS} days.`;
    case "own": return `This child was promised ${TRIAL_DAYS} free days. This starts them. Stripe charges up to ${offerMoney(offer)} in ${TRIAL_DAYS} days.`;
    case "open": return `The family's free month is running. If it still is, Stripe charges up to ${offerMoney(offer)} on ${offer.endsOn}. If it has ended, Stripe charges it now.`;
    case "none":
    case "ended": return `This family has no free month to use. Stripe charges up to ${offerMoney(offer)} to the saved card now.`;
    default: return "If the family's free month is running, nothing is charged now. If not, Stripe charges the monthly price to the saved card now.";
  }
}
