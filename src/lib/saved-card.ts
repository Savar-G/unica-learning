import type { PlanId, SavedPlanId } from "@/lib/site";

// Saved cards from the report (#66). Stripe is the record of a saved card; card_setups.card_saved_at is the site's copy
// of it. Once the copy is written it stays: a later confirmation never changes its plan, price or time, and a Stripe
// outage cannot hide it. Without the copy, the site asks Stripe, and a read that cannot finish is "unknown", never "no
// card": an unknown answer must not open a second payment page. The store (card_setups) and the provider (Stripe) are
// the seams: saved-card-server.ts holds Supabase and Stripe, saved-card-memory.ts holds both in memory for tests.
//
// UNI-360: a card is recorded only while the report it came from still offers the plan. The store's record asks the
// report's purchase decision and writes under the same database locks (record_report_card_v1), so a region change in
// another tab cannot land between the check and the write. A refused card is not recorded, and the store writes one
// admin alert per Checkout Session (card_setup_alerts) for the team to follow up. Stripe attaches the card to the customer
// before that check, and a plan start charges the customer's newest card, so a refused card is then removed from the
// customer (CardProvider.release), unless a plan uses it.

export const REPORT_CHECKOUT_VERSIONS = ["v1", "v2"] as const;
export type ReportCheckoutVersion = (typeof REPORT_CHECKOUT_VERSIONS)[number];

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
  /** The plan and price the card was saved for, or null when the session's metadata has no plan from the site. */
  savedFor: { plan: PlanId; price: number } | null;
  /** ISO time. */
  savedAt: string;
  /** The session's metadata: the customer's plan in Stripe follows it. */
  metadata: Record<string, string>;
  /** The Checkout Session's id: one admin alert per session when the card is refused. */
  session: string;
  /** The session's SetupIntent id, for the team's follow-up in Stripe. */
  setupIntent: string | null;
  /** The payment method the session's SetupIntent saved: the card removed from the customer when it is refused. */
  paymentMethod: string | null;
}

/** What the site can tell a parent: a card saved on this plan, no saved card, or that it could not tell. */
export type CardCheck = { state: "saved"; plan: SavedPlanId } | { state: "absent" } | { state: "unknown" };

/** A plan click: a saved card, an unknown answer, a write that failed, or the unsaved row with this choice on it. */
export type CardStart = CardCheck | { state: "failed" } | { state: "chosen"; row: CardRecord };

/**
 * A card Stripe confirmed, as the site recorded it: a CardCheck, or `refused` when the report it was saved from no
 * longer offers the plan, so nothing was recorded (UNI-360). The team has an alert. `removed`: this session's card was
 * removed from the customer, so no plan can charge it; false when a plan uses it (the customer's default, a subscription
 * or a plan start), so it stays. `savedBefore`: the child's row was saved before by another Checkout Session's card,
 * which stays saved; only this session's card was refused.
 */
type CardRejected = { state: "rejected"; reportId: string | null };
export type RecordedCard = CardCheck | CardRejected | { state: "refused"; savedBefore: boolean; removed: boolean; reportId?: string };

/** The family or the child is being deleted: nothing was recorded, and nothing will be. */
export type CardUnavailable = { state: "unavailable" };

/**
 * What Stripe says about one row. `evidence`: the first card saved for it; `all`: every card saved for it, oldest
 * first, so a refused older session cannot hide a newer one the site can record (UNI-360).
 */
export type StripeAnswer = { state: "saved"; evidence: CardEvidence; all: CardEvidence[] } | { state: "absent" } | { state: "unknown" };

/**
 * The store's answer to one record: saved (by this call or before it), refused, or unavailable (the family or child is
 * being deleted). `savedBefore`: the row was saved by another session's card, which stays saved; this session's card is
 * refused on its own. `unverified`: a row saved before the site kept the saving session; this session is not offered
 * now, so it has an alert, but the row stays saved and nothing is removed.
 */
export type CardWrite = { state: "saved"; plan: SavedPlanId; recorded: boolean; unverified?: true }
  | { state: "refused"; alerted: boolean; savedBefore: boolean; reportId?: string } | CardUnavailable | CardRejected;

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
   * Asks the report's purchase decision for the card and, under the same database locks, marks the unsaved row with
   * the evidence's ref and customer saved (at its time, on its plan when it has one) when the report still offers the
   * plan, or writes the session's one alert when it does not. A row saved before stays saved: the session that saved it
   * answers saved again, and another session's card is checked against the report on its own (refused with its alert
   * when not offered). A session refused before stays refused. Returns null when no row has that ref and customer.
   * Throws when it cannot tell: a failed read or write, or a decision that kept changing.
   */
  record(evidence: CardEvidence): Promise<CardWrite | null>;
  /** The payment methods the site recorded for a plan on this customer (plan starts and card updates). Throws when the read fails. */
  methodsInUse(customer: string): Promise<string[]>;
}

