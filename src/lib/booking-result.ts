// The words on /thank-you for each state (#66, #82). Pure, so the states can be checked without a browser.
import { BRAND } from "@/lib/site";
import { workbookDelayNotice } from "@/lib/workbook-delay";

/**
 * "saved" only when Stripe confirmed the setup on the server; "unconfirmed" for any card return it could not check;
 * "cancelled" when an old booking came back from Stripe without a card (the old /?card=cancelled return);
 * "not_offered" when Stripe confirmed a card from a report that no longer offers the plan (UNI-346: the child's region
 * changed while Stripe's page was open), so nothing was recorded and no plan starts.
 */
export type CardResult = "saved" | "unconfirmed" | "cancelled" | "not_offered" | null;

export interface ResultState {
  card: CardResult;
  /** The parent chose a plan on the child's report (#66): the assessment is done and they have an account. */
  fromReport: boolean;
  /** Give the #1247 notice (src/lib/workbook-delay.ts); left out, the switch decides. */
  delay?: boolean;
}

export interface ResultCopy {
  title: string;
  lead: string;
  /** The #1247 notice under the lead, or null. Only a card saved from the report gets it: that child has results to see. */
  notice: string | null;
  /** Show the support email. */
  support: boolean;
  /** The one button. */
  next: { href: string; label: string };
}

export function resultCopy({ card, fromReport, delay }: ResultState): ResultCopy {
  const title = card === "saved" ? "Your card is saved."
    : card === "unconfirmed" ? "We could not check whether your card was added."
    : card === "cancelled" ? "Your card was not added."
    : card === "not_offered" ? "Your plan has not started."
    : "Thank you for your interest.";
  const lead = card === "saved" && fromReport ? "You have not been charged. Your first month is free, starting when your first workbook arrives at your home. Your child's report stays in your account."
    : card === "saved" ? "You have not been charged. Your first month is free, starting when your first workbook arrives at your home. Your child can take the free online math assessment now, on a laptop or tablet."
    : card === "unconfirmed" ? "If you finished adding your card, contact us before you try again. We can check for you."
    : card === "cancelled" ? "Nothing was charged. Your child can take the free online math assessment first, on a laptop or tablet."
    : card === "not_offered" ? "Where your child lives changed while you were adding your card, and this plan is not available there yet. Nothing was charged, and no plan will start."
    : `Thanks for visiting ${BRAND}. Your child can take the free online math assessment, on a laptop or tablet.`;
  // A card that could not be checked gets no new step: a second attempt could add a second card.
  const next = fromReport ? { href: "/account", label: "Back to your account" }
    : card === "unconfirmed" ? { href: "/", label: "Back to home" }
    : START;
  const notice = card === "saved" && fromReport ? workbookDelayNotice(delay) : null;
  return { title, lead, notice, support: card === "unconfirmed" || card === "not_offered", next };
}

const START = { href: "/start", label: "Take free assessment" };
