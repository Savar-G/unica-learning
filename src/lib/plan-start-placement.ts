import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import type { Database } from "@/lib/database";
import { lowerPlacement } from "@/lib/lower-placement";
import { monitorProduct } from "@/lib/product-monitoring";
import { CARD_READ, customerSubscriptions } from "@/lib/stripe-subscriptions";

type Db = SupabaseClient<Database>;
type StartCard = { id: string; parent: string; child: string; customer: string };

/** Report an unexpected or unreadable placement after a confirmed plan, without delaying its response on a stuck read. */
export async function auditStartedPlanPlacement(db: Db, child: string, cardId: string): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reason: "plan_started" | "placement_unread" = "plan_started";
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Placement read timed out"));
      }, 3_000);
    });
    if (!await Promise.race([lowerPlacement(db, child, controller.signal), deadline])) return;
  } catch {
    reason = "placement_unread";
    console.error("[billing] placement of a started plan could not be read");
  } finally {
    clearTimeout(timer);
  }
  // This is the same staff alert used by the card sweep for a recovered plan.
  monitorProduct("billing.lower_placement_hold", { reason, cardId });
}

/**
 * On a lower-placement refusal, reconcile an existing card-id hold with a read-only Stripe query. The hold is for
 * pre-admission reads. Admission checks the family's deletion fence under the parent lock and creates the durable
 * record before any subscription create. An open record still blocks deletion after this hold is gone.
 */
export async function releaseLowerPlacementHold(db: Db, stripe: () => Stripe | null, card: StartCard): Promise<void> {
  const tellStaff = (reason: "retry" | "customer_changed" | "plan_found") =>
    monitorProduct("billing.lower_placement_hold", { reason, cardId: card.id });
  try {
    const hold = await db.from("family_card_operations").select("started_at")
      .eq("id", card.id).eq("parent_id", card.parent).maybeSingle();
    if (hold.error) throw new Error("Start hold read failed");
    if (!hold.data) return;

    const client = stripe();
    if (!client) throw new Error("Stripe unavailable");
    const plans = await customerSubscriptions(client, card.customer, CARD_READ);
    if (plans.some((plan) => (typeof plan.customer === "string" ? plan.customer : plan.customer?.id) !== card.customer)) {
      throw new Error("Stripe subscription scope changed");
    }

    // Confirm that this remains the customer deletion will read, and compare the newest start key after the Stripe read.
    const [owner, start] = await Promise.all([
      db.from("card_setups").select("stripe_customer_id").eq("id", card.id)
        .eq("parent_id", card.parent).eq("child_id", card.child).maybeSingle(),
      db.from("plan_starts").select("start_key").eq("card_setup_id", card.id).eq("parent_id", card.parent)
        .order("generation", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (owner.error || !owner.data || start.error) throw new Error("Start card read failed");
    if (owner.data.stripe_customer_id !== card.customer) {
      tellStaff("customer_changed");
      return;
    }

    const key = start.data?.start_key;
    const found = plans.some(({ metadata }) => key ? metadata.start_key === key : metadata.card_setup === card.id);
    // An overlapping request can replace the card-id hold while Stripe is being read. Release only the row we read.
    const released = await db.from("family_card_operations").delete()
      .eq("id", card.id).eq("parent_id", card.parent).eq("started_at", hold.data.started_at).select("id");
    if (released.error || !released.data?.length) throw new Error("Start hold changed during the check");
    if (found) tellStaff("plan_found");
  } catch {
    tellStaff("retry");
  }
}
