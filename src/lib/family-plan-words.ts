import { SUPPORT_EMAIL } from "@/lib/contact";
import { ADDITIONAL_CHILD_PRICE, TRIAL_DAYS, cad } from "@/lib/site";

export const familyPlanWords = {
  siblingStop: `This child is a sibling. Their price (CAD ${cad(ADDITIONAL_CHILD_PRICE)}) can start once the sibling update ships.`,
  adminAction: "Workbook delivered: start plan",
  adminConfirm: (child: string) => `Has ${child}'s first workbook arrived at their home?`,
  monthly: (price: number) => `CAD ${cad(price)} a month.`,
  firstCharge: (date: string) => `First charge: ${date}.`,
  emailUnconfirmed: "We could not confirm the plan start email.",
  reportButton: "Start plan",
  reportHeading: (child: string) => `Start ${child}'s plan`,
  arrivalHeading: "The plan starts when it arrives",
  whenReady: "Start the plan when you are ready.",
  arrival: "Your plan starts when the first workbook arrives at your home.",
  firstPayment: "Your first payment is taken after delivery of your first workbook is confirmed.",
  siblingPrice: `Each child after the first is CAD ${cad(ADDITIONAL_CHILD_PRICE)} a month.`,
  cancel: `To stop before the plan starts, email ${SUPPORT_EMAIL} and you pay nothing. After it starts, you can cancel in your account at any time.`,
  cancelFree: `To stop before the plan starts, email ${SUPPORT_EMAIL}. After it starts, cancel in your account before your first payment and you pay nothing.`,
  referral: "An eligible referral benefit gives 50% off one paid month.",
  emailSubject: (child: string) => `Welcome to Unica Learning: ${child}'s plan`,
  planStarted: (child: string) => `${child}'s plan has started.`,
  emailPreview: "Your plan has started.",
} as const;

export const PLAN_WINDOWS = ["new", "none", "open", "ended"] as const;
export const FREE_MONTH_SOURCES = ["founder", "earlier_offer", "checkout"] as const;

export type FamilyPlanOffer =
  | { monthly: number; window: "new" | "none" | "ended" }
  | { monthly: number; window: "open"; endsAt: string; endsOn: string };

export const hasFreeMonth = (offer: FamilyPlanOffer | null) => offer?.window === "new" || offer?.window === "open";

export function firstPaymentWords(offer: FamilyPlanOffer | null): string {
  if (!offer) return familyPlanWords.firstPayment;
  const price = `CAD ${cad(offer.monthly)}`;
  switch (offer.window) {
    case "new": return `Your family has one free month. It starts when we confirm your first workbook has arrived, and your first payment of ${price} is ${TRIAL_DAYS} days later.`;
    case "open": return `Your family's free month ends on ${offer.endsOn}. If we confirm before then that your child's first workbook has arrived, your first payment of ${price} is on that date. If it arrives later, your first payment is when we confirm it.`;
    case "none":
    case "ended": return `Your first payment is ${price}, charged when we confirm your child's first workbook has arrived.`;
  }
}

export const paymentWords = (offer: FamilyPlanOffer | null) =>
  offer ? `${firstPaymentWords(offer)} After that, it's CAD ${cad(offer.monthly)} a month until you cancel.` : firstPaymentWords(null);

export const cancelWords = (offer: FamilyPlanOffer | null) => (hasFreeMonth(offer) ? familyPlanWords.cancelFree : familyPlanWords.cancel);

export const siblingWords = (offer: FamilyPlanOffer | null) => (offer?.monthly === ADDITIONAL_CHILD_PRICE ? "" : familyPlanWords.siblingPrice);

export const cardTerms = (offer: FamilyPlanOffer) =>
  ["Nothing is charged today.", paymentWords(offer), siblingWords(offer), familyPlanWords.referral, cancelWords(offer)].filter(Boolean).join(" ");

export function adminStartCharge(offer: FamilyPlanOffer | null): string {
  switch (offer?.window) {
    case "new": return `This starts the family's free month. Stripe charges CAD ${cad(offer.monthly)} in ${TRIAL_DAYS} days.`;
    case "open": return `The family's free month is running. If it still is, Stripe charges CAD ${cad(offer.monthly)} on ${offer.endsOn}. If it has ended, Stripe charges it now.`;
    case "none":
    case "ended": return `This family has no free month to use. Stripe charges up to CAD ${cad(offer.monthly)} to the saved card now.`;
    default: return "If the family's free month is running, nothing is charged now. If not, Stripe charges the monthly price to the saved card now.";
  }
}
