import type { PlanId, SavedPlanId } from "@/lib/site";

export const CARD_ROUTE = "/api/account/card";
export const CARD_CHECK_ROUTE = "/api/account/card/check";
export const WAITLIST_ROUTE = "/api/account/waitlist";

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

export type CardResult =
  | { ok: true; state: "stripe"; cardUrl: string }
  | { ok: true; state: "later" | "unknown" }
  | { ok: true; state: "saved"; plan: SavedPlanId }
  | { ok: true; state: "redirect"; reportUrl: string }
  | { ok: false; error: NextStepError };

export type CardCheckResult = { state: "redirect"; reportUrl: string } | { state: "saved"; plan: SavedPlanId } | { state: "absent" } | { state: "unknown" };

export type WaitlistResult = { ok: true; state: "joined" | "already" } | { ok: false; error: NextStepError };
