import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";

export const CONTACT_MAX = 20;
export const CONTACT_WINDOW_SECONDS = 60 * 60;

export interface ContactLimit {
  claim(): Promise<boolean>;
}

export function contactLimit(admin: SupabaseClient<Database> | null): ContactLimit {
  return {
    async claim() {
      if (!admin) throw new Error("contact limit: no secret key");
      const { data, error } = await admin.rpc("claim_contact_message", { p_max: CONTACT_MAX, p_window_seconds: CONTACT_WINDOW_SECONDS });
      if (error) throw new Error(`contact limit: ${error.message}`);
      return data === true;
    },
  };
}
