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
    } catch { console.error("[assessment] outcome unavailable"); }
  });
}
