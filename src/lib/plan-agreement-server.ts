import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";

export const NOTICE_METADATA = "maya_notice";

const CHECKOUT_TRIES = 2;

export interface RestartNotice { id: string; version: string }

export async function recordCheckoutNotice(db: SupabaseClient<Database>, sessionId: string, version: string): Promise<void> {
  for (let tried = 1; ; tried++) {
    const { error } = await db.rpc("record_plan_checkout_notice", { p_session: sessionId, p_version: version });
    if (!error) return;
    if (tried === CHECKOUT_TRIES) throw new Error(`Checkout notice: ${error.message}`);
  }
}

export async function previewRestartNotice(db: SupabaseClient<Database>, restart: { parent: string; card: string; generation: number }): Promise<RestartNotice> {
  const { data, error } = await db.rpc("preview_plan_restart", {
    p_parent: restart.parent, p_card: restart.card, p_generation: restart.generation, p_version: MAYA_NOTICE_VERSION,
  });
  if (error) throw new Error(`Restart notice: ${error.message}`);
  if (typeof data !== "string") throw new Error("Restart notice: the family is not available");
  return { id: data, version: MAYA_NOTICE_VERSION };
}

export interface RestartPress { notice: string; at: Date }

export async function savePlanRestartPress(db: SupabaseClient<Database>, parent: string, press: RestartPress): Promise<void> {
  const { error } = await db.rpc("press_plan_restart", { p_parent: parent, p_preview: press.notice, p_pressed_at: press.at.toISOString() });
  if (error) throw new Error(`Restart press: ${error.message}`);
}

export async function unpressedRestart(db: SupabaseClient<Database>, restart: { parent: string; card: string; notice: string }): Promise<number | null> {
  const { data, error } = await db.from("maya_notice_restarts").select("generation, pressed_at")
    .eq("id", restart.notice).eq("parent_id", restart.parent).eq("card_setup_id", restart.card).maybeSingle();
  if (error) console.error("[plan] restart screen not read", error.message);
  return data && data.pressed_at === null ? data.generation : null;
}

export async function cardsWaitingForNotice(db: SupabaseClient<Database>, parent: string): Promise<ReadonlySet<string>> {
  const { data, error } = await db.rpc("cards_waiting_for_notice", { p_parent: parent, p_version: MAYA_NOTICE_VERSION });
  if (error) throw new Error(`Plans waiting for the notice: ${error.message}`);
  if (!Array.isArray(data)) throw new Error("Plans waiting for the notice: unknown answer");
  return new Set(data);
}
