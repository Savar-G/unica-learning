import { CardWriteRefused, settleNewestCard, writeWindow, type CardRows, type CardStripe } from "@/lib/card-reconcile";
import type { ParentPlan } from "@/lib/parent-plan";
import { fillChildPlan, type PlanStates } from "@/lib/plan-state";
import type { PlanCurrency } from "@/lib/site";

export interface BillingChild {
  childId: string;
  firstName: string;
  cardId: string | null;
  customer: string | null;
  cardSaved: boolean;
}

export interface BillingCard {
  cardId: string;
  childId: string;
  currency: PlanCurrency;
  customer: string | null;
  cardSaved: boolean;
}

export interface BillingStore extends CardRows {
  pendingControl?(parentId: string, cardId: string): Promise<"pause" | "restart" | "cancel" | null>;
  adjustedPlan?(parentId: string, cardId: string, plan: ParentPlan): Promise<ParentPlan>;
  family(parentId: string): Promise<BillingChild[]>;
  card(parentId: string, cardId: string): Promise<BillingCard | null>;
}

export interface ProviderInvoice {
  id: string;
  customer: string | null;
  status: string | null;
  created: number;
  paidAt: number | null;
  amountPaid: number;
  amountDue: number;
  total: number;
  currency: string;
  receiptUrl: string | null;
}

export interface CardUpdateRequest {
  ref: string;
  currency: PlanCurrency;
  customer: string;
  parentId: string;
  childId: string;
  returnUrl: string;
  cancelUrl: string;
}

export interface CardUpdateSession {
  id: string;
  ref: string;
  customer: string;
  created: number;
  issuedAt?: string;
  paymentMethod: string | null;
}

export interface BillingProvider extends CardStripe {
  invoices(customer: string): Promise<ProviderInvoice[]>;
  createCardUpdate(request: CardUpdateRequest): Promise<string | null>;
  readCardUpdate(id: string): Promise<CardUpdateSession | null>;
}

export interface CardUpdates {
  store: BillingStore;
  provider: BillingProvider;
}

export interface FamilyBillingSeams extends CardUpdates {
  plans: PlanStates;
}

export type InvoiceStatus = "paid" | "no_charge" | "due" | "not_paid" | "cancelled";

export interface FamilyInvoice {
  id: string;
  childId: string;
  childName: string;
  at: string;
  cents: number;
  currency: string;
  status: InvoiceStatus;
  receiptUrl: string | null;
}

export type InvoiceList = { state: "loaded"; invoices: FamilyInvoice[] } | { state: "unavailable" };

export interface ChildBilling {
  childId: string;
  firstName: string;
  cardId: string | null;
  plan: ParentPlan | null;
  pending?: "pause" | "restart" | "cancel";
}

export type FamilyBilling = { state: "loaded"; plans: ChildBilling[]; invoices: InvoiceList } | { state: "unavailable" };

export const canUpdateCard = (plan: ParentPlan) => plan.kind === "not_started" || plan.kind === "free_month" || plan.kind === "paying" || plan.kind === "payment_failed" || plan.kind === "paused" || plan.kind === "ended";

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

function invoiceFacts({ status, amountPaid, amountDue, total }: ProviderInvoice): { status: InvoiceStatus; cents: number } | null {
  switch (status) {
    case "paid": return { status: amountPaid === 0 ? "no_charge" : "paid", cents: amountPaid };
    case "open": return { status: "due", cents: amountDue };
    case "uncollectible": return { status: "not_paid", cents: amountDue };
    case "void": return { status: "cancelled", cents: total };
    default: return null;
  }
}

async function familyInvoices(children: readonly BillingChild[], provider: BillingProvider): Promise<InvoiceList> {
  const owners = new Map(children.flatMap((c) => (c.customer ? [[c.customer, c] as const] : [])));
  try {
    const lists = await Promise.all([...owners].map(async ([customer, child]) => (await provider.invoices(customer)).flatMap((invoice): FamilyInvoice[] => {
      if (invoice.customer !== customer) throw new Error("An invoice names another customer");
      const facts = invoiceFacts(invoice);
      return facts ? [{ id: invoice.id, childId: child.childId, childName: child.firstName, at: iso(invoice.paidAt ?? invoice.created), currency: invoice.currency, receiptUrl: invoice.receiptUrl, ...facts }] : [];
    })));
    return { state: "loaded", invoices: lists.flat().sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)) };
  } catch (e) {
    console.error("[billing] invoice read failed", e instanceof Error ? e.message : "failed");
    return { state: "unavailable" };
  }
}

