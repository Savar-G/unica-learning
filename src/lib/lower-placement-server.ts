import "server-only";
import { lowerPlacement } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";

/** A failed read is distinct from a successful read without a lower result. */
export async function lowerPlacementForReport(childId: string): Promise<"lower" | "unread" | "none"> {
  const admin = adminClient();
  if (!admin) return "unread";
  try {
    return await lowerPlacement(admin, childId) ? "lower" : "none";
  } catch {
    console.error("[report] newest placement read failed");
    return "unread";
  }
}
