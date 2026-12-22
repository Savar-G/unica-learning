import type { PlanId, SavedPlanId } from "@/lib/site";

export const REPORT_CHECKOUT_VERSIONS = ["v1", "v2"] as const;
export type ReportCheckoutVersion = (typeof REPORT_CHECKOUT_VERSIONS)[number];

export interface CardRecord {
  id: string;
  plan: SavedPlanId;
  price: number;
  stripe_customer_id: string | null;
  card_saved_at: string | null;
}

export interface CardEvidence {
  ref: string;
  customer: string;
  savedFor: { plan: PlanId; price: number } | null;
  savedAt: string;
  openedAt?: string;
  metadata: Record<string, string>;
  session: string;
  setupIntent: string | null;
  paymentMethod: string | null;
}

export type CardCheck = { state: "saved"; plan: SavedPlanId; agreementPending?: true } | { state: "absent" } | { state: "unknown" };

export type CardStart = CardCheck | { state: "failed" } | { state: "chosen"; row: CardRecord };

type CardRejected = { state: "rejected"; reportId: string | null };
export type RecordedCard = CardCheck | CardRejected | { state: "refused"; savedBefore: boolean; removed: boolean; reportId?: string };

export type CardUnavailable = { state: "unavailable" };

export type StripeAnswer = { state: "saved"; evidence: CardEvidence; all: CardEvidence[] } | { state: "absent" } | { state: "unknown" };

export type CardWrite = { state: "saved"; plan: SavedPlanId; recorded: boolean; unverified?: true }
  | { state: "refused"; alerted: boolean; savedBefore: boolean; reportId?: string } | CardUnavailable | CardRejected;

export interface CardKey {
  parentId: string;
  childId: string;
}

export interface CardChoice {
  reportId: string | null;
  plan: PlanId;
  price: number;
}

export interface CardStore {
  load(key: CardKey): Promise<CardRecord | null>;
  choose(key: CardKey, choice: CardChoice): Promise<CardRecord>;
  record(evidence: CardEvidence): Promise<CardWrite | null>;
  methodsInUse(customer: string): Promise<string[]>;
}

export interface CardProvider {
  find(row: { id: string; customer: string }): Promise<CardEvidence[]>;
  candidates?(row: { id: string; customer: string }): Promise<{ found: CardEvidence[]; unclear: boolean }>;
  keepPlan(evidence: CardEvidence): Promise<void>;
  release(evidence: CardEvidence, inUse: readonly string[]): Promise<"removed" | "kept">;
}

export interface SavedCards {
  store: CardStore;
  provider: CardProvider;
  agree?(evidence: CardEvidence): Promise<"done" | "pending">;
}

export async function findSavedCard(row: { id: string; stripe_customer_id: string | null }, provider: CardProvider): Promise<StripeAnswer> {
  if (!row.stripe_customer_id) return { state: "absent" };
  try {
    const all = await provider.find({ id: row.id, customer: row.stripe_customer_id });
    if (!all.length) return { state: "absent" };
    if (all.some((e) => e.ref !== row.id || e.customer !== row.stripe_customer_id)) return { state: "unknown" };
    const sorted = [...all].sort((a, b) => a.savedAt.localeCompare(b.savedAt));
    return { state: "saved", evidence: sorted[0], all: sorted };
  } catch {
    return { state: "unknown" };
  }
}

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

export async function recordSavedCard(evidence: CardEvidence, cards: SavedCards): Promise<RecordedCard | CardUnavailable> {
  const recorded = await recordConfirmedCard(evidence, cards);
  return recorded.state === "missing" ? { state: "unknown" } : recorded;
}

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
    try {
      const removed = await cards.provider.release(evidence, await cards.store.methodsInUse(evidence.customer));
      return { state: "refused", savedBefore: result.savedBefore, removed: removed === "removed", ...(result.reportId ? { reportId: result.reportId } : {}) };
    } catch {
      return { state: "unknown" };
    }
  }
  if (result.unverified) console.warn("[saved-card] a card the report does not offer, on a row saved before its session was kept; the team has an alert", evidence.ref);
  if (result.recorded) await cards.provider.keepPlan(evidence).catch(() => {});
  const agreement = await cards.agree?.(evidence);
  return { state: "saved", plan: result.plan, ...(agreement === "pending" && { agreementPending: true as const }) };
}

export async function recordFoundCards(found: readonly CardEvidence[], cards: SavedCards): Promise<RecordedCard> {
  let unknown = false;
  let removed = true;
  let refused = false;
  for (const evidence of found) {
    const recorded = await recordSavedCard(evidence, cards);
    if (recorded.state === "saved") return recorded;
    if (recorded.state === "refused") {
      if (recorded.removed && evidence.metadata.checkout_version === "v2") continue;
      removed &&= recorded.removed;
      refused = true;
    } else if (recorded.state !== "rejected") unknown = true;
  }
  if (unknown || !found.length) return { state: "unknown" };
  return refused ? { state: "refused", savedBefore: false, removed } : { state: "absent" };
}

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

async function boundedRead<T>(work: Promise<T>, timeoutMs: number | undefined): Promise<T> {
  if (timeoutMs === undefined) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Card read timed out")), timeoutMs);
  });
  try { return await Promise.race([work, expired]); }
  finally { clearTimeout(timer); }
}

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
