import "server-only";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";

export const NOTICE_METADATA = "maya_notice";

const CHECKOUT_TRIES = 2;

export interface RestartNotice { id: string; version: string }

const beforeMigration = (error: PostgrestError | null) => error?.code === "PGRST202";

export async function recordCheckoutNotice(db: SupabaseClient<Database>, sessionId: string, version: string): Promise<void> {
  for (let tried = 1; ; tried++) {
    const { error } = await db.rpc("record_plan_checkout_notice", { p_session: sessionId, p_version: version });
    if (!error) return;
    if (beforeMigration(error)) return console.warn("[plan agreement] the database has no place for the checkout notice yet");
    if (tried === CHECKOUT_TRIES) throw new Error(`Checkout notice: ${error.message}`);
  }
}

export async function previewRestartNotice(db: SupabaseClient<Database>, restart: { parent: string; card: string; generation: number }): Promise<RestartNotice | null> {
  const { data, error } = await db.rpc("preview_plan_restart", {
    p_parent: restart.parent, p_card: restart.card, p_generation: restart.generation, p_version: MAYA_NOTICE_VERSION,
  });
  if (beforeMigration(error)) return null;
  if (error) throw new Error(`Restart notice: ${error.message}`);
  if (typeof data !== "string") throw new Error("Restart notice: the family is not available");
  return { id: data, version: MAYA_NOTICE_VERSION };
}

export async function agreeToRestart(db: SupabaseClient<Database>, restart: { parent: string; card: string; generation: number; notice?: string }): Promise<"agreed" | "stale"> {
  const { data, error } = await db.rpc("agree_plan_restart", {
    p_parent: restart.parent, p_card: restart.card, p_generation: restart.generation, p_version: MAYA_NOTICE_VERSION,
    ...(restart.notice && { p_preview: restart.notice }),
  });
  if (beforeMigration(error) && !restart.notice) return "agreed";
  if (error) throw new Error(`Restart agreement: ${error.message}`);
  if (data !== "agreed" && data !== "stale") throw new Error("Restart agreement: unknown answer");
  return data;
}
