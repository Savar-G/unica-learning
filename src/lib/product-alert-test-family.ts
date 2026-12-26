import "server-only";
import type { ProductEvent } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-admin";

const LOOKUP_MS = 1_500;
const lookup = () => adminClient(AbortSignal.timeout(LOOKUP_MS), { retry: false });

export async function isTestParent(parent: string, db = lookup()): Promise<boolean> {
  if (!db) return false;
  const [test, admin] = await Promise.all([
    db.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle(),
    db.from("admin_users").select("user_id").eq("user_id", parent).maybeSingle(),
  ]);
  return Boolean(test.data || admin.data);
}

export async function isTestEvent({ attributes }: ProductEvent): Promise<boolean> {
  const { kind, photoId, callId } = attributes;
  if (kind === "admin_test") return true;
  if (typeof photoId !== "string" && typeof callId !== "string") return false;
  const db = lookup();
  if (!db) return false;
  const owner = typeof photoId === "string"
    ? await db.from("scan_photos").select("parent_id").eq("id", photoId).maybeSingle()
    : await db.from("maya_calls").select("parent_id").eq("id", String(callId)).maybeSingle();
  return owner.data?.parent_id ? isTestParent(owner.data.parent_id, db) : false;
}
