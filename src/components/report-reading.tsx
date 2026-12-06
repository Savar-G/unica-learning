"use client";

import { useRef } from "react";
import { useReportReading } from "@/lib/use-report-reading";

/** Renders nothing. Sends the report's reading events (src/lib/report-reading.ts) while analytics are accepted. */
export function ReportReading({ status, reportKey = null }: { status: string; reportKey?: string | null }) {
  const marker = useRef<HTMLSpanElement>(null);
  useReportReading(marker, status, reportKey);
  return <span ref={marker} hidden />;
}
