import "server-only";
import { after } from "next/server";
import type { CheckoutCardSeams } from "@/lib/card-checkout";
import { emailConfigProblem } from "@/lib/email-delivery";
import { recordConfirmedCard } from "@/lib/saved-card";
import { savedCards } from "@/lib/saved-card-server";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";
import { sendQueuedWorkbookWelcome } from "@/lib/workbook-email-server";

/**
 * The webhook's checkout seams (card-checkout.ts) on the live site, or null without the secret key or the Stripe key.
 * A saved card queues its welcome after the answer, as the thank-you page does (recordCardSaved); the welcome's send
 * key makes it once only.
 */
export function liveCheckoutCards(): CheckoutCardSeams | null {
  const admin = adminClient();
  const client = stripe();
  if (!admin || !client) return null;
  const cards = savedCards(admin, client);
  return {
    retrieve: (id) => client.checkout.sessions.retrieve(id, { expand: ["setup_intent"] }),
    async record(evidence) {
      const recorded = await recordConfirmedCard(evidence, cards);
      if (recorded.state === "saved" && !emailConfigProblem()) after(async () => {
        try { await sendQueuedWorkbookWelcome(admin, evidence.ref); }
        catch { console.error("[workbook email] welcome remains queued", evidence.ref); }
      });
      return recorded;
    },
  };
}
