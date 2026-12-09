const PAGE_REPORT_EVENTS = ["report_viewed", "report_call_clicked"] as const;
export const REPORT_EVENTS = [
  ...PAGE_REPORT_EVENTS,
  "report_call_booked",
  "report_plan_started",
  "report_plan_failed",
  "report_start_mismatch",
] as const;
export const REPORT_EVENT_STATUSES = ["placed", "early-sign", "clear"] as const;
export type ReportEvent = typeof PAGE_REPORT_EVENTS[number];

export function isReportPrefetch(headers: Pick<Headers, "get" | "has">): boolean {
  return headers.get("next-router-prefetch") === "1"
    || headers.has("next-router-segment-prefetch")
    || headers.get("purpose")?.toLowerCase() === "prefetch"
    || headers.get("sec-purpose")?.toLowerCase().includes("prefetch") === true;
}
