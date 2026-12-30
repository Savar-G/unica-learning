import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { productAfter } from "@/lib/product-monitoring";

type Obstacle = "size" | "unmatched" | "busy" | "quota" | "frequency" | "daily" | "admission" | "send_closed" | "send_refused";

export function admissionObstacle(status: string): Obstacle {
  switch (status) {
    case "size": case "busy": case "quota": case "frequency": case "daily": return status;
    case "page": return "unmatched";
    default: return "admission";
  }
}

export function scanObstacle(db: SupabaseClient<Database>, parent: string, child: string, reason: Obstacle) {
  if (process.env.VERCEL_ENV !== "production") return;
  productAfter(after, async () => {
    const result = await db.rpc("queue_scan_obstacle", { p_parent: parent, p_child: child, p_reason: reason });
    if (result.error) throw new Error("queue_scan_obstacle");
  }, "scan.recovery_failed", { step: "notice" });
}
