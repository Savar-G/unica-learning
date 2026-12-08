import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { onV2List, setV2List } from "@/lib/workbook-v2-family";

// The v2 workbook group on the admin pages (UNI-408): the family page's "v2 workbooks" switch and the "v2" tag on the
// family, child and workbook pages. Read and changed with the admin's own session; row-level security allows admins only.
// A family on the v2 list stays a real family everywhere else (shown, counted); a test family gets v2 without the list.

export interface V2FamilyState {
  /** On the v2 list (public.workbook_v2_families). */
  listed: boolean;
  /** Marked as a test family (public.test_accounts). */
  test: boolean;
  /** Either: the family may get v2 workbooks (public.is_v2_family). */
  v2: boolean;
}

/** One family's place in the v2 group. */
export async function v2FamilyState(a: AdminSession, parentId: string): Promise<V2FamilyState> {
  const [listed, test] = await Promise.all([
    onV2List(a.db, parentId),
    a.db.from("test_accounts").select("parent_id").eq("parent_id", parentId).maybeSingle(),
  ]);
  if (test.error) throw new Error(`[admin] test account: ${test.error.message}`);
  return { listed, test: !!test.data, v2: listed || !!test.data };
}

/** Adds a family to the v2 list or removes it. The admin-session function takes the parent lock first, as the test switch does. */
export async function setV2Family(a: AdminSession, parentId: string, on: boolean): Promise<void> {
  await setV2List(a.db, parentId, on);
}
