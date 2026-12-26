"use client";

import { useEffect, useRef } from "react";
import { refreshAssessmentConsent } from "@/lib/assessment-acquisition";

export function useAssessmentReportVisit(recordAction: () => Promise<void>) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current || !refreshAssessmentConsent()) return;
    sent.current = true;
    void recordAction().catch(() => {});
  }, [recordAction]);
}
