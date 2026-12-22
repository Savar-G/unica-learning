import { NOT_CHARGED_ADDING, paymentWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { BRAND } from "@/lib/site";
import { workbookDelayNotice } from "@/lib/workbook-delay";

export type CardResult = "saved" | "unconfirmed" | "pending" | "refused" | "not_added" | "cancelled" | null;

export interface ResultState {
  card: CardResult;
  fromReport: boolean;
  delay?: boolean;
  awaitingWorkbook?: boolean;
  offer?: FamilyPlanOffer | null;
}

export interface ResultCopy {
  title: string;
  lead: string;
  notice: string | null;
  support: boolean;
  next: { href: string; label: string };
}

export function resultCopy({ card, fromReport, delay, awaitingWorkbook = false, offer = null }: ResultState): ResultCopy {
  const title = card === "saved" ? "Your card is saved."
    : card === "unconfirmed" ? "We could not check whether your card was added."
    : card === "pending" ? "We are still checking your card."
    : card === "refused" ? "Your plan has not started."
    : card === "not_added" ? "This card was not added."
    : card === "cancelled" ? "Your card was not added."
    : "Thank you for your interest.";
  const lead = card === "saved" && fromReport ? `${NOT_CHARGED_ADDING} ${paymentWords(offer)} Your child's report stays in your account.`
    : card === "saved" ? `${NOT_CHARGED_ADDING} ${paymentWords(offer)} Your child can take the free online math assessment now, on a laptop or tablet.`
    : card === "unconfirmed" ? "If you finished adding your card, contact us before you try again. We can check for you."
    : card === "pending" ? `${NOT_CHARGED_ADDING} We could not finish checking your card, so please do not add it again. Contact us and we can check for you.`
    : card === "refused" ? "This report does not offer a plan right now, so no plan was started. We removed your card and did not charge it. Contact us and we can help with the next step."
    : card === "not_added" ? "This report does not offer a plan right now, so we removed this card and did not charge it. The card you added before stays saved. Contact us and we can help with the next step."
    : card === "cancelled" ? "Your child can take the free online math assessment first, on a laptop or tablet."
    : `Thanks for visiting ${BRAND}. Your child can take the free online math assessment, on a laptop or tablet.`;
  const next = fromReport ? { href: "/account", label: "Back to your account" }
    : card === "unconfirmed" ? { href: "/", label: "Back to home" }
    : START;
  const notice = card === "saved" && fromReport && awaitingWorkbook ? workbookDelayNotice(delay) : null;
  return { title, lead, notice, support: card === "unconfirmed" || card === "pending" || card === "refused" || card === "not_added", next };
}

const START = { href: "/start", label: "Take free assessment" };
