export interface SubscriptionFact { status: string; endedAt: string | null }

export interface CustomerPayments {
  savedCard: boolean;
  subscriptions: SubscriptionFact[];
}

export interface BookingLink { email: string; ref: string }

export interface FamilyCard { customer: string | null; saved: boolean; booking?: BookingLink | null }

export interface RetentionFamily {
  cards: FamilyCard[];
  lastTestAt: string | null;
}

export interface RetentionFacts {
  lastTestAt: string | null;
  payments: CustomerPayments[] | "unknown";
}

export type RetentionDecision =
  | { action: "delete"; rule: "free_test" }
  | { action: "delete"; rule: "former_customer"; endedAt: string }
  | { action: "keep"; reason: "customer" | "former_customer" | "free_test" | "no_test" }
  | { action: "unknown" };

const UNKNOWN: RetentionDecision = { action: "unknown" };
const ENDED = "canceled";
const NEVER_STARTED = "incomplete_expired";
const LIVE = new Set(["active", "trialing", "past_due", "unpaid", "paused", "incomplete"]);

export function addUtcMonths(time: number, months: number): number {
  const d = new Date(time);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, days));
  return d.getTime();
}

const time = (iso: string | null) => (iso === null ? null : Date.parse(iso));

export function retentionDecision(facts: RetentionFacts, now: number): RetentionDecision {
  if (facts.payments === "unknown") return UNKNOWN;
  let ended: number | null = null;
  let endedAt = "";
  let customer = false, doubt = false;
  for (const payments of facts.payments) {
    const counted = payments.subscriptions.filter((s) => s.status !== NEVER_STARTED);
    for (const s of counted) {
      if (LIVE.has(s.status)) { customer = true; continue; }
      const end = time(s.endedAt);
      if (s.status !== ENDED || end === null || !Number.isFinite(end)) { doubt = true; continue; }
      if (ended === null || end > ended) { ended = end; endedAt = new Date(end).toISOString(); }
    }
    if (counted.length === 0 && payments.savedCard) customer = true;
  }
  if (customer) return { action: "keep", reason: "customer" };
  const lastTest = time(facts.lastTestAt);
  if (doubt || !Number.isFinite(now) || (lastTest !== null && !Number.isFinite(lastTest))) return UNKNOWN;
  if (ended !== null) {
    const due = addUtcMonths(ended, 6);
    return now >= due ? { action: "delete", rule: "former_customer", endedAt } : { action: "keep", reason: "former_customer" };
  }
  if (lastTest === null) return { action: "keep", reason: "no_test" };
  return now >= addUtcMonths(lastTest, 12) ? { action: "delete", rule: "free_test" } : { action: "keep", reason: "free_test" };
}
