export type ReportEvent = "report_viewed" | "report_call_clicked";

export function isReportPrefetch(headers: Pick<Headers, "get">): boolean {
  return headers.get("next-router-prefetch") === "1"
    || headers.get("purpose") === "prefetch"
    || headers.get("sec-purpose")?.includes("prefetch") === true;
}
