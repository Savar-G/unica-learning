import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { testAccountIds, type AdminSession } from "@/lib/admin-store";
import { ADMIN_TESTS_COOKIE, testFamilies, testsShown, type TestFamilies } from "@/lib/admin-test-families";

export async function showTestFamilies(): Promise<boolean> {
  return testsShown((await cookies()).get(ADMIN_TESTS_COOKIE)?.value);
}

export const testIdsFor = cache((a: AdminSession) => testAccountIds(a));

export async function loadTestFamilies(a: AdminSession): Promise<TestFamilies> {
  const [show, ids] = await Promise.all([showTestFamilies(), testIdsFor(a)]);
  return testFamilies(ids, show);
}

export async function childrenOf(a: AdminSession, parentIds: readonly string[]): Promise<Set<string>> {
  if (!parentIds.length) return new Set();
  const { data, error } = await a.db.rpc("admin_children").select("id").in("parent_id", [...parentIds]);
  if (error) throw new Error(`[admin] test family children: ${error.message}`);
  return new Set((data ?? []).map((c) => c.id));
}
