import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanAccess } from "@/lib/plan-access";
import { markingAccess } from "@/lib/scan-marking-server";
import { parentExplanationStore } from "@/lib/parent-problem-explanation-store";
import { explanationAiClient } from "@/lib/parent-problem-explanation-ai";
import { explainParentProblem, type ExplanationRef } from "@/lib/parent-problem-explanation";

export async function explanationPlanClosed(db: SupabaseClient<Database>, parent: string, photo: string): Promise<boolean> {
  const { data, error } = await db.from("scan_photos").select("child_id").eq("id", photo).eq("parent_id", parent).maybeSingle();
  if (error || !data) return false;
  const access = await childPlanAccess({ parentId: parent, childId: data.child_id }, { db });
  return !access.open && access.reason !== "read_failed";
}

export async function explanationPlanOpen(db: SupabaseClient<Database>, parent: string, photo: string): Promise<boolean> {
  const { data, error } = await db.from("scan_photos").select("child_id").eq("id", photo).eq("parent_id", parent).maybeSingle();
  if (error || !data) return false;
  return (await childPlanAccess({ parentId: parent, childId: data.child_id }, { db })).open;
}

export async function parentProblemExplanation(db: SupabaseClient<Database>, ref: ExplanationRef, sessionActive: () => Promise<boolean>, signal: AbortSignal) {
  const active = async () => await sessionActive() && (await markingAccess(db, ref.parent, process.env, { photo: ref.photo }) || await explanationPlanOpen(db, ref.parent, ref.photo));
  return explainParentProblem(parentExplanationStore(db), ref, crypto.randomUUID(), explanationAiClient(process.env, undefined, { feature: "explain", parentId: ref.parent, source: { kind: "scan_photo", id: ref.photo } }), { active, signal });
}
