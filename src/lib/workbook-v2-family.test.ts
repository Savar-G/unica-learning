import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { FAMILIES_PAGE, isTestAccount, isV2Family, onV2List, setV2List, V2_BOOKS_OUTSTANDING, v2GroupParentIds } from "@/lib/workbook-v2-family";

// UNI-408: the v2 group's calls check every answer before it is used: the generated types do not know them yet.
type Answer = { data: unknown; error: { message: string } | null; count?: number | null };
function fake(answer: Answer) {
  const calls: unknown[][] = [];
  const query = {
    select: (...a: unknown[]) => { calls.push(["select", ...a]); return query; },
    eq: (...a: unknown[]) => { calls.push(["eq", ...a]); return query; },
    gt: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: async () => answer,
    abortSignal: () => query,
    then: (resolve: (v: Answer) => unknown) => resolve(answer),
  };
  const db = {
    from: (t: string) => { calls.push(["from", t]); return query; },
    rpc: (name: string, args: unknown, o?: unknown) => { calls.push(["rpc", name, args, o]); return query; },
  } as unknown as SupabaseClient<Database>;
  return { db, calls };
}

describe("the v2 group's calls", () => {
  it("reads is_v2_family with GET and takes only a boolean", async () => {
    const yes = fake({ data: true, error: null });
    expect(await isV2Family(yes.db, "p1")).toBe(true);
    expect(yes.calls).toEqual([["rpc", "is_v2_family", { p: "p1" }, { get: true }]]);
    expect(await isV2Family(fake({ data: false, error: null }).db, "p1")).toBe(false);
    await expect(isV2Family(fake({ data: "true", error: null }).db, "p1")).rejects.toThrow("unexpected answer");
    await expect(isV2Family(fake({ data: null, error: { message: "down" } }).db, "p1")).rejects.toThrow("v2 family check: down");
  });

  it("reads the whole v2 group, test families and the v2 list, in pages past the 1,000-row cap, once each", async () => {
    const tables: Record<string, string[]> = {
      test_accounts: ["shared", ...Array.from({ length: FAMILIES_PAGE + 5 }, (_, i) => `t-${String(i).padStart(5, "0")}`)],
      workbook_v2_families: ["listed", "shared"],
    };
    const pages: string[] = [];
    const db = {
      from: (table: string) => {
        let ids = [...tables[table]].sort();
        let limit = Infinity;
        const query = {
          select: () => query,
          gt: (_col: string, v: string) => { ids = ids.filter((id) => id > v); return query; },
          order: () => query,
          limit: (n: number) => { limit = n; return query; },
          then: (resolve: (v: Answer) => unknown) => { pages.push(table); return resolve({ data: ids.slice(0, limit).map((parent_id) => ({ parent_id })), error: null }); },
        };
        return query;
      },
    } as unknown as SupabaseClient<Database>;
    const parents = await v2GroupParentIds(db);
    expect(parents).toHaveLength(FAMILIES_PAGE + 7);
    expect(new Set(parents).size).toBe(parents.length);
    expect(parents).toEqual(expect.arrayContaining(["listed", "shared", `t-${String(FAMILIES_PAGE + 4).padStart(5, "0")}`]));
    expect(pages.filter((t) => t === "test_accounts")).toHaveLength(2);
  });

  it("throws on a failed or strange page of the v2 group, never a silent cut", async () => {
    await expect(v2GroupParentIds(fake({ data: [{ parent_id: 3 }], error: null }).db)).rejects.toThrow("unexpected row");
    await expect(v2GroupParentIds(fake({ data: null, error: { message: "down" } }).db)).rejects.toThrow("v2 families read");
  });

  it("says whether one family is on the list, and sends the switch to admin_set_v2_family", async () => {
    expect(await onV2List(fake({ data: { parent_id: "p1" }, error: null }).db, "p1")).toBe(true);
    expect(await onV2List(fake({ data: null, error: null }).db, "p1")).toBe(false);
    await expect(onV2List(fake({ data: { parent_id: "p2" }, error: null }).db, "p1")).rejects.toThrow("unexpected row");
    // An id typed in capitals finds the same family (the database answers UUIDs in lowercase).
    expect(await onV2List(fake({ data: { parent_id: "aa11" }, error: null }).db, "AA11")).toBe(true);
    const set = fake({ data: null, error: null });
    expect(await setV2List(set.db, "p1", true)).toEqual({ status: "set" });
    expect(set.calls).toEqual([["rpc", "admin_set_v2_family", { p_parent: "p1", p_on: true }, undefined]]);
    await expect(setV2List(fake({ data: null, error: { message: "admin_required" } }).db, "p1", false)).rejects.toThrow("admin_required");
  });

  // UNI-408 review round 3: the v2 tag's test half is test_accounts itself, never a read that also holds team families.
  it("says whether a family is in test_accounts, reading that table only", async () => {
    const yes = fake({ data: { parent_id: "p1" }, error: null });
    expect(await isTestAccount(yes.db, "p1")).toBe(true);
    expect(yes.calls).toEqual([["from", "test_accounts"], ["select", "parent_id"], ["eq", "parent_id", "p1"]]);
    expect(await isTestAccount(fake({ data: null, error: null }).db, "p1")).toBe(false);
    await expect(isTestAccount(fake({ data: null, error: { message: "down" } }).db, "p1")).rejects.toThrow("test family read: down");
  });

  // UNI-408 review round 2: a family with a v2 book still to go out is not turned off, and the admin is told why.
  it("gives the plain reason when a family with a v2 book that is not shipped yet is turned off", async () => {
    expect(await setV2List(fake({ data: null, error: { message: "admin_v2_family_books_outstanding" } }).db, "p1", false))
      .toEqual({ status: "refused", reason: V2_BOOKS_OUTSTANDING });
    expect(V2_BOOKS_OUTSTANDING).toMatch(/not shipped yet/);
  });
});
