import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import type { PlanReadRows } from "@/lib/card-reconcile";
import type { Database } from "@/lib/database";
import { customerPlan } from "@/lib/parent-plan-server";
import { PLAN_READ_KINDS, PLAN_START_READ_KINDS, planColumns, planFromColumns, type PlanOwner, type PlanProvider, type PlanRead, type PlanSave, type PlanStates, type PlanStateStore } from "@/lib/plan-state";
import { isPlanCurrency } from "@/lib/site";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";

const OWNER_COLUMNS = "parent_id, child_id, stripe_customer_id, card_saved_at";
const STATE_COLUMNS = "kind, next_charge_at, ends_at, monthly_cents, ending_free, event_at, event_id";
const SAVES: readonly PlanSave[] = ["stored", "older", "duplicate", "no_match"];

type OwnerRow = { parent_id: string; child_id: string; stripe_customer_id: string | null; card_saved_at: string | null };
const ownerOf = (row: OwnerRow | null): PlanOwner | null => (row?.stripe_customer_id
  ? { parentId: row.parent_id, childId: row.child_id, customer: row.stripe_customer_id, cardSaved: row.card_saved_at !== null }
  : null);

export function stripePlanProvider(client: Stripe | null): PlanProvider {
  return {
    async plan(customer) {
      if (!client) throw new Error("No Stripe key");
      return customerPlan(client, customer);
    },
  };
}

export function supabasePlanStore(db: SupabaseClient<Database>): PlanStateStore {
  return {
    async ownerOfCustomer(customer) {
      const { data, error } = await db.from("card_setups").select(OWNER_COLUMNS).eq("stripe_customer_id", customer).maybeSingle();
      if (error) throw new Error(`Card row read failed: ${error.message}`);
      return ownerOf(data);
    },
    async ownerOfChild({ parentId, childId }) {
      const { data, error } = await db.from("card_setups").select(OWNER_COLUMNS).eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
      if (error) throw new Error(`Card row read failed: ${error.message}`);
      return ownerOf(data);
    },
    async load({ parentId, childId }) {
      const { data, error } = await db.from("child_plan_states").select(STATE_COLUMNS).eq("child_id", childId).eq("parent_id", parentId).abortSignal(new AbortController().signal).maybeSingle();
      if (error) throw new Error(`Plan state read failed: ${error.message}`);
      if (!data) return null;
      const plan = planFromColumns(data);
      if (plan.kind === "unknown") throw new Error("Plan state row does not fit its kind");
      if ("monthly" in plan && plan.monthly !== null) {
        const card = await db.from("card_setups").select("currency").eq("child_id", childId).eq("parent_id", parentId).maybeSingle();
        const currency = card.data?.currency ?? "CAD";
        if (card.error || !isPlanCurrency(currency)) throw new Error("Plan currency read failed");
        if (currency !== "CAD") plan.currency = currency;
      }
      return { plan, eventAt: data.event_at, eventId: data.event_id };
    },
    async takeReadOrder() {
      const { data, error } = await db.rpc("take_plan_read_order");
      if (error) throw new Error(`Plan read order failed: ${error.message}`);
      if (!Number.isSafeInteger(data)) throw new Error("Plan read order is not a whole number");
      return data;
    },
    async save(customer, { plan, eventAt, eventId, readOrder }) {
      const columns = planColumns(plan);
      const { data, error } = await db.rpc("save_child_plan_state", {
        p_customer: customer, p_kind: columns.kind, p_next_charge_at: columns.next_charge_at, p_ends_at: columns.ends_at,
        p_monthly_cents: columns.monthly_cents, p_ending_free: columns.ending_free, p_event_at: eventAt, p_event_id: eventId, p_read_order: readOrder,
      });
      if (error) throw new Error(`Plan state write failed: ${error.message}`);
      const outcome = SAVES.find((s) => s === data);
      if (!outcome) throw new Error("Plan state write gave an answer the site does not know");
      return outcome;
    },
  };
}

export function supabasePlanReads(db: SupabaseClient<Database>): PlanReadRows {
  return {
    async duePlanReads(limit) {
      const { data, error } = await db.rpc("due_plan_reads", { p_limit: limit });
      if (error) throw new Error(`Plan re-read rows failed: ${error.message}`);
      return data.map((row): PlanRead => {
        const kind = PLAN_READ_KINDS.find((k) => k === row.kind);
        if (!kind) throw new Error("Plan re-read row unreadable");
        return { parentId: row.parent_id, childId: row.child_id, customer: row.customer, kind, eventAt: row.event_at };
      });
    },
    async notePlanReadTried(childId) {
      const { error } = await db.rpc("note_plan_read_tried", { p_child: childId });
      if (error) throw new Error(`Plan re-read note failed: ${error.message}`);
    },
    async dueStartReads(limit) {
      const { data, error } = await db.rpc("due_plan_start_reads", { p_limit: limit });
      if (error) throw new Error(`Plan start re-read rows failed: ${error.message}`);
      return data.map((row): PlanRead => {
        const kind = row.kind === null ? null : PLAN_START_READ_KINDS.find((k) => k === row.kind);
        if (kind === undefined) throw new Error("Plan start re-read row unreadable");
        return { parentId: row.parent_id, childId: row.child_id, customer: row.customer, kind, eventAt: row.event_at };
      });
    },
    async noteStartReadTried(childId) {
      const { error } = await db.rpc("note_plan_start_read_tried", { p_child: childId });
      if (error) throw new Error(`Plan start re-read note failed: ${error.message}`);
    },
  };
}

export function livePlanStates(): PlanStates | null {
  const db = adminClient();
  const client = stripe();
  if (!db || !client) return null;
  return { store: supabasePlanStore(db), provider: stripePlanProvider(client) };
}
