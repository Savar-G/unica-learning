import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import { formatInZone } from "@/lib/family-time";
import { loadFamilyZone } from "@/lib/family-time-server";
import { hasFreeMonth, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { PLANS, isPlanCurrency } from "@/lib/site";
import { adminClient } from "@/lib/supabase-auth";

const AGREED_CENTS = Math.round(PLANS.one.price * 100);

type OfferAnswer = { data: Json | null; error: { message: string } | null };

async function offerOf(db: SupabaseClient<Database>, parent: string, { data, error }: OfferAnswer): Promise<FamilyPlanOffer | null> {
  if (error) throw new Error(`Family plan offer: ${error.message}`);
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { monthly_cents: cents, window, ends_at: endsAt, currency = "CAD" } = data;
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents <= 0 || !isPlanCurrency(currency)) return null;
  const terms = { monthly: cents / 100, ...(currency !== "CAD" && { currency }) };
  if (window === "new" || window === "own" || window === "none" || window === "ended") return { ...terms, window };
  if (window !== "open" || typeof endsAt !== "string" || !Number.isFinite(Date.parse(endsAt))) return null;
  const zone = await loadFamilyZone(db, parent);
  return { ...terms, window, endsAt, endsOn: formatInZone(endsAt, zone, { year: "numeric", month: "long", day: "numeric" }) };
}

export const readFamilyPlanOffer = async (db: SupabaseClient<Database>, parent: string, child: string) =>
  offerOf(db, parent, await db.rpc("family_plan_offer_v3", { p_parent: parent, p_child: child, p_agreed_cents: AGREED_CENTS }));

export const tellFamilyPlanOffer = async (db: SupabaseClient<Database>, parent: string, child: string) =>
  offerOf(db, parent, await db.rpc("tell_family_plan_offer_v2", { p_parent: parent, p_child: child, p_agreed_cents: AGREED_CENTS }));

export async function loadFamilyPlanOffer(parent: string, child: string): Promise<FamilyPlanOffer | null> {
  const db = adminClient();
  if (!db) return null;
  try { return await readFamilyPlanOffer(db, parent, child); }
  catch { return null; }
}

export async function showFamilyPlanOffer(parent: string, child: string): Promise<FamilyPlanOffer | null> {
  const db = adminClient();
  if (!db) return null;
  try { return await tellFamilyPlanOffer(db, parent, child); }
  catch (e) {
    console.error("[plan] offer not recorded", e instanceof Error ? e.message : "failed");
    return null;
  }
}

export async function recordCheckoutTerms(db: SupabaseClient<Database>, p: { cardId: string; sessionId: string; offer: FamilyPlanOffer }): Promise<boolean> {
  const { data, error } = await db.rpc("record_plan_checkout_terms_v2", {
    p_card: p.cardId, p_session: p.sessionId, p_agreed_cents: AGREED_CENTS, p_monthly_cents: Math.round(p.offer.monthly * 100),
    p_window: p.offer.window, p_currency: p.offer.currency ?? "CAD", ...(p.offer.window === "open" && { p_ends_at: p.offer.endsAt }),
  });
  if (error) throw new Error(`Checkout terms: ${error.message}`);
  return data === true;
}

export async function familyKeepsFreeMonth(db: SupabaseClient<Database>, parent: string): Promise<boolean> {
  const { data, error } = await db.from("children").select("id").eq("parent_id", parent).order("created_at").order("id").limit(1).maybeSingle();
  if (error) throw new Error(`Free month child: ${error.message}`);
  if (!data) return false;
  return hasFreeMonth(await tellFamilyPlanOffer(db, parent, data.id));
}
