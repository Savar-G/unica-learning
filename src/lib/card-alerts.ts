// Card alerts (UNI-360, /admin/card-alerts): a card a parent added in Stripe after the report stopped offering a plan.
// The site did not record it, so no plan starts from it; a person follows up with the family. Pure: no network or clock.

export const CARD_ALERT_REASONS = ["offer_ended"] as const;

/** One row of admin_card_setup_alerts. */
export interface CardAlert {
  id: string;
  at: string;
  parentId: string;
  childId: string;
  cardId: string;
  parentName: string;
  childName: string;
  session: string;
  setupIntent: string | null;
  reason: string;
  detail: string | null;
  resolvedAt: string | null;
}

/** Why the report gave no plan when the card came back, in plain words for the team. */
const DETAIL_TEXT: Record<string, string> = {
  "no-price": "the child's region has no price yet (for example a US state)",
  "no-region": "the child has no country or province on file",
  clear: "the report shows no starting topic",
  "report-only": "the report is a check-in for a child who already has a book",
  usd: "the child's region pays in US dollars, and there is no US card page yet",
  "no-report": "the report could not be found for this child",
  "v1-no-card": "the report does not offer the card step",
};

export function alertReasonText(detail: string | null): string {
  const why = detail ? DETAIL_TEXT[detail] : undefined;
  return why ? `The report no longer offered a plan when the card came back: ${why}.` : "The report no longer offered a plan when the card came back.";
}

type Raw = {
  alert_id: string; alert_at: string; alert_parent: string; alert_child: string; alert_card: string; parent_name: string | null; child_name: string | null;
  session_id: string; setup_intent: string | null; alert_reason: string; alert_detail: string | null; alert_resolved_at: string | null;
};

export function readCardAlerts(rows: readonly Raw[]): CardAlert[] {
  return rows.map((r) => ({
    id: r.alert_id, at: r.alert_at, parentId: r.alert_parent, childId: r.alert_child, cardId: r.alert_card,
    parentName: r.parent_name?.trim() || "Family", childName: r.child_name?.trim() || "Child",
    session: r.session_id, setupIntent: r.setup_intent, reason: r.alert_reason, detail: r.alert_detail, resolvedAt: r.alert_resolved_at,
  }));
}
