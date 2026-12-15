// The report's next step (#66): what the browser sends to the card and waitlist routes, and what they answer.
// Shared by the report page (client) and the routes (server).
import type { PlanId, SavedPlanId } from "@/lib/site";

export const CARD_ROUTE = "/api/account/card";
export const CARD_CHECK_ROUTE = "/api/account/card/check";
export const WAITLIST_ROUTE = "/api/account/waitlist";

/** Where the parent opened the report: from the report email, or in the account. */
export type ReportSrc = "email" | "account";

export interface CardRequest {
  report: string;
  plan: PlanId;
  src: ReportSrc;
}

export interface WaitlistRequest {
  report: string;
}

export type NextStepError = "bad_json" | "signed_out" | "invalid" | "not_found" | "store_failed";

/**
 * stripe: go to cardUrl, Stripe's page to save the card. later: no Stripe key, or Stripe failed, so Savar emails a
 * link (the alert tells him). saved: a card is saved for this child already (with its plan), so no second one is.
 * unknown: the site could not check for a saved card, so it opened no payment page.
 */
export type CardResult =
  | { ok: true; state: "stripe"; cardUrl: string }
  | { ok: true; state: "later" | "unknown" }
  | { ok: true; state: "saved"; plan: SavedPlanId }
  | { ok: true; state: "redirect"; reportUrl: string }
  | { ok: false; error: NextStepError };

/**
 * The card check when the report opens without a stored saved card. saved: with its plan. absent: Stripe has no card
 * for this child, so the plan buttons work. unknown: the site could not tell, so the buttons stay off until a retry.
 */
export type CardCheckResult = { state: "redirect"; reportUrl: string } | { state: "saved"; plan: SavedPlanId } | { state: "absent" } | { state: "unknown" };

/** joined: this click added the child. already: the child was on the waitlist before, so nothing new was stored. */
export type WaitlistResult = { ok: true; state: "joined" | "already" } | { ok: false; error: NextStepError };
