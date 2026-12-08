import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { onV2List, setV2List, type SetV2Answer } from "@/lib/workbook-v2-family";

// The v2 workbook group on the admin pages (UNI-408): the family page's "v2 workbooks" switch and the "v2" tag on the
// family, child and workbook pages. Read and changed with the admin's own session; row-level security allows admins only.
// A family on the v2 list stays a real family everywhere else (shown, counted); a test family gets v2 without the list.

export interface V2FamilyState {
  /** On the v2 list (public.workbook_v2_families). */
  listed: boolean;
  /** A test family, as the page already knows it (the family page: public.test_accounts). */
  test: boolean;
  /** Either: the family may get v2 workbooks (public.is_v2_family). */
  v2: boolean;
}

/**
 * One family's place in the v2 group. `test` is the test-family answer the page already reads (or is reading), so only
 * the v2 list is read here. The id is lowercased first: the database answers UUIDs in lowercase.
 */
export async function v2FamilyState(a: AdminSession, parentId: string, test: boolean | PromiseLike<boolean>): Promise<V2FamilyState> {
  const [listed, isTest] = await Promise.all([onV2List(a.db, parentId.toLowerCase()), test]);
  return { listed, test: isTest, v2: listed || isTest };
}

/**
 * Adds a family to the v2 list or removes it. The admin-session function takes the parent lock first, as the test switch
 * does. Turning off a family with a v2 book that is not shipped yet is refused with why.
 */
export async function setV2Family(a: AdminSession, parentId: string, on: boolean): Promise<SetV2Answer> {
  return setV2List(a.db, parentId, on);
}
