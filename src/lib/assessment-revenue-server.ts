import "server-only";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database";
import { stripeWithin } from "./stripe";
import { invoiceCollection, referralPages } from "./referral-stripe";
import { CARD_READ } from "./stripe-subscriptions";
import { spendConfig } from "./maya-spend";

type Due = Database["public"]["Functions"]["assessment_revenue_due"]["Returns"][number];
const id = (value: string | { id: string } | null | undefined) => typeof value === "string" ? value : value?.id;
const requireLive = (live: boolean) => { if (!live) throw new Error("Test payment excluded"); };

export async function assessmentReceipts(client: Stripe, due: Due, { usdToCad }: { usdToCad: number } = spendConfig()) {
  const invoices = await referralPages(after => client.invoices.list({
    customer: due.customer, subscription: due.subscription, status: "paid", limit: 100,
    ...(after ? { starting_after: after } : {}),
  }, CARD_READ));
  const paidAt = (invoice: Stripe.Invoice) => invoice.status_transitions.paid_at ?? 0;
  invoices.sort((a, b) => paidAt(a) - paidAt(b) || a.id.localeCompare(b.id));
  const observed = Date.parse(due.observed_at);
  const oldestReportingDate = observed - 62 * 86_400_000;
  let foundFirstNetPayment = false;
  const receipts = [];
  for (const invoice of invoices) {
    requireLive(invoice.livemode);
    if (id(invoice.customer) !== due.customer || id(invoice.parent?.subscription_details?.subscription) !== due.subscription) {
      throw new Error("Payment does not match the report checkout");
    }
    const paid = paidAt(invoice);
    const toCad = invoice.currency === "cad" ? 1 : invoice.currency === "usd" ? usdToCad : null;
    if (toCad === null || !paid || paid * 1000 > observed) continue;
    if (foundFirstNetPayment && paid * 1000 < oldestReportingDate) continue;
    const { netCents, actualPayment } = await invoiceCollection(client, invoice, due.customer, requireLive);
    if (netCents > 0) foundFirstNetPayment = true;
    if (actualPayment) receipts.push({ invoice: invoice.id, paid_at: new Date(paid * 1000).toISOString(), net_cents: Math.round(netCents * toCad) });
  }
  return receipts;
}

export async function syncReceipts(db: SupabaseClient<Database>, parent: string, due: Due[]) {
  const results = await Promise.allSettled(due.map(async row => {
    const client = stripeWithin(AbortSignal.timeout(12000));
    if (!client) return;
    const receipts = await assessmentReceipts(client, row);
    const { error } = await db.rpc("save_assessment_receipts", {
      p_attempt: row.attempt, p_subscription: row.subscription, p_parent: parent,
      p_observed_at: row.observed_at, p_receipts: receipts,
    });
    if (error) throw error;
  }));
  if (results.some(result => result.status === "rejected")) throw new Error("Some assessment receipts could not be synced");
}
