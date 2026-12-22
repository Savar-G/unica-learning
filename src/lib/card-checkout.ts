import type Stripe from "stripe";
import type { CardEvidence, CardUnavailable, RecordedCard } from "@/lib/saved-card";
import { checkoutEvidence } from "@/lib/saved-card-server";
import { REPORT_SOURCE } from "@/lib/stripe";

export const CHECKOUT_COMPLETED = "checkout.session.completed";

export interface CheckoutCardSeams {
  retrieve(id: string): Promise<Stripe.Checkout.Session>;
  record(evidence: CardEvidence): Promise<RecordedCard | CardUnavailable | { state: "missing" }>;
}

export type CheckoutOutcome = "ignored" | "saved" | "refused" | "missing" | "unavailable" | "unknown" | "agreement_pending";

export function reportSetupSession(object: unknown): string | null {
  const s = (object ?? {}) as { id?: unknown; mode?: unknown; metadata?: Record<string, unknown> | null };
  if (typeof s.id !== "string" || s.mode !== "setup") return null;
  const metadata = s.metadata ?? {};
  return metadata.source === REPORT_SOURCE && typeof metadata.ref === "string" && metadata.ref ? s.id : null;
}

export async function recordCheckoutCard(sessionId: string, completedAt: Date, seams: CheckoutCardSeams): Promise<CheckoutOutcome> {
  const session = await seams.retrieve(sessionId);
  const evidence = checkoutEvidence(session, completedAt);
  if (!evidence || evidence.metadata.source !== REPORT_SOURCE) return "ignored";
  const recorded = await seams.record(evidence);
  if (recorded.state === "saved" && recorded.agreementPending) return "agreement_pending";
  return recorded.state === "saved" || recorded.state === "refused" || recorded.state === "missing" || recorded.state === "unavailable"
    ? recorded.state : recorded.state === "rejected" ? "ignored" : "unknown";
}
