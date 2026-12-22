import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { referralStore } from "@/lib/referral-store";
import { stripeReferrals } from "@/lib/referral-stripe";
import { recordFamilyPayments } from "@/lib/referrals";

export async function preserveReferralBeforeDeletion(db: SupabaseClient<Database>, parent: string, client: Stripe | null) {
  const store = referralStore(db);
  const reply = await store.command({ action: "deletion_history", parent });
  if (!reply.ok || !reply.financial) throw new Error("Referral deletion history unreadable");
  if (!reply.financial.needed) return;
  if (!client) throw new Error("Referral deletion provider unavailable");
  const key = process.env.STRIPE_SECRET_KEY ?? "", mode = process.env.STRIPE_REFERRAL_MODE;
  if (mode !== "live" && mode !== "test" && !/^(?:sk|rk)_(live|test)_/.test(key)) throw new Error("Referral provider mode is required");
  const provider = stripeReferrals(client, mode === "live" || (!mode && /^(?:sk|rk)_live_/.test(key)));
  await recordFamilyPayments(parent, { store, provider });
}
