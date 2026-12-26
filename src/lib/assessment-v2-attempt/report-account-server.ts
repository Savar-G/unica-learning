import "server-only";
import { sessionClient } from "@/lib/supabase-auth";
import type { ReportAccount } from "./test-client";

export async function reportAccount(): Promise<ReportAccount | null> {
  try {
    const { data: { user } } = await (await sessionClient()).auth.getUser();
    return user?.id && user.email && user.email_confirmed_at ? { parentId: user.id, email: user.email } : null;
  } catch {
    return null;
  }
}
