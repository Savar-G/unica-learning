import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ParentPlan } from "@/lib/parent-plan";
import { planFromColumns, type PlanColumns, type PlanKey } from "@/lib/plan-state";
import { adminClient } from "@/lib/supabase-auth";

export type PlanAccessReason = "open" | "ending_until_end" | "no_plan" | "ended" | "payment_failed" | "paused" | "unknown" | "read_failed";
export interface PlanAccess { open: boolean; reason: PlanAccessReason }
export interface PlanAccessDeps {
  db?: SupabaseClient<Database> | null;
  now?: () => number;
}

const READ_FAILED: PlanAccess = { open: false, reason: "read_failed" };
const COLUMNS = "kind, next_charge_at, ends_at, monthly_cents, ending_free";

export function planAccessRule(plan: ParentPlan | null | undefined, now: number): PlanAccess {
  switch (plan?.kind) {
    case undefined:
    case "not_started": return { open: false, reason: "no_plan" };
    case "free_month":
    case "paying": return { open: true, reason: "open" };
    case "ending": {
      const end = plan.endsOn ? Date.parse(plan.endsOn) : Number.NaN;
      if (Number.isNaN(end)) return { open: false, reason: "unknown" };
      return now < end ? { open: true, reason: "ending_until_end" } : { open: false, reason: "ended" };
    }
    case "ended":
    case "payment_failed":
    case "paused": return { open: false, reason: plan.kind };
    default: return { open: false, reason: "unknown" };
  }
}

const clientOf = (deps: PlanAccessDeps) => (deps.db === undefined ? adminClient() : deps.db);
const ruleOfRow = (row: PlanColumns, now: number) => planAccessRule(planFromColumns(row) ?? { kind: "unknown" }, now);

export async function childPlanAccess(input: { parentId: string; childId: string }, deps: PlanAccessDeps = {}): Promise<PlanAccess> {
  return (await childPlanRead(input, deps)).access;
}

export async function childPlanRead(input: { parentId: string; childId: string }, deps: PlanAccessDeps = {}): Promise<{ access: PlanAccess; resumesOn: string | null }> {
  try {
    const db = clientOf(deps);
    if (!db) return { access: READ_FAILED, resumesOn: null };
    const { data, error } = await db.from("child_plan_states").select(COLUMNS).eq("child_id", input.childId).eq("parent_id", input.parentId).maybeSingle();
    if (error) return { access: READ_FAILED, resumesOn: null };
    if (!data) return { access: { open: false, reason: "no_plan" }, resumesOn: null };
    const plan = planFromColumns(data);
    const access = ruleOfRow(data, deps.now?.() ?? Date.now());
    return { access, resumesOn: access.reason === "paused" && plan?.kind === "paused" ? plan.resumesOn : null };
  } catch {
    return { access: READ_FAILED, resumesOn: null };
  }
}

export async function childrenPlanAccess(children: readonly PlanKey[], deps: PlanAccessDeps = {}): Promise<PlanAccess[] | null> {
  if (children.length === 0) return [];
  try {
    const db = clientOf(deps);
    if (!db) return null;
    const { data, error } = await db.from("child_plan_states").select(`child_id, parent_id, ${COLUMNS}`).in("child_id", [...new Set(children.map((c) => c.childId))]);
    if (error) return null;
    const now = deps.now?.() ?? Date.now();
    const rows = new Map(data.map((row) => [row.child_id, row]));
    return children.map(({ parentId, childId }) => {
      const row = rows.get(childId);
      return row?.parent_id === parentId ? ruleOfRow(row, now) : { open: false, reason: "no_plan" };
    });
  } catch {
    return null;
  }
}

async function familyRows(parentId: string, deps: PlanAccessDeps): Promise<{ childId: string; access: PlanAccess }[] | null> {
  try {
    const db = clientOf(deps);
    if (!db) return null;
    const { data, error } = await db.from("child_plan_states").select(`child_id, ${COLUMNS}`).eq("parent_id", parentId);
    if (error) return null;
    const now = deps.now?.() ?? Date.now();
    return data.map((row) => ({ childId: row.child_id, access: ruleOfRow(row, now) }));
  } catch {
    return null;
  }
}

export async function familyPlanAccess(input: { parentId: string }, deps: PlanAccessDeps = {}): Promise<PlanAccess> {
  const rows = await familyRows(input.parentId, deps);
  if (!rows) return READ_FAILED;
  return rows.find((r) => r.access.open)?.access ?? rows.find((r) => r.access.reason !== "no_plan")?.access ?? { open: false, reason: "no_plan" };
}

export async function familyOpenPlanChildren(input: { parentId: string }, deps: PlanAccessDeps = {}): Promise<ReadonlySet<string>> {
  return new Set((await familyRows(input.parentId, deps) ?? []).filter((r) => r.access.open).map((r) => r.childId));
}

export async function familyHasPlanHistory(input: { parentId: string }, deps: PlanAccessDeps = {}): Promise<boolean> {
  try {
    const db = clientOf(deps);
    if (!db) return false;
    const states = await db.from("child_plan_states").select("kind").eq("parent_id", input.parentId);
    if (!states.error && states.data.some((row) => row.kind !== "not_started")) return true;
    const starts = await db.from("plan_starts").select("state").eq("parent_id", input.parentId).in("state", ["open", "started", "other"]).limit(1);
    return !starts.error && starts.data.length > 0;
  } catch {
    return false;
  }
}

export interface ClosedPlan { reason: PlanAccessReason; child: string | null }

export async function familyClosedPlan(input: { parentId: string }, deps: PlanAccessDeps = {}): Promise<ClosedPlan | null> {
  const rows = await familyRows(input.parentId, deps);
  if (!rows || rows.some((r) => r.access.open)) return null;
  const stopped = rows.filter((r) => r.access.reason !== "no_plan");
  if (stopped.length === 0) return null;
  const reasons = new Set(stopped.map((r) => r.access.reason));
  const reason: PlanAccessReason = reasons.size === 1 ? stopped[0].access.reason : "unknown";
  if (stopped.length !== 1) return { reason, child: null };
  try {
    const { data } = await clientOf(deps)!.from("children").select("first_name").eq("id", stopped[0].childId).eq("parent_id", input.parentId).maybeSingle();
    return { reason, child: data?.first_name ?? null };
  } catch {
    return { reason, child: null };
  }
}
