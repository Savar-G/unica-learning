// The words on /thank-you for each state (#66, #82). Pure, so the states can be checked without a browser.
import { BRAND } from "@/lib/site";
import { workbookDelayNotice } from "@/lib/workbook-delay";

/**
 * "saved" only when Stripe confirmed the setup on the server and, for a report, the site recorded it; "unconfirmed" for
 * any card return it could not check with Stripe; "pending" when Stripe confirmed a report's card but the site could not
 * finish recording it (UNI-360: an unknown write never says the card is saved); "refused" when Stripe confirmed a
 * report's card but the report no longer offers the plan, so nothing was recorded and the card was removed; "not_added"
 * when the same happened to a second card for a child whose first card stays saved, so the plan from the first card is
 * not changed; "cancelled"
 * when an old booking came back from Stripe without a card (the old /?card=cancelled return).
 */
export type CardResult = "saved" | "unconfirmed" | "pending" | "refused" | "not_added" | "cancelled" | null;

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
    : card === "pending" ? "We are still checking your card."
    : card === "refused" ? "Your plan has not started."
    : card === "not_added" ? "This card was not added."
    : card === "cancelled" ? "Your card was not added."
    : "Thank you for your interest.";
  const lead = card === "saved" && fromReport ? "You have not been charged. Your first month is free, starting when your first workbook arrives at your home. Your child's report stays in your account."
    : card === "saved" ? "You have not been charged. Your first month is free, starting when your first workbook arrives at your home. Your child can take the free online math assessment now, on a laptop or tablet."
    : card === "unconfirmed" ? "If you finished adding your card, contact us before you try again. We can check for you."
    // Setup only stores the card for later, so nothing was charged; whether the plan can start is not known yet.
    : card === "pending" ? "Nothing was charged. We could not finish checking your card, so please do not add it again. Contact us and we can check for you."
    // Only what the site knows: the report's offer did not hold when the card came back. No cause, no promise.
    // The card was removed from the customer (UNI-360), so no plan can charge it later.
    : card === "refused" ? "This report does not offer a plan right now, so no plan was started. We removed your card and did not charge it. Contact us and we can help with the next step."
    // A second card: the first card stays saved and its plan is not changed. Only this card was removed.
    : card === "not_added" ? "This report does not offer a plan right now, so we removed this card and did not charge it. The card you added before stays saved. Contact us and we can help with the next step."
    : card === "cancelled" ? "Nothing was charged. Your child can take the free online math assessment first, on a laptop or tablet."
    : `Thanks for visiting ${BRAND}. Your child can take the free online math assessment, on a laptop or tablet.`;
  // A card that could not be checked gets no new step: a second attempt could add a second card.
  const next = fromReport ? { href: "/account", label: "Back to your account" }
    : card === "unconfirmed" ? { href: "/", label: "Back to home" }
    : START;
  const notice = card === "saved" && fromReport ? workbookDelayNotice(delay) : null;
  return { title, lead, notice, support: card === "unconfirmed" || card === "pending" || card === "refused" || card === "not_added", next };
}

const START = { href: "/start", label: "Take free assessment" };
