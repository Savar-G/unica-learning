import { describe, expect, it, vi } from "vitest";
import { storeParentPhone } from "./parent-phone-server";

vi.mock("server-only", () => ({}));

/** A Supabase client double that records the update and answers with the row the update matched. */
function db(result: { data: { id: string } | null; error: unknown }) {
  const calls: unknown[][] = [];
  const chain = {
    update: (values: unknown) => { calls.push(["update", values]); return chain; },
    eq: (column: string, value: unknown) => { calls.push(["eq", column, value]); return chain; },
    is: (column: string, value: unknown) => { calls.push(["is", column, value]); return chain; },
    select: (columns: string) => { calls.push(["select", columns]); return chain; },
    maybeSingle: async () => result,
  };
  return { calls, client: { from: (table: string) => { calls.push(["from", table]); return chain; } } as never };
}

describe("storeParentPhone", () => {
  it("writes the number to the parent's own row, never to one queued for deletion", async () => {
    const { calls, client } = db({ data: { id: "p1" }, error: null });
    expect(await storeParentPhone(client, "p1", "+16045550123")).toBe(true);
    expect(calls).toEqual([
      ["from", "parents"], ["update", { phone: "+16045550123" }], ["eq", "id", "p1"], ["is", "deletion_requested_at", null], ["select", "id"],
    ]);
  });

  it("reports a failed write and a parent row that is gone", async () => {
    expect(await storeParentPhone(db({ data: null, error: { code: "unavailable" } }).client, "p1", "+16045550123")).toBe(false);
    expect(await storeParentPhone(db({ data: null, error: null }).client, "p1", "+16045550123")).toBe(false);
  });
});
