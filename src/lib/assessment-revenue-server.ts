import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { stripeWithin } from "./stripe";
import { invoiceCollection, referralPages } from "./referral-stripe";
import { CARD_READ } from "./stripe-subscriptions";

type Due = Database["public"]["Functions"]["assessment_revenue_due"]["Returns"][number];
const id = (value: string | { id: string } | null | undefined) => typeof value === "string" ? value : value?.id;
const requireLive = (live: boolean) => { if (!live) throw new Error("Test payment excluded"); };

export async function assessmentReceipts(client: Stripe, due: Due) {
  const invoices = await referralPages(after => client.invoices.list({
    customer: due.customer, subscription: due.subscription, status: "paid", limit: 100,
    created: { gte: Math.floor(Date.parse(due.observed_at) / 1000) - 100 * 86400 },
    ...(after ? { starting_after: after } : {}),
  }, CARD_READ));
  const receipts = [];
  for (const invoice of invoices) {
    requireLive(invoice.livemode);
    if (id(invoice.customer) !== due.customer || id(invoice.parent?.subscription_details?.subscription) !== due.subscription) {
      throw new Error("Payment does not match the report checkout");
    }
    const paid = invoice.status_transitions.paid_at;
    if (invoice.currency !== "cad" || !paid || paid * 1000 > Date.parse(due.observed_at)) continue;
    const { netCents, actualPayment } = await invoiceCollection(client, invoice, due.customer, requireLive);
    if (actualPayment) receipts.push({ invoice: invoice.id, paid_at: new Date(paid * 1000).toISOString(), net_cents: netCents });
  }
  return receipts;
}

export async function syncReceipts(db: SupabaseClient<Database>, parent: string, due: Due[]) {
  const client = stripeWithin(AbortSignal.timeout(12000));
  if (!client) return;
  let failed = false;
  for (const row of due) {
    try {
      const receipts = await assessmentReceipts(client, row);
      const { error } = await db.rpc("save_assessment_receipts", {
        p_attempt: row.attempt, p_subscription: row.subscription, p_parent: parent,
        p_observed_at: row.observed_at, p_receipts: receipts,
      });
      if (error) failed = true;
    } catch { failed = true; }
  }
  if (failed) throw new Error("Some assessment receipts could not be synced");
}
