export const REPORT_PAGE_EVENTS = [
  "report_viewed", "report_call_clicked", "report_plan_failed", "report_text_missing", "report_start_mismatch",
] as const;

export const REPORT_EVENTS = [...REPORT_PAGE_EVENTS, "report_plan_started", "report_call_booked"] as const;
