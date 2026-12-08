import { describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/lib/admin-store";
import { v2FamilyState } from "@/lib/admin-v2-family";

vi.mock("server-only", () => ({}));

// UNI-408 review round 3: the v2 tag on the child and workbook pages is the v2 list or test_accounts, never the admin
// pages' test read, which also holds the team families.
const TEST = "00000000-0000-4000-8000-000000000001";
const LISTED = "00000000-0000-4000-8000-000000000002";
const TEAM = "00000000-0000-4000-8000-000000000003";

function admin(tables: Record<string, string[]>) {
  const reads: string[] = [];
  const db = {
    from: (table: string) => {
      reads.push(table);
      let id = "";
      const query = {
        select: () => query,
        eq: (_col: string, v: string) => { id = v; return query; },
        maybeSingle: async () => ({ data: (tables[table] ?? []).includes(id) ? { parent_id: id } : null, error: null }),
      };
      return query;
    },
  };
  return { a: { db, userId: "admin", email: "admin@example.com" } as unknown as AdminSession, reads };
}

describe("v2FamilyState", () => {
  it("reads test_accounts and the v2 list when the page passes no test answer, so a team family alone is not v2", async () => {
    const tables = { test_accounts: [TEST], workbook_v2_families: [LISTED] };
    const team = admin(tables);
    expect(await v2FamilyState(team.a, TEAM)).toEqual({ listed: false, test: false, v2: false });
    expect(team.reads.sort()).toEqual(["test_accounts", "workbook_v2_families"]);
    expect(await v2FamilyState(admin(tables).a, TEST)).toEqual({ listed: false, test: true, v2: true });
    expect(await v2FamilyState(admin(tables).a, LISTED.toUpperCase())).toEqual({ listed: true, test: false, v2: true });
  });

  it("takes the family page's own test_accounts answer without reading it again", async () => {
    const page = admin({ workbook_v2_families: [] });
    expect(await v2FamilyState(page.a, TEST, Promise.resolve(true))).toEqual({ listed: false, test: true, v2: true });
    expect(page.reads).toEqual(["workbook_v2_families"]);
  });
});
