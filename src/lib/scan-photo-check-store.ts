import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import { decisionClient, type DecisionClient } from "@/lib/decision-client";
import type { AiUsageTag } from "@/lib/ai-usage";
import { fakeDecisionClient, noul } from "@/lib/decision-client-fake";
import { STRAIGHT_PART, scanPartPath } from "@/lib/scan-crops";
import { scanChecksDecision, type Env } from "@/lib/scan-marking-access";
import { SCAN_BUCKET } from "@/lib/scan-photo-server";
import { PHOTO_CHECK_STALE_SECONDS, PHOTO_CHECK_TIMEOUT_MS, photoCheckView, type PhotoCheckStore, type PhotoCheckView } from "@/lib/scan-photo-check";

export function photoCheckStore(db: SupabaseClient<Database>, scope: { photo: string; env?: Env }): PhotoCheckStore {
  const env = scope.env ?? process.env;
  const decide = (parent: string) => scanChecksDecision(db, parent, env, { photo: scope.photo }).catch(() => ({ open: false, reason: "unavailable" }));
  const access = async (parent: string): Promise<"closed" | "test" | "families"> => {
    const d = await decide(parent);
    return !d.open ? "closed" : d.reason === "test_family" ? "test" : "families";
  };
  const own = (photo: string) => { if (photo !== scope.photo) throw new Error("photo check: another photo"); };
  return {
    async eligible(parent) { return (await decide(parent)).open; },
    async claim({ parent, photo, token }) {
      own(photo);
      const { data, error } = await db.rpc("claim_photo_check", { p_parent: parent, p_id: photo, p_token: token, p_stale_seconds: PHOTO_CHECK_STALE_SECONDS, p_access: await access(parent) });
      return !error && data === true;
    },
    async straight({ parent, photo }) {
      const { data, error } = await db.from("scan_calibrations").select("state,lease_token,result").eq("photo_id", photo).eq("parent_id", parent).maybeSingle();
      if (error) throw new Error("photo check: calibration");
      const parts = (data?.result as { parts?: unknown } | null)?.parts;
      if (!data || data.state !== "ready" || !data.lease_token || !Array.isArray(parts) || !parts.includes(STRAIGHT_PART)) return null;
      const file = await db.storage.from(SCAN_BUCKET).download(scanPartPath(parent, photo, data.lease_token, STRAIGHT_PART));
      if (file.error) throw new Error("photo check: straight page");
      return new Uint8Array(await file.data.arrayBuffer());
    },
    async finish({ parent, photo, token, result }) {
      own(photo);
      const { data, error } = await db.rpc("finish_photo_check", { p_parent: parent, p_id: photo, p_token: token, p_result: result as unknown as Json, p_access: await access(parent) });
      return !error && data === true;
    },
  };
}

export async function readPhotoCheckView(db: SupabaseClient<Database>, parent: string, photo: string): Promise<PhotoCheckView> {
  const { data, error } = await db.from("scan_photos").select("photo_check").eq("id", photo).eq("parent_id", parent).maybeSingle();
  return error || !data ? null : photoCheckView(data.photo_check);
}

export function photoCheckClient(env: Readonly<Record<string, string | undefined>> = process.env, usage?: AiUsageTag): DecisionClient | null {
  const fake = env.NODE_ENV === "production" ? undefined : env.PHOTO_CHECK_FAKE;
  if (fake === "blurry" || fake === "clear") {
    return fakeDecisionClient({ model: "fake/photo-check", usd: null, answer: () => new Promise((resolve) => setTimeout(() => resolve({ blurry: noul(fake === "blurry" ? 0.9 : 0.04) }), 1500)) });
  }
  if (usage && usage.feature !== "photo_check") return null;
  try { return decisionClient(env, undefined, { maxRetries: 0, timeout: PHOTO_CHECK_TIMEOUT_MS, usage: { ...usage, feature: "photo_check" } }); } catch { return null; }
}
