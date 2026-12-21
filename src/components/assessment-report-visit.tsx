"use client";

import { useAssessmentReportVisit } from "@/hooks/use-assessment-report-visit";

export function AssessmentReportVisit({ recordAction }: { recordAction: () => Promise<void> }) {
  useAssessmentReportVisit(recordAction);
  return null;
}
