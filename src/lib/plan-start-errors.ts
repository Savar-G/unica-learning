import type { StartPlanOutcome } from "@/lib/stripe";

export type StartPlanError = Extract<StartPlanOutcome, { ok: false }>["error"]
  | "delivery_confirmation_required" | "invalid" | "delivery_receipt_required"
  | "report_acceptance_required" | "family_unavailable" | "family_plan_upgrade_required" | "unavailable" | "failed"
  | "placed_lower";

export const DELIVERY_RECEIPT_TEXT = "Open this child's workbook 1 and confirm its delivery. Then return here to start the plan.";
