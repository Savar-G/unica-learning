import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanAccess as sharedChildPlanAccess } from "@/lib/plan-access";
import { markedFamily } from "@/lib/scan-pages-access";
import type { ScanAccessReads } from "@/lib/scan-pages-access";
import { isUuid } from "@/lib/workbook-content";

export type Env = Readonly<Record<string, string | undefined>>;

export function markingMode(env: Env) {
  const value = env.SCAN_MARKING_ENABLED;
  return value === "test-only" || value === "families" ? value : "off" as const;
}

export type ChildPlanReason = "open" | "ending_until_end" | "no_plan" | "ended" | "payment_failed" | "paused" | "unknown" | "read_failed";
export type ChildPlanAccessDeps = { db?: SupabaseClient<Database> | null; now?: () => number };
export type ChildPlanAccess = (input: { parentId: string; childId: string }, deps?: ChildPlanAccessDeps) => Promise<{ open: boolean; reason: ChildPlanReason }>;
const PLAN_REASONS: readonly ChildPlanReason[] = ["open", "ending_until_end", "no_plan", "ended", "payment_failed", "paused", "unknown", "read_failed"];

export const childPlanAccess: ChildPlanAccess = sharedChildPlanAccess;

export type MarkingScope = Readonly<{ child: string }> | Readonly<{ photo: string }>;
export type MarkingAccessReason = "off" | "test_family" | "not_test_family" | "child_unknown" | ChildPlanReason;
export type MarkingDecision = Readonly<{ open: boolean; reason: MarkingAccessReason }>;

function testParentList(env: Env): Set<string> | null | false {
  const configured = env.SCAN_MARKING_TEST_PARENT_IDS;
  if (configured === undefined) return null;
  if (!configured.length || configured.length > 3699) return false;
  const ids = configured.split(",");
  if (ids.length > 100 || ids.some(id => id.length !== 36 || !isUuid(id))) return false;
  const unique = new Set(ids.map(id => id.toLowerCase()));
  return unique.size === ids.length ? unique : false;
}

async function scopedChild(db: SupabaseClient<Database>, parent: string, scope: MarkingScope | undefined): Promise<string | null> {
  if (!scope) return null;
  try {
    if ("child" in scope) {
      if (!isUuid(scope.child)) return null;
      const row = await db.from("children").select("id").eq("id", scope.child).eq("parent_id", parent).maybeSingle();
      return !row.error && row.data?.id === scope.child ? scope.child : null;
    }
    if (!isUuid(scope.photo)) return null;
    const row = await db.from("scan_photos").select("child_id").eq("id", scope.photo).eq("parent_id", parent).maybeSingle();
    return !row.error && row.data && isUuid(row.data.child_id) ? row.data.child_id : null;
  } catch { return null; }
}

async function planDecision(db: SupabaseClient<Database>, plan: ChildPlanAccess, parentId: string, childId: string): Promise<MarkingDecision> {
  let answer: unknown;
  try { answer = await plan({ parentId, childId }, { db }); } catch { return { open: false, reason: "read_failed" }; }
  const a = answer && typeof answer === "object" ? answer as { open?: unknown; reason?: unknown } : null;
  const reason = a && PLAN_REASONS.includes(a.reason as ChildPlanReason) ? a.reason as ChildPlanReason : "unknown";
  return { open: a?.open === true && (reason === "open" || reason === "ending_until_end"), reason };
}

async function admission(db: SupabaseClient<Database>, parent: string, families: boolean, list: Set<string> | null,
  scope: MarkingScope | undefined, plan: ChildPlanAccess, reads?: ScanAccessReads): Promise<MarkingDecision> {
  if ((list === null || list.has(parent.toLowerCase())) && await (reads ? reads.marked(parent, db) : markedFamily(parent, db))) return { open: true, reason: "test_family" };
  if (!families) return { open: false, reason: "not_test_family" };
  const child = await scopedChild(db, parent, scope);
  if (!child) return { open: false, reason: "child_unknown" };
  return planDecision(db, reads && plan === childPlanAccess ? reads.childPlan.bind(reads) as ChildPlanAccess : plan, parent, child);
}

export async function markingDecision(db: SupabaseClient<Database>, parent: string, env: Env = process.env,
  scope?: MarkingScope, plan: ChildPlanAccess = childPlanAccess, reads?: ScanAccessReads): Promise<MarkingDecision> {
  const mode = markingMode(env);
  if (mode === "off") return { open: false, reason: "off" };
  const list = testParentList(env);
  if (list === false) return { open: false, reason: "off" };
  return admission(db, parent, mode === "families", list, scope, plan, reads);
}

export async function markingAccess(db: SupabaseClient<Database>, parent: string, env: Env = process.env,
  scope?: MarkingScope, plan: ChildPlanAccess = childPlanAccess, reads?: ScanAccessReads) {
  return (await markingDecision(db, parent, env, scope, plan, reads)).open;
}

export async function scanChecksDecision(db: SupabaseClient<Database>, parent: string, env: Env = process.env,
  scope?: MarkingScope, plan: ChildPlanAccess = childPlanAccess, reads?: ScanAccessReads): Promise<MarkingDecision> {
  const families = markingMode(env) === "families";
  if (families && testParentList(env) === false) return { open: false, reason: "off" };
  return admission(db, parent, families, null, scope, plan, reads);
}

export async function scanChecksAccess(db: SupabaseClient<Database>, parent: string, env: Env = process.env,
  scope?: MarkingScope, plan: ChildPlanAccess = childPlanAccess, reads?: ScanAccessReads) {
  return (await scanChecksDecision(db, parent, env, scope, plan, reads)).open;
}
