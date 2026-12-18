import "server-only";
import { after } from "next/server";
import type { CheckoutCardSeams } from "@/lib/card-checkout";
import { emailConfigProblem } from "@/lib/email-delivery";
import { recordConfirmedCard } from "@/lib/saved-card";
import { savedCards } from "@/lib/saved-card-server";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";
import { sendQueuedWorkbookWelcome } from "@/lib/workbook-email-server";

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
