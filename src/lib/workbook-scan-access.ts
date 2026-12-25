import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { childPlanAccess, childrenPlanAccess, type PlanAccess } from "@/lib/plan-access";
import type { PlanKey } from "@/lib/plan-state";
import { isUuid } from "@/lib/workbook-content";

export { scanMaintenanceRelease } from "@/lib/workbook-scan-release";
import type { ScanRelease } from "@/lib/workbook-scan-release";

const planOpen = (plan: PlanAccess) => plan.open === true && (plan.reason === "open" || plan.reason === "ending_until_end");

export function scanProgressAccess(db: SupabaseClient<Database>, release: ScanRelease) {
  async function testParent(parentId: string): Promise<boolean> {
    if (!release.parents.includes(parentId.toLowerCase())) return false;
    const { data, error } = await db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle();
    if (error) throw new Error("scan_maintenance_test_gate_read");
    return data?.parent_id === parentId;
  }
  async function allowed(parentId: string, childId: string): Promise<boolean> {
    if (!isUuid(parentId) || !isUuid(childId)) return false;
    if (release.parents.includes(parentId.toLowerCase())) return testParent(parentId);
    if (release.mode !== "families") return false;
    const marker = await db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle();
    if (marker.error) throw new Error("scan_maintenance_test_gate_read");
    if (marker.data) return false;
    const plan = await childPlanAccess({ parentId, childId }, { db });
    if (plan.reason === "read_failed") throw new Error("scan_maintenance_plan_gate_read");
    return planOpen(plan);
  }
  async function allowedAmong<T extends PlanKey>(rows: readonly T[]): Promise<T[]> {
    if (!rows.length) return [];
    const listed = (row: T) => release.parents.includes(row.parentId.toLowerCase());
    const families = release.mode === "families" ? rows.filter(row => !listed(row)) : [];
    const [markers, plans] = await Promise.all([
      db.from("test_accounts").select("parent_id").in("parent_id", [...new Set(rows.map(row => row.parentId))]),
      childrenPlanAccess(families, { db }),
    ]);
    if (markers.error) throw new Error("scan_maintenance_test_gate_read");
    if (!plans) throw new Error("scan_maintenance_plan_gate_read");
    const marked = new Set(markers.data.map(row => row.parent_id));
    const open = new Set(families.filter((_, i) => planOpen(plans[i])));
    return rows.filter(row => listed(row) ? marked.has(row.parentId) : open.has(row) && !marked.has(row.parentId));
  }
  return { allowed, allowedAmong, testParent };
}
