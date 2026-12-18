"use client";

import { useCallback } from "react";
import { placementFunnel, type FlaggedStatus } from "@/lib/assessment-v2-attempt/funnel";

export function PlacementFlaggedOnce({ reportId, status }: { reportId: string; status: FlaggedStatus }) {
  const sent = useCallback((node: HTMLSpanElement | null) => {
    if (node) placementFunnel.flagged(reportId, status);
  }, [reportId, status]);
  return <span hidden ref={sent} />;
}
