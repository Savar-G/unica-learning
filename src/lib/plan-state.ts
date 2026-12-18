import type { KnownPlan, ParentPlan } from "@/lib/parent-plan";

export const PLAN_EVENT_TYPES = [
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "customer.subscription.paused", "customer.subscription.resumed", "invoice.paid", "invoice.payment_failed",
] as const;
export type PlanEventType = (typeof PLAN_EVENT_TYPES)[number];

export interface PlanEvent {
  id: string;
  type: PlanEventType;
  created: number;
  customer: string | null;
}

export interface PlanKey {
  parentId: string;
  childId: string;
}

export interface PlanOwner extends PlanKey {
  customer: string;
  cardSaved: boolean;
}

export interface StoredPlanState {
  plan: KnownPlan;
  eventAt: string | null;
  eventId: string | null;
}

export interface PlanWrite extends StoredPlanState {
  readOrder: number;
}

export type PlanSave = "stored" | "older" | "duplicate" | "no_match";

export interface PlanStateStore {
  ownerOfCustomer(customer: string): Promise<PlanOwner | null>;
  ownerOfChild(key: PlanKey): Promise<PlanOwner | null>;
  load(key: PlanKey): Promise<StoredPlanState | null>;
  takeReadOrder(): Promise<number>;
  save(customer: string, write: PlanWrite): Promise<PlanSave>;
}

export interface PlanProvider {
  plan(customer: string): Promise<KnownPlan>;
}

export interface PlanStates {
  store: PlanStateStore;
  provider: PlanProvider;
}

export async function applyPlanEvent(event: PlanEvent, { store, provider }: PlanStates): Promise<PlanSave> {
  if (!event.customer) return "no_match";
  const owner = await store.ownerOfCustomer(event.customer);
  if (!owner) return "no_match";
  const eventAt = new Date(event.created * 1000).toISOString();
  const stored = await store.load(owner);
  if (stored?.eventId === event.id) return "duplicate";
  if (stored?.eventAt && Date.parse(stored.eventAt) > Date.parse(eventAt)) return "older";
  const readOrder = await store.takeReadOrder();
  const plan = await provider.plan(event.customer);
  return store.save(event.customer, { plan, eventAt, eventId: event.id, readOrder });
}

export function applyPlanStart(start: { customer: string; cardSetup: string; generation: number; startedAt: number }, states: PlanStates): Promise<PlanSave> {
  return applyPlanEvent({
    id: `plan-start:${start.cardSetup}:${start.generation}`, type: "customer.subscription.created",
    created: Math.floor(start.startedAt / 1000), customer: start.customer,
  }, states);
}

export const PLAN_READ_KINDS = ["free_month", "paying", "ending", "payment_failed", "paused"] as const;

export const PLAN_START_READ_KINDS = ["not_started", "ended"] as const;

export interface PlanRead extends PlanKey {
  customer: string;
  kind: (typeof PLAN_READ_KINDS)[number] | (typeof PLAN_START_READ_KINDS)[number] | null;
  eventAt: string | null;
}

export function planReadMayStore(rowKind: PlanRead["kind"], plan: KnownPlan): boolean {
  if (rowKind === null) return true;
  if (rowKind === "not_started" || rowKind === "ended") return plan.kind !== "not_started";
  if (rowKind !== "payment_failed" && rowKind !== "paused") return true;
  switch (plan.kind) {
    case "paying":
    case "payment_failed":
    case "paused":
    case "ended": return true;
    case "ending": return !plan.free;
    case "free_month":
    case "not_started": return false;
  }
}

const NO_EVENT_AT = new Date(0).toISOString();

export async function rereadPlan(row: PlanRead, { store, provider }: PlanStates): Promise<{ save: PlanSave | "unclear"; plan: KnownPlan }> {
  const readOrder = await store.takeReadOrder();
  const plan = await provider.plan(row.customer);
  if (!planReadMayStore(row.kind, plan)) return { save: "unclear", plan };
  return { save: await store.save(row.customer, { plan, eventAt: row.eventAt ?? NO_EVENT_AT, eventId: `plan-read:${readOrder}`, readOrder }), plan };
}

export async function readChildPlan(key: PlanKey, store: PlanStateStore): Promise<ParentPlan> {
  try {
    return (await store.load(key))?.plan ?? { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}

export async function fillChildPlan(key: PlanKey, { store, provider }: PlanStates): Promise<ParentPlan> {
  try {
    const stored = await store.load(key);
    if (stored) return stored.plan;
    const owner = await store.ownerOfChild(key);
    if (!owner?.cardSaved) return { kind: "unknown" };
    const readOrder = await store.takeReadOrder();
    const plan = await provider.plan(owner.customer);
    await store.save(owner.customer, { plan, eventAt: null, eventId: null, readOrder });
    return (await store.load(key))?.plan ?? { kind: "unknown" };
  } catch (e) {
    console.error("[plan-state] fill failed", e instanceof Error ? e.message : "failed");
    return { kind: "unknown" };
  }
}

export interface PlanColumns {
  kind: KnownPlan["kind"];
  next_charge_at: string | null;
  ends_at: string | null;
  monthly_cents: number | null;
  ending_free: boolean;
}

const cents = (monthly: number | null) => (monthly === null ? null : Math.round(monthly * 100));

export function planColumns(plan: KnownPlan): PlanColumns {
  const columns: PlanColumns = { kind: plan.kind, next_charge_at: null, ends_at: null, monthly_cents: null, ending_free: false };
  switch (plan.kind) {
    case "free_month": return { ...columns, next_charge_at: plan.firstCharge, monthly_cents: cents(plan.monthly) };
    case "paused": return { ...columns, next_charge_at: plan.resumesOn, monthly_cents: cents(plan.monthly) };
    case "paying": return { ...columns, next_charge_at: plan.nextCharge, monthly_cents: cents(plan.monthly) };
    case "ending": return { ...columns, ends_at: plan.endsOn, ending_free: plan.free };
    case "ended": return { ...columns, ends_at: plan.endedOn ?? null };
    case "not_started":
    case "payment_failed": return columns;
  }
}

export function planFromColumns(row: PlanColumns): ParentPlan {
  const monthly = row.monthly_cents === null ? null : row.monthly_cents / 100;
  switch (row.kind) {
    case "not_started":
    case "payment_failed": return { kind: row.kind };
    case "free_month": return row.next_charge_at ? { kind: "free_month", firstCharge: row.next_charge_at, monthly } : { kind: "unknown" };
    case "paused": return { kind: "paused", resumesOn: row.next_charge_at, monthly };
    case "paying": return { kind: "paying", nextCharge: row.next_charge_at, monthly };
    case "ending": return { kind: "ending", endsOn: row.ends_at, free: row.ending_free };
    case "ended": return row.ends_at ? { kind: "ended", endedOn: row.ends_at } : { kind: "ended" };
  }
}
