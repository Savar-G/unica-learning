import type { PlanId, SavedPlanId } from "@/lib/site";

// Saved cards from the report (#66). Stripe is the record of a saved card; card_setups.card_saved_at is the site's copy
// of it. Once the copy is written it stays: a later confirmation never changes its plan, price or time, and a Stripe
// outage cannot hide it. Without the copy, the site asks Stripe, and a read that cannot finish is "unknown", never "no
// card": an unknown answer must not open a second payment page. The store (card_setups) and the provider (Stripe) are
// the seams: saved-card-server.ts holds Supabase and Stripe, saved-card-memory.ts holds both in memory for tests.

/** One child's row of public.card_setups. */
export interface CardRecord {
  id: string;
  plan: SavedPlanId;
  price: number;
  stripe_customer_id: string | null;
  card_saved_at: string | null;
}

/** Stripe's proof of a saved card: a finished setup Checkout Session whose SetupIntent succeeded. */
export interface CardEvidence {
  /** card_setups.id, from the session's metadata. */
  ref: string;
  customer: string;
  sessionId?: string;
  paymentMethod?: string | null;
  /** The plan and price the card was saved for, or null when the session's metadata has no plan from the site. */
  savedFor: { plan: PlanId; price: number } | null;
  /** ISO time. */
  savedAt: string;
  /** The session's metadata: the customer's plan in Stripe follows it. */
  metadata: Record<string, string>;
}

/** What the site can tell a parent: a card saved on this plan, no saved card, or that it could not tell. */
export type CardCheck = { state: "saved"; plan: SavedPlanId } | { state: "absent" } | { state: "unknown" };

/** A plan click: a saved card, an unknown answer, a write that failed, or the unsaved row with this choice on it. */
export type CardStart = CardCheck | { state: "failed" } | { state: "chosen"; row: CardRecord };

/** What Stripe says about one row. */
export type StripeAnswer = { state: "saved"; evidence: CardEvidence } | { state: "absent" } | { state: "unknown" };

/** A child's row, for the parent signed in: every read and write is filtered by both. */
export interface CardKey {
  parentId: string;
  childId: string;
}

/** A plan chosen on a report. `reportId`: the v1 report (card_setups.report_id), null for a v2 report (UNI-324). */
export interface CardChoice {
  reportId: string | null;
  plan: PlanId;
  price: number;
}

export interface CardStore {
  /** The child's row, or null when there is none. Throws when the read fails. */
  load(key: CardKey): Promise<CardRecord | null>;
  /**
   * Adds the child's row with this choice, or puts the choice on the unsaved row. A saved row stays as it is. Returns
   * the row after the write. Throws when the write fails.
   */
  choose(key: CardKey, choice: CardChoice): Promise<CardRecord>;
  /**
   * In one statement: marks the unsaved row with the evidence's ref and customer saved, at its time and on its plan
   * when it has one. Returns that row after the write and whether this call marked it, or null when no row has that
   * ref and customer. Throws when the write fails.
   */
  record(evidence: CardEvidence): Promise<CardRecordResult | null>;
}

export type CardRecordResult =
  | { row: CardRecord; recorded: boolean }
  | { state: "saved"; plan: SavedPlanId; recorded: boolean }
  | { state: "rejected"; reportId: string | null };

export interface CardProvider {
  /**
   * The first card saved for this row (its ref, on its customer), or null when a complete read finds none. Throws
   * when it cannot tell: a failed or unfinished read, or a finished setup that it cannot match to the row.
   */
  find(row: { id: string; customer: string }): Promise<CardEvidence | null>;
  /**
   * All matching completed report sessions, oldest first, so recovery can skip rejected reports. `unclear`: a finished
   * setup that does not add up, or a card Stripe is still saving, so no rejection of the others proves there is no card.
   */
  candidates?(row: { id: string; customer: string }): Promise<{ found: CardEvidence[]; unclear: boolean }>;
  /** The customer's plan in Stripe follows the card it saved, for the subscription that starts when the first workbook arrives at your home. */
  keepPlan(evidence: CardEvidence): Promise<void>;
}

export interface SavedCards {
  store: CardStore;
  provider: CardProvider;
}

