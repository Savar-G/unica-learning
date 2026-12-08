import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { isV2Family, listedV2Families, onV2List, setV2List } from "@/lib/workbook-v2-family";

// UNI-408: the v2 group's calls check every answer before it is used: the generated types do not know them yet.
type Answer = { data: unknown; error: { message: string } | null; count?: number | null };
function fake(answer: Answer) {
  const calls: unknown[][] = [];
  const query = {
    select: (...a: unknown[]) => { calls.push(["select", ...a]); return query; },
    eq: (...a: unknown[]) => { calls.push(["eq", ...a]); return query; },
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

  it("reads the whole v2 list or throws, never a silent cut", async () => {
    expect(await listedV2Families(fake({ data: [{ parent_id: "a" }, { parent_id: "b" }], error: null, count: 2 }).db, 200)).toEqual(["a", "b"]);
    await expect(listedV2Families(fake({ data: [{ parent_id: "a" }], error: null, count: 2 }).db, 1)).rejects.toThrow("more families");
    await expect(listedV2Families(fake({ data: [{ parent_id: 3 }], error: null, count: 1 }).db, 200)).rejects.toThrow("unexpected row");
    await expect(listedV2Families(fake({ data: null, error: { message: "down" } }).db, 200)).rejects.toThrow("v2 families read");
  });

  it("says whether one family is on the list, and sends the switch to admin_set_v2_family", async () => {
    expect(await onV2List(fake({ data: { parent_id: "p1" }, error: null }).db, "p1")).toBe(true);
    expect(await onV2List(fake({ data: null, error: null }).db, "p1")).toBe(false);
    await expect(onV2List(fake({ data: { parent_id: "p2" }, error: null }).db, "p1")).rejects.toThrow("unexpected row");
    const set = fake({ data: null, error: null });
    await setV2List(set.db, "p1", true);
    expect(set.calls).toEqual([["rpc", "admin_set_v2_family", { p_parent: "p1", p_on: true }, undefined]]);
    await expect(setV2List(fake({ data: null, error: { message: "admin_required" } }).db, "p1", false)).rejects.toThrow("admin_required");
  });
});
