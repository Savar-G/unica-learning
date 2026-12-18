"use client";

import { useRef } from "react";
import { useReportReading } from "@/lib/use-report-reading";

export function ReportReading({ status, reportKey = null }: { status: string; reportKey?: string | null }) {
  const marker = useRef<HTMLSpanElement>(null);
  useReportReading(marker, status, reportKey);
  return <span ref={marker} hidden />;
}