/** What Stripe says about a row. Read only (the admin dashboard): nothing is written. */
export async function findSavedCard(row: { id: string; stripe_customer_id: string | null }, provider: CardProvider): Promise<StripeAnswer> {
  // A row without a customer never reached the payment page.
  if (!row.stripe_customer_id) return { state: "absent" };
  try {
    const evidence = await provider.find({ id: row.id, customer: row.stripe_customer_id });
    if (!evidence) return { state: "absent" };
    // Proof for another row or customer says nothing about this one.
    return evidence.ref === row.id && evidence.customer === row.stripe_customer_id ? { state: "saved", evidence } : { state: "unknown" };
  } catch {
    return { state: "unknown" };
  }
}

/** The report's check: the stored copy when there is one, else Stripe. A card found in Stripe is recorded. */
export async function checkCard(key: CardKey, cards: SavedCards): Promise<CardCheck> {
  let row: CardRecord | null;
  try {
    row = await cards.store.load(key);
  } catch {
    return { state: "unknown" };
  }
  if (!row) return { state: "absent" };
  if (row.card_saved_at) return { state: "saved", plan: row.plan };
  return recoverSavedCard(row, cards);
}

/**
 * Stripe confirmed a card: the thank-you page, or a check that found it. The first record wins, and only that one
 * moves the customer's plan in Stripe. A record that cannot be written or read back is unknown.
 */
export async function completeSavedCard(evidence: CardEvidence, cards: SavedCards): Promise<
  | { state: "saved"; plan: SavedPlanId; recorded: boolean }
  | { state: "rejected"; reportId: string | null }
  | { state: "unknown" }
> {
  const result = await cards.store.record(evidence).catch(() => null);
  if (result && "state" in result && result.state === "rejected") return result;
  const saved = result && ("state" in result ? result : result.row.card_saved_at
    ? { state: "saved" as const, plan: result.row.plan, recorded: result.recorded }
    : null);
  if (!saved) return { state: "unknown" };
  if (saved.recorded) await cards.provider.keepPlan(evidence).catch(() => {});
  return saved;
}

export async function recordSavedCard(evidence: CardEvidence, cards: SavedCards): Promise<CardCheck> {
  const result = await completeSavedCard(evidence, cards);
  if (result.state === "saved") return { state: "saved", plan: result.plan };
  return { state: result.state === "rejected" ? "absent" : "unknown" };
}

/** Both a report read and the sweep recover a completed session through the same write. */
export async function recoverSavedCard(row: Pick<CardRecord, "id" | "stripe_customer_id">, cards: SavedCards, readTimeoutMs?: number): Promise<CardCheck> {
  if (!row.stripe_customer_id) return { state: "absent" };
  try {
    if (!cards.provider.candidates) {
      const answer = await boundedRead(findSavedCard(row, cards.provider), readTimeoutMs);
      return answer.state === "saved" ? recordSavedCard(answer.evidence, cards) : answer;
    }
    const { found, unclear } = await boundedRead(cards.provider.candidates({ id: row.id, customer: row.stripe_customer_id }), readTimeoutMs);
    for (const evidence of found) {
      if (evidence.ref !== row.id || evidence.customer !== row.stripe_customer_id) return { state: "unknown" };
      const result = await recordSavedCard(evidence, cards);
      if (result.state !== "absent") return result;
    }
    // Every completed candidate was rejected. An unresolved session may still save a card, so do not open another Checkout.
    return { state: unclear ? "unknown" : "absent" };
  } catch {
    return { state: "unknown" };
  }
}

/** A timed-out Stripe read cannot later record a card. */
async function boundedRead<T>(work: Promise<T>, timeoutMs: number | undefined): Promise<T> {
  if (timeoutMs === undefined) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Card read timed out")), timeoutMs);
  });
  try { return await Promise.race([work, expired]); }
  finally { clearTimeout(timer); }
}

/**
 * A plan click. A saved card keeps its plan, and an unknown answer opens no payment page. Otherwise the choice goes on
 * the child's unsaved row; a confirmation that lands before that write wins over the click.
 */
export async function chooseCardPlan(key: CardKey, choice: CardChoice, cards: SavedCards): Promise<CardStart> {
  const checked = await checkCard(key, cards);
  if (checked.state !== "absent") return checked;
  let row: CardRecord;
  try {
    row = await cards.store.choose(key, choice);
  } catch {
    return { state: "failed" };
  }
  return row.card_saved_at ? { state: "saved", plan: row.plan } : { state: "chosen", row };
}
