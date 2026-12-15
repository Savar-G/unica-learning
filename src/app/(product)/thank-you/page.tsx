import { redirect } from "next/navigation";
import { reportPath } from "@/lib/report-view";
import { pageMetadata } from "@/lib/metadata";
import { BookingResult } from "@/components/booking-result";
import type { CardResult } from "@/lib/booking-result";
import { SupportPage } from "@/components/support-page";
import { recordCardSaved } from "@/lib/next-step-server";
import { checkoutEvidence } from "@/lib/saved-card-server";
import { BRAND } from "@/lib/site";
import { REPORT_SOURCE, stripe } from "@/lib/stripe";

export const metadata = pageMetadata({
  path: "/thank-you",
  title: "Your next step",
  description: `What happens next after you add your card or join the waitlist with ${BRAND}.`,
  index: false,
});

export default async function ThankYou({ searchParams }: PageProps<"/thank-you">) {
  const { session_id, card: legacyCard, from } = await searchParams;
  // Only Stripe's own record below can confirm a card. "cancelled" (an old booking back from Stripe without a card,
  // #82) claims nothing, so the address may set it. Every other card return starts as "could not check".
  let card: CardResult = !session_id && legacyCard === "cancelled" ? "cancelled"
    : session_id || legacyCard ? "unconfirmed" : null;
  let confirmationRef: string | null = null;
  // The report's plan choice (#66) returns here with from=report; the reserve form does not.
  let path: "report" | "signup" = from === REPORT_SOURCE ? "report" : "signup";
  const client = stripe();
  let currentReport: string | null = null;
  if (client && typeof session_id === "string" && /^cs_(test_|live_)?[A-Za-z0-9]{10,200}$/.test(session_id)) {
    try {
      const session = await client.checkout.sessions.retrieve(session_id, { expand: ["setup_intent"] });
      // The parent is back from Stripe now, so now is when the site learned of the card.
      const evidence = checkoutEvidence(session, new Date());
      if (evidence) {
        // Stripe's metadata, not the address, decides the path of a confirmed card.
        path = evidence.metadata.source === REPORT_SOURCE ? "report" : "signup";
        // UNI-360: a report's card is saved only when the site recorded it. The record asks the report's purchase
        // decision again under the same locks as the write: a report that no longer offers the plan records nothing,
        // and a write that did not finish says so instead of "saved".
        // A second session's card refused on a saved row is "not_added": that card is not saved, and the first stays.
        // A refused card that stayed on the customer (a plan uses it) is "pending": the page does not say it was removed.
        // A family or child being deleted gets the generic words.
        const recorded = path === "report" ? await recordCardSaved(evidence) : { state: "saved" as const };
        if (recorded.state === "rejected" || (recorded.state === "refused" && recorded.removed)) currentReport = recorded.reportId ?? null;
        card = recorded.state === "saved" ? "saved"
          : recorded.state === "refused" && recorded.removed ? (recorded.savedBefore ? "not_added" : "refused")
          : recorded.state === "unavailable" ? null
          : "pending";
        if (card === "saved") confirmationRef = evidence.ref;
      }
    } catch {
      // A failed lookup must not claim that Stripe saved a card.
    }
  }
  if (currentReport) redirect(reportPath(currentReport));
  return <SupportPage label="Your next step" title="">
    <BookingResult card={card} confirmationRef={confirmationRef} path={path} />
  </SupportPage>;
}
