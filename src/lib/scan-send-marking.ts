import "server-only";
import { monitorProduct } from "@/lib/product-monitoring";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { adminClient } from "@/lib/supabase-auth";
import { childPlanAccess, markingDecision, type ChildPlanAccess } from "@/lib/scan-marking-access";
import { processScanMarking } from "@/lib/scan-marking-server";

type Env = Readonly<Record<string, string | undefined>>;

// External (Next.js / Vercel Hobby): after() shares the route handler's maxDuration budget (300 s max on Vercel Hobby Fluid Compute).
export const SEND_MARKING_LIMIT_MS = 300_000;
export const SEND_MARKING_MAX_PHOTOS = 6;
export const SEND_MARKING_LEASE_MS = 180_000;
export const SEND_MARKING_MARGIN_MS = 15_000;
export const SEND_MARKING_SLOT_WAITS_MS = [1_000, 2_000, 4_000, 8_000] as const;

export async function familySlotFree(db: SupabaseClient<Database>, parent: string, at: string): Promise<boolean> {
  try {
    const [uploads, checks, jobs] = await Promise.all([
      db.from("scan_photos").select("id").eq("parent_id", parent).eq("state", "processing").gt("lease_until", at).gt("expires_at", at).limit(1),
      db.from("scan_calibrations").select("photo_id").eq("parent_id", parent).eq("state", "running").gt("lease_until", at).limit(1),
      db.from("scan_marking_jobs").select("photo_id").eq("parent_id", parent).in("state", ["running", "extracted"]).gt("lease_until", at).limit(1),
    ]);
    if (uploads.error || checks.error || jobs.error) { monitorProduct("scan.recovery_failed", { step: "marking" }); return false; }
    return !uploads.data.length && !checks.data.length && !jobs.data.length;
  } catch { monitorProduct("scan.recovery_failed", { step: "marking" }); return false; }
}

export async function sendMarkingStart(db: SupabaseClient<Database>, parent: string, child: string, sent: readonly string[],
  env: Env = process.env, plan: ChildPlanAccess = childPlanAccess): Promise<string[]> {
  if (!sent.length) return [];
  try {
    const decision = await markingDecision(db, parent, env, { child }, plan);
    if (decision.reason === "read_failed") monitorProduct("scan.recovery_failed", { step: "marking" });
    if (!decision.open) return [];
  } catch { monitorProduct("scan.recovery_failed", { step: "marking" }); return []; }
  return [...new Set(sent)].sort().slice(0, SEND_MARKING_MAX_PHOTOS);
}

export type SendMarkingResult = Awaited<ReturnType<typeof processScanMarking>> | "error" | "not-started";
export interface SendMarkingDeps {
  env?: Env;
  plan?: ChildPlanAccess;
  db?: (signal: AbortSignal) => SupabaseClient<Database> | null;
  mark?: typeof processScanMarking;
  slot?: typeof familySlotFree;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export async function markSentPhotos(parent: string, photos: readonly string[], startedAt: number, deps: SendMarkingDeps = {}): Promise<Record<string, SendMarkingResult>> {
  const env = deps.env ?? process.env, plan = deps.plan ?? childPlanAccess, mark = deps.mark ?? processScanMarking, slot = deps.slot ?? familySlotFree;
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const results: Record<string, SendMarkingResult> = Object.fromEntries(photos.map((p) => [p, "not-started" as const]));
  const end = startedAt + SEND_MARKING_LIMIT_MS - SEND_MARKING_MARGIN_MS;
  const fits = (wait = 0) => now() + wait + SEND_MARKING_LEASE_MS <= end;
  const left = end - now();
  if (!photos.length || left <= 0) return results;
  const db = (deps.db ?? adminClient)(AbortSignal.timeout(left));
  if (!db) return results;
  const slotFree = async () => {
    for (let n = 0; fits(); n++) {
      if (await slot(db, parent, new Date(now()).toISOString())) return fits();
      const wait = SEND_MARKING_SLOT_WAITS_MS[Math.min(n, SEND_MARKING_SLOT_WAITS_MS.length - 1)];
      if (!fits(wait)) return false;
      await sleep(wait);
    }
    return false;
  };
  for (const photo of photos) {
    if (!await slotFree()) break;
    try { results[photo] = await mark(db, parent, photo, env, plan); }
    catch { monitorProduct("scan.marking_failed", { photoId: photo }); results[photo] = "error"; }
  }
  const counts: Record<string, number> = {};
  for (const r of Object.values(results)) counts[r] = (counts[r] ?? 0) + 1;
  console.info("[scan-send-marking]", JSON.stringify(counts));
  return results;
}
