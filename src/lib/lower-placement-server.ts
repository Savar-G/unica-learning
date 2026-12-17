import "server-only";
import { lowerPlacement } from "@/lib/lower-placement";
import { adminClient } from "@/lib/supabase-auth";

/** Whether the child's newest finished placement is below the levels sold. True when it cannot be read: nothing is sold then. */
export async function placedLower(childId: string): Promise<boolean> {
  const admin = adminClient();
  if (!admin) return true;
  return lowerPlacement(admin, childId).then((lower) => lower !== null, (error) => {
    console.error("[report] newest placement read failed", error instanceof Error ? error.message : String(error));
    return true;
  });
}
