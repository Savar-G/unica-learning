import "server-only";
import { after } from "next/server";
import { adminClient } from "@/lib/supabase-admin";
import { acquisitionAllowed } from "./assessment-acquisition";

type Outcome =
  | { event: "finish"; attempt: string }
  | { event: "save" | "join"; attempt: string; parent: string }
  | { event: "subscriptions"; parent: string };

export function observeAssessmentOutcome(request: Request, outcome: Outcome) {
  if (!acquisitionAllowed(request.headers) || request.headers.get("x-assessment-consent") !== "granted") return;
  after(async () => {
    try {
      const db = adminClient();
      if (!db) return;
      const { error } = await db.rpc("observe_assessment_outcome", {
        p_event: outcome.event,
        p_parent: outcome.event === "finish" ? null : outcome.parent,
        p_attempt: outcome.event === "subscriptions" ? null : outcome.attempt,
      });
      if (error) throw error;
      if (outcome.event === "subscriptions") {
        const { data, error: lookupError } = await db.rpc("assessment_revenue_due", { p_parent: outcome.parent });
        if (lookupError) throw lookupError;
        if (!data?.length) return;
        const { syncReceipts } = await import("./assessment-revenue-server");
        await syncReceipts(db, outcome.parent, data);
      }
    } catch { console.error("[assessment] outcome unavailable"); }
  });
}
