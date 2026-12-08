import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { isTestAccount, onV2List, setV2List, type SetV2Answer } from "@/lib/workbook-v2-family";

// The v2 workbook group on the admin pages (UNI-408): the family page's "v2 workbooks" switch and the "v2" tag on the
// family, child and workbook pages. Read and changed with the admin's own session; row-level security allows admins only.
// A family on the v2 list stays a real family everywhere else (shown, counted); a test family gets v2 without the list.

export interface V2FamilyState {
  /** On the v2 list (public.workbook_v2_families). */
  listed: boolean;
  /** A test family: in public.test_accounts (never an admin's team family that is not marked as a test). */
  test: boolean;
  /** Either: the family may get v2 workbooks (public.is_v2_family). */
  v2: boolean;
}

/**
 * One family's place in the v2 group. `test`: the family's public.test_accounts answer when the page already reads it
 * (the family page); without it, test_accounts is read here. Never a read that also holds the team families (UNI-408
 * review round 3). The id is lowercased first: the database answers UUIDs in lowercase.
 */
export async function v2FamilyState(a: AdminSession, parentId: string, test?: boolean | PromiseLike<boolean>): Promise<V2FamilyState> {
  const id = parentId.toLowerCase();
  const [listed, isTest] = await Promise.all([onV2List(a.db, id), test ?? isTestAccount(a.db, id)]);
  return { listed, test: isTest, v2: listed || isTest };
}

/**
 * Adds a family to the v2 list or removes it. The admin-session function takes the parent lock first, as the test switch
 * does. Turning off a family with a v2 book that is not shipped yet is refused with why.
 */
export async function setV2Family(a: AdminSession, parentId: string, on: boolean): Promise<SetV2Answer> {
  return setV2List(a.db, parentId, on);
}
