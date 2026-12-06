import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database";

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

export async function registerReportCheckout(db: SupabaseClient<Database>, checkout: {
  cardId: string; customer: string; sessionId: string; version: "v1" | "v2"; reportId: string;
}) {
  const { data, error } = await db.rpc("register_report_checkout", {
    p_card: checkout.cardId, p_customer: checkout.customer, p_session: checkout.sessionId,
    p_version: checkout.version, p_report: checkout.reportId,
  });
  if (error) throw new Error(`Report checkout registration: ${error.message}`);
  return checkoutStatus(data);
}

export async function reportCheckoutBilling(db: SupabaseClient<Database>, cardId: string): Promise<
  { status: "legacy" | "refused" } | { status: "final"; id: string; paymentMethod: string }
> {
  const { data, error } = await db.rpc("report_checkout_billing", { p_card: cardId });
  if (error) throw new Error(`Report checkout billing: ${error.message}`);
  if (data && typeof data === "object" && !Array.isArray(data)) {
    if (data.status === "legacy" || data.status === "refused") return { status: data.status };
    if (data.status === "final" && typeof data.id === "string" && typeof data.paymentMethod === "string") {
      return { status: data.status, id: data.id, paymentMethod: data.paymentMethod };
    }
  }
  throw new Error("Invalid report checkout billing status");
}
