import { redirect } from "next/navigation";
import { reportPath } from "@/lib/report-view";
import { pageMetadata } from "@/lib/metadata";
import { BookingResult } from "@/components/booking-result";
import type { CardResult } from "@/lib/booking-result";
import { SupportPage } from "@/components/support-page";
import type { FamilyPlanOffer } from "@/lib/family-plan-words";
import { showFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import { recordCardSaved } from "@/lib/next-step-server";
import { checkoutEvidence } from "@/lib/saved-card-server";
import { BRAND, isPlanCurrency, type PlanCurrency } from "@/lib/site";
import { REPORT_SOURCE, stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";
import { awaitsFirstWorkbook } from "@/lib/workbook-delivery-store";

export const metadata = pageMetadata({
  path: "/thank-you",
  title: "Your next step",
  description: `What happens next after you add your card or join the waitlist with ${BRAND}.`,
  index: false,
});

export default async function ThankYou({ searchParams }: PageProps<"/thank-you">) {
  const { session_id, card: legacyCard, from } = await searchParams;
  let card: CardResult = !session_id && legacyCard === "cancelled" ? "cancelled"
    : session_id || legacyCard ? "unconfirmed" : null;
  let confirmationRef: string | null = null;
  let path: "report" | "signup" = from === REPORT_SOURCE ? "report" : "signup";
  const client = stripe();
  let currentReport: string | null = null;
  let offer: FamilyPlanOffer | null = null;
  let awaitingWorkbook = false;
  let currency: PlanCurrency | undefined;
  if (client && typeof session_id === "string" && /^cs_(test_|live_)?[A-Za-z0-9]{10,200}$/.test(session_id)) {
    try {
      const session = await client.checkout.sessions.retrieve(session_id, { expand: ["setup_intent"] });
      const evidence = checkoutEvidence(session);
      if (evidence) {
        path = evidence.metadata.source === REPORT_SOURCE ? "report" : "signup";
        const recorded = path === "report" ? await recordCardSaved(evidence) : { state: "saved" as const };
        if (recorded.state === "rejected" || (recorded.state === "refused" && recorded.removed)) currentReport = recorded.reportId ?? null;
        card = recorded.state === "saved" ? "saved"
          : recorded.state === "refused" && recorded.removed ? (recorded.savedBefore ? "not_added" : "refused")
          : recorded.state === "unavailable" ? null
          : "pending";
        if (card === "saved") confirmationRef = evidence.ref;
        const { parent_id: parent, child_id: child } = evidence.metadata;
        if (isPlanCurrency(evidence.metadata.currency)) currency = evidence.metadata.currency;
        if (card === "saved" && path === "report" && parent && child) {
          offer = await showFamilyPlanOffer(parent, child);
          const db = adminClient();
          if (db) awaitingWorkbook = await awaitsFirstWorkbook(db, parent, child).catch(() => false);
        }
      }
    } catch {
    }
  }
  if (currentReport) redirect(reportPath(currentReport));
  return <SupportPage label="Your next step" title="">
    <BookingResult card={card} confirmationRef={confirmationRef} path={path} offer={offer} currency={currency} awaitingWorkbook={awaitingWorkbook} />
  </SupportPage>;
}
