import type Stripe from "stripe";
import type { CardEvidence, CardUnavailable, RecordedCard } from "@/lib/saved-card";
import { checkoutEvidence } from "@/lib/saved-card-server";
import { REPORT_SOURCE } from "@/lib/stripe";

// Stripe's checkout.session.completed for a report's card (UNI-360). A parent can finish Stripe's page and close the tab
// before the thank-you page loads, so the webhook records the card through the same write as the thank-you page and the
// recovery paths (CardStore.record, record_report_card_v1): the report's offer is checked again under the same locks,
// and a refused card writes its one alert per Checkout Session and is removed from the customer. The write and the removal
// are idempotent, so the webhook, the thank-you page and the sweep can all meet the same session. A record or a removal
// that cannot finish answers "unknown", and the route then answers 500, so Stripe sends the event again.

export const CHECKOUT_COMPLETED = "checkout.session.completed";

/** The seams: Stripe's session read, and the record over the live store. */
export interface CheckoutCardSeams {
  /** The Checkout Session with its SetupIntent expanded. Throws when the read fails. */
  retrieve(id: string): Promise<Stripe.Checkout.Session>;
  /** recordConfirmedCard on the live seams (and the welcome after a saved card). */
  record(evidence: CardEvidence): Promise<RecordedCard | CardUnavailable | { state: "missing" }>;
}

/**
 * ignored: not a report's finished card setup (another Checkout, or no card saved); saved and refused: as the store
 * answered; missing: no card row has its ref (the child or family was deleted); unavailable: the family or child is being
 * deleted; unknown: the record (or a refused card's removal) did not finish.
 */
export type CheckoutOutcome = "ignored" | "saved" | "refused" | "missing" | "unavailable" | "unknown";

/** The session id of a report's setup Checkout in the event's object, or null for any other Checkout. */
export function reportSetupSession(object: unknown): string | null {
  const s = (object ?? {}) as { id?: unknown; mode?: unknown; metadata?: Record<string, unknown> | null };
  if (typeof s.id !== "string" || s.mode !== "setup") return null;
  const metadata = s.metadata ?? {};
  return metadata.source === REPORT_SOURCE && typeof metadata.ref === "string" && metadata.ref ? s.id : null;
}

/**
 * Records the card of a finished report setup Checkout. The event's own object is not trusted for the card: the session
 * is read again from Stripe with its SetupIntent, as the thank-you page reads it. `completedAt`: the event's time, when
 * the site learned of the card. A failed Stripe read throws, so the event comes back.
 */
export async function recordCheckoutCard(sessionId: string, completedAt: Date, seams: CheckoutCardSeams): Promise<CheckoutOutcome> {
  const session = await seams.retrieve(sessionId);
  const evidence = checkoutEvidence(session, completedAt);
  if (!evidence || evidence.metadata.source !== REPORT_SOURCE) return "ignored";
  const recorded = await seams.record(evidence);
  return recorded.state === "saved" || recorded.state === "refused" || recorded.state === "missing" || recorded.state === "unavailable"
    ? recorded.state : recorded.state === "rejected" ? "ignored" : "unknown";
}
