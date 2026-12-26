import "server-only";
import { markedFamily } from "@/lib/marked-family";
import type { ProductEvent } from "@/lib/product-monitoring";
import { adminClient } from "@/lib/supabase-admin";

const LOOKUP_MS = 1_500;
const lookup = () => adminClient(AbortSignal.timeout(LOOKUP_MS), { retry: false });

export const isTestParent = (parent: string) => markedFamily(parent, lookup());

export async function isTestEvent({ attributes }: ProductEvent): Promise<boolean> {
  const { kind, photoId, callId, cardId } = attributes;
  if (kind === "admin_test") return true;
  const [table, id] = photoId ? ["scan_photos", photoId] as const : callId ? ["maya_calls", callId] as const : ["card_setups", cardId] as const;
  const db = id ? lookup() : null;
  if (!db) return false;
  const { data } = await db.from(table).select("parent_id").eq("id", String(id)).maybeSingle();
  return data?.parent_id ? markedFamily(data.parent_id, db) : false;
}
