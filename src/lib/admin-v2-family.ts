import "server-only";
import type { AdminSession } from "@/lib/admin-store";
import { isTestAccount, onV2List, setV2List, type SetV2Answer } from "@/lib/workbook-v2-family";

export interface V2FamilyState {
  listed: boolean;
  test: boolean;
  v2: boolean;
}

export async function v2FamilyState(a: AdminSession, parentId: string, test?: boolean | PromiseLike<boolean>): Promise<V2FamilyState> {
  const id = parentId.toLowerCase();
  const [listed, isTest] = await Promise.all([onV2List(a.db, id), test ?? isTestAccount(a.db, id)]);
  return { listed, test: isTest, v2: listed || isTest };
}

export async function setV2Family(a: AdminSession, parentId: string, on: boolean): Promise<SetV2Answer> {
  return setV2List(a.db, parentId, on);
}