export async function loadFamilyBilling(parentId: string, { store, provider, plans }: FamilyBillingSeams): Promise<FamilyBilling> {
  let children: BillingChild[];
  try {
    children = await store.family(parentId);
  } catch (e) {
    console.error("[billing] family read failed", e instanceof Error ? e.message : "failed");
    return { state: "unavailable" };
  }
  const [rows, invoices] = await Promise.all([
    Promise.all(children.map(async ({ childId, firstName, cardId, cardSaved }): Promise<ChildBilling> => {
      if (!cardSaved || !cardId) return { childId, firstName, cardId: null, plan: null };
      let plan = await fillChildPlan({ parentId, childId }, plans);
      if (store.adjustedPlan) {
        try { plan = await store.adjustedPlan(parentId, cardId, plan); }
        catch { plan = { kind: "unknown" }; }
      }
      const pending = store.pendingControl ? await store.pendingControl(parentId, cardId).catch(() => null) : null;
      return { childId, firstName, cardId, plan, ...(pending ? { pending } : {}) };
    })),
    familyInvoices(children, provider),
  ]);
  return { state: "loaded", plans: rows, invoices };
}

export type CardUpdateStart = { ok: true; url: string } | { ok: false; error: "not_found" | "failed" };

export async function startCardUpdate(parentId: string, cardId: string, urls: { returnUrl: string; cancelUrl: string }, { store, provider }: CardUpdates): Promise<CardUpdateStart> {
  try {
    const card = await store.card(parentId, cardId);
    if (!card?.customer || !card.cardSaved) return { ok: false, error: "not_found" };
    const url = await provider.createCardUpdate({ ref: card.cardId, currency: card.currency, customer: card.customer, parentId, childId: card.childId, ...urls });
    return url ? { ok: true, url } : { ok: false, error: "failed" };
  } catch (e) {
    console.error("[billing] card update start failed", e instanceof Error ? e.message : "failed");
    return { ok: false, error: "failed" };
  }
}

export class CardUpdateDeferred extends Error {}

export type CardUpdateFinish = "updated" | "stale" | "unconfirmed" | "incomplete" | "not_found" | "failed";

export async function finishCardUpdate(parentId: string, sessionId: string, { store, provider }: CardUpdates): Promise<CardUpdateFinish> {
  let cardId: string;
  let customer: string;
  let first: { session: string | null; paymentMethod: string | null };
  const canWrite = writeWindow();
  try {
    const session = await provider.readCardUpdate(sessionId);
    if (!session) return "not_found";
    const card = await store.card(parentId, session.ref);
    if (!card?.customer || card.customer !== session.customer) return "not_found";
    if (!session.paymentMethod) return "incomplete";
    const recorded = await store.recordCard(card.cardId, { parentId, session: session.id, created: session.created, ...(session.issuedAt && { issuedAt: session.issuedAt }), paymentMethod: session.paymentMethod });
    if (recorded.state === "no_match") return "not_found";
    if (!recorded.needsRepair) return "stale";
    cardId = card.cardId;
    customer = card.customer;
    first = recorded;
  } catch (e) {
    if (e instanceof CardUpdateDeferred) return "unconfirmed";
    console.error("[billing] card update finish failed", e instanceof Error ? e.message : "failed");
    return "failed";
  }
  try {
    const done = await settleNewestCard(cardId, customer, first, { rows: store, stripe: provider, canWrite });
    if (done.failure) return done.failure instanceof CardWriteRefused ? "failed" : "unconfirmed";
    return done.session === sessionId ? "updated" : "stale";
  } catch (e) {
    console.error("[billing] card update not confirmed", e instanceof Error ? e.message : "failed");
    return "unconfirmed";
  }
}
