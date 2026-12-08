"use client";

import { useCallback } from "react";
import { placementFunnel, type FlaggedStatus } from "@/lib/assessment-v2-attempt/funnel";

/**
 * The launch funnel's flagged test (UNI-332): the report shows the rushed notice. Sent once per report in this tab, with
 * the status only; the report id stays in the browser as the once key. A ref callback, so no effect: it runs when the
 * browser attaches the node, never on the server, and the funnel sends it once however often React attaches it again.
 */
export function PlacementFlaggedOnce({ reportId, status }: { reportId: string; status: FlaggedStatus }) {
  const sent = useCallback((node: HTMLSpanElement | null) => {
    if (node) placementFunnel.flagged(reportId, status);
  }, [reportId, status]);
  return <span hidden ref={sent} />;
}
