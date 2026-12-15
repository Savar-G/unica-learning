import "server-only";
import type Stripe from "stripe";
import { CARD_READ } from "@/lib/stripe-subscriptions";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";
import type { ReportCheckoutVersion } from "@/lib/saved-card";

type CheckoutStatus =
  | { status: "eligible" | "saved" | "not_found" }
  | { status: "redirect"; reportId: string };

function checkoutStatus(data: Json): CheckoutStatus {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    if (data.status === "eligible" || data.status === "saved" || data.status === "not_found") return { status: data.status };
    if (data.status === "redirect" && typeof data.reportId === "string") return { status: "redirect", reportId: data.reportId };
  }
  throw new Error("Invalid report checkout status");
}

export async function reportCheckoutStatus(db: SupabaseClient<Database>, parentId: string, attemptId: string) {
  const { data, error } = await db.rpc("report_checkout_status", { p_parent: parentId, p_attempt: attemptId });
  if (error) throw new Error(`Report checkout availability: ${error.message}`);
  return checkoutStatus(data);
}

/** The database answered and refused: its transaction rolled back, so nothing was registered. A lost connection is not this. */
export class ReportCheckoutRefused extends Error {}

export async function registerReportCheckout(db: SupabaseClient<Database>, checkout: {
  cardId: string; customer: string; sessionId: string; version: ReportCheckoutVersion; reportId: string;
}) {
  const { data, error } = await db.rpc("register_report_checkout", {
    p_card: checkout.cardId, p_customer: checkout.customer, p_session: checkout.sessionId,
    p_version: checkout.version, p_report: checkout.reportId,
  });
  if (error) {
    const message = `Report checkout registration: ${error.message}`;
    throw typeof error.code === "string" && error.code !== "" ? new ReportCheckoutRefused(message) : new Error(message);
  }
  return checkoutStatus(data);
}

/** An old unversioned save may be a v2 Checkout that was never registered. */
export async function legacyReportCardStatus(client: Stripe, customerId: string) {
  const customer = await client.customers.retrieve(customerId, {}, CARD_READ);
  if (customer.deleted) return "no_card";
  return customer.metadata.v2_attempt_id ? "report_acceptance_required" : "allowed";
}

export async function reportCheckoutBilling(db: SupabaseClient<Database>, cardId: string): Promise<
  { status: "legacy"; explicit?: true; excludedMethods?: string[] } | { status: "refused" } | { status: "final"; id: string; paymentMethod: string }
> {
  const { data, error } = await db.rpc("report_checkout_billing", { p_card: cardId });
  if (error) throw new Error(`Report checkout billing: ${error.message}`);
  if (data && typeof data === "object" && !Array.isArray(data)) {
    // `explicit`: the database recorded this card as a v1 save. Only an unversioned save needs Stripe's own evidence.
    if (data.status === "legacy") {
      const excludedMethods = data.excludedMethods;
      if (excludedMethods !== undefined && (!Array.isArray(excludedMethods) || !excludedMethods.every(method => typeof method === "string"))) {
        throw new Error("Invalid excluded checkout methods");
      }
      return { status: "legacy", ...(data.explicit === true && { explicit: true }), ...(excludedMethods && { excludedMethods }) };
    }
    if (data.status === "refused") return { status: "refused" };
    if (data.status === "final" && typeof data.id === "string" && typeof data.paymentMethod === "string") {
      return { status: data.status, id: data.id, paymentMethod: data.paymentMethod };
    }
  }
  throw new Error("Invalid report checkout billing status");
}