export interface CardProvider {
  /**
   * Every card saved for this row (its ref, on its customer), oldest first; empty when a complete read finds none.
   * Throws when it cannot tell: a failed or unfinished read, or a finished setup that it cannot match to the row.
   */
  find(row: { id: string; customer: string }): Promise<CardEvidence[]>;
  candidates?(row: { id: string; customer: string }): Promise<{ found: CardEvidence[]; unclear: boolean }>;
  /** The customer's plan in Stripe follows the card it saved, for the subscription that starts when the first workbook arrives at your home. */
  keepPlan(evidence: CardEvidence): Promise<void>;
  /**
   * Removes a refused session's card from its customer, so no plan start can charge it. `kept`, and nothing changes, when
   * the card is in `inUse`, is the customer's default, or is the default of a subscription that is not canceled. A card
   * already removed answers `removed`. Throws when it cannot finish.
   */
  release(evidence: CardEvidence, inUse: readonly string[]): Promise<"removed" | "kept">;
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
    const all = await provider.find({ id: row.id, customer: row.stripe_customer_id });
    if (!all.length) return { state: "absent" };
    // Proof for another row or customer says nothing about this one.
    if (all.some((e) => e.ref !== row.id || e.customer !== row.stripe_customer_id)) return { state: "unknown" };
    const sorted = [...all].sort((a, b) => a.savedAt.localeCompare(b.savedAt));
    return { state: "saved", evidence: sorted[0], all: sorted };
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
 * moves the customer's plan in Stripe. A card the report no longer offers is refused: nothing is recorded, the
 * customer's plan in Stripe stays as it was, the card is removed from the customer, and the team has an alert. A record
 * (or a removal) that cannot finish is unknown. `unavailable`: the family or child is being deleted.
 */
export async function recordSavedCard(evidence: CardEvidence, cards: SavedCards): Promise<RecordedCard | CardUnavailable> {
  const recorded = await recordConfirmedCard(evidence, cards);
  return recorded.state === "missing" ? { state: "unknown" } : recorded;
}

/**
 * recordSavedCard, with `missing` when no card row has the evidence's ref and customer (the child or family was
 * deleted): Stripe's webhook takes such an event instead of asking Stripe to send it again for days.
 */
export async function recordConfirmedCard(evidence: CardEvidence, cards: SavedCards): Promise<RecordedCard | CardUnavailable | { state: "missing" }> {
  let result: CardWrite | null;
  try {
    result = await cards.store.record(evidence);
  } catch {
    return { state: "unknown" };
  }
  if (!result) return { state: "missing" };
  if (result.state === "unavailable" || result.state === "rejected") return result;
  if (result.state === "refused") {
    // Every path that meets the refused session removes its card the same way; a removal that cannot finish is unknown,
    // so the webhook comes back and no page says the card was removed.
    try {
      const removed = await cards.provider.release(evidence, await cards.store.methodsInUse(evidence.customer));
      return { state: "refused", savedBefore: result.savedBefore, removed: removed === "removed", ...(result.reportId ? { reportId: result.reportId } : {}) };
    } catch {
      return { state: "unknown" };
    }
  }
  if (result.unverified) console.warn("[saved-card] a card the report does not offer, on a row saved before its session was kept; the team has an alert", evidence.ref);
  // The card is saved either way; a customer that keeps an old plan is for Savar to fix by hand.
  if (result.recorded) await cards.provider.keepPlan(evidence).catch(() => {});
  return { state: "saved", plan: result.plan };
}

/**
 * Every card Stripe saved for one row, oldest first (recovery: the report's check, the plan click, the welcome sweep).
 * Each is recorded in turn until one is saved, so an older session the report no longer offers cannot strand a newer
 * one it does (UNI-360). Saved when one is; else unknown when any could not be told; else refused.
 */
export async function recordFoundCards(found: readonly CardEvidence[], cards: SavedCards): Promise<RecordedCard> {
  let unknown = false;
  let removed = true;
  let refused = false;
  for (const evidence of found) {
    const recorded = await recordSavedCard(evidence, cards);
    if (recorded.state === "saved") return recorded;
    if (recorded.state === "refused") {
      // A removed, rejected v2 session can be skipped when recovery looks for a later eligible one.
      if (recorded.removed && evidence.metadata.checkout_version === "v2") continue;
      removed &&= recorded.removed;
      refused = true;
    } else if (recorded.state !== "rejected") unknown = true;
  }
  if (unknown || !found.length) return { state: "unknown" };
  return refused ? { state: "refused", savedBefore: false, removed } : { state: "absent" };
}

/** Recover completed sessions in order. An uncertain provider read cannot open another Checkout. */
export async function recoverSavedCard(row: Pick<CardRecord, "id" | "stripe_customer_id">, cards: SavedCards, readTimeoutMs?: number): Promise<CardCheck> {
  if (!row.stripe_customer_id) return { state: "absent" };
  try {
    const answer = cards.provider.candidates
      ? await boundedRead(cards.provider.candidates({ id: row.id, customer: row.stripe_customer_id }), readTimeoutMs)
      : { found: await boundedRead(cards.provider.find({ id: row.id, customer: row.stripe_customer_id }), readTimeoutMs), unclear: false };
    if (answer.found.some((evidence) => evidence.ref !== row.id || evidence.customer !== row.stripe_customer_id)) return { state: "unknown" };
    const recorded = answer.found.length ? await recordFoundCards(answer.found, cards) : { state: "absent" as const };
    if (recorded.state === "saved") return recorded;
    return recorded.state === "absent" && !answer.unclear ? recorded : { state: "unknown" };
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
