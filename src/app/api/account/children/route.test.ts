import { beforeEach, expect, it, vi } from "vitest";
import { MAX_CHILDREN } from "@/lib/account";
import { POST } from "./route";

vi.mock("server-only", () => ({}));

const creationId = "00000000-0000-4000-8000-000000000266";
const rows = new Map<string, { id: string; parent_id: string; interests?: string[] }>();
let count = 0;
let parent = creationId;

vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => ({}),
  parentId: async () => parent,
  adminClient: () => ({
    from: () => ({
      select: (_columns: string, options?: { head: boolean }) => ({
        eq: (_field: string, parent: string) => options?.head ? Promise.resolve({ count }) : ({
          eq: (_key: string, id: string) => ({
            maybeSingle: async () => ({ data: rows.get(id)?.parent_id === parent ? rows.get(id) : null }),
          }),
        }),
      }),
      insert: async (row: { id: string; parent_id: string; interests?: string[] }) => {
        if (rows.has(row.id)) return { error: { code: "23505" } };
        rows.set(row.id, row);
        return { error: null };
      },
    }),
  }),
}));

const create = (interests: string[]) => POST(new Request("https://example.invalid/api/account/children", {
  method: "POST", body: JSON.stringify({ creationId, grade: 4, province: "BC", firstName: "Sample", interests }),
}));

beforeEach(() => { rows.clear(); count = 0; parent = creationId; });

it("keeps the first sibling and their choices on a retry, including at the family limit", async () => {
  expect((await create(["games", "fashion"])).status).toBe(200);
  expect((await create(["dance"])).status).toBe(409);
  expect((await create(["fashion", "games"])).status).toBe(200);
  count = MAX_CHILDREN;
  expect((await create([])).status).toBe(409);
  expect((await create(["games", "fashion"])).status).toBe(200);
  expect(rows.size).toBe(1);
  expect([...rows.values()][0].interests).toEqual(["games", "fashion"]);
});

it("rejects four choices before creating a child", async () => {
  expect((await create(["games", "fashion", "animals", "space"])).status).toBe(400);
  expect(rows.size).toBe(0);
});

it("scopes a creation key to the signed-in parent", async () => {
  expect((await create([])).status).toBe(200);
  parent = "00000000-0000-4000-8000-000000000267";
  expect((await create([])).status).toBe(200);
  expect(rows.size).toBe(2);
});
