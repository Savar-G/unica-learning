import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CHILDREN } from "@/lib/account";
import { POST } from "./route";

vi.mock("server-only", () => ({}));

const creationId = "00000000-0000-4000-8000-000000000266";
type Row = { id: string; parent_id: string; first_name: string; grade: number; province: string; country: string | null; subdivision: string | null; interests?: string[] | null };
const rows = new Map<string, Row>();
let count = 0;
let parent = creationId;

vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => ({}),
  parentId: async () => parent,
  adminClient: () => ({
    rpc: async (_fn: string, args: {
      p_parent_id: string; p_child_id: string | null; p_first_name: string; p_grade: number;
      p_province: string; p_country: string | null; p_subdivision: string | null; p_interests: string[] | null; p_max_children: number;
    }) => {
      const existing = args.p_child_id ? rows.get(args.p_child_id) : undefined;
      if (existing && existing.parent_id === args.p_parent_id) {
        return { data: { status: "existing", child: existing }, error: null };
      }
      if (Math.max(count, [...rows.values()].filter((r) => r.parent_id === args.p_parent_id).length) >= args.p_max_children) {
        return { data: { status: "too_many" }, error: null };
      }
      if (args.p_child_id && rows.has(args.p_child_id)) {
        return { data: { status: "invalid" }, error: null };
      }
      const id = args.p_child_id ?? crypto.randomUUID();
      rows.set(id, {
        id,
        parent_id: args.p_parent_id,
        first_name: args.p_first_name,
        grade: args.p_grade,
        province: args.p_province,
        country: args.p_country,
        subdivision: args.p_subdivision,
        interests: args.p_interests,
      });
      return { data: { status: "created" }, error: null };
    },
  }),
}));

const add = (body: Record<string, unknown>) => POST(new Request("https://example.invalid/api/account/children", {
  method: "POST", body: JSON.stringify({ creationId, grade: 4, firstName: "Sample", ...body }),
}));
const create = (interests: string[]) => add({ province: "BC", interests });
const stored = () => [...rows.values()][0];

beforeEach(() => { rows.clear(); count = 0; parent = creationId; });

// A retry answers done with `existing`, so the form can tell the parent when it sent different fields (UNI-346).
const answer = async (res: Response) => ({ status: res.status, ...(await res.json()) });

it("keeps the first sibling and their choices on a retry, including at the family limit", async () => {
  expect(await answer(await create(["games", "fashion"]))).toEqual({ status: 200, ok: true });
  expect(await answer(await create(["games", "fashion"]))).toEqual({ status: 200, ok: true, existing: true });
  count = MAX_CHILDREN;
  expect(await answer(await create(["games", "fashion"]))).toEqual({ status: 200, ok: true, existing: true });
  expect(rows.size).toBe(1);
  expect([...rows.values()][0].interests).toEqual(["games", "fashion"]);
  // A new creation id at the family limit is a new child, and the limit refuses it.
  expect((await add({ creationId: "00000000-0000-4000-8000-000000000999", province: "BC" })).status).toBe(409);
  expect(rows.size).toBe(1);
});

// The create succeeded once its creation id is a child of this parent; a retry answers done, whatever the parent changed
// on that child since (a region, a name, interests), and changes nothing.
it.each([
  ["region", { country: "CA", subdivision: "ON", province: "ON" }],
  ["name", { first_name: "Renamed" }],
  ["interests", { interests: ["space"] }],
])("answers a retry as done after the parent changed the child's %s", async (_field, edit) => {
  const first = { province: "BC", region: { country: "CA", subdivision: "BC" }, interests: ["games"] };
  expect((await add(first)).status).toBe(200);
  Object.assign(stored(), edit);
  const before = { ...stored() };
  for (const siblings of [0, MAX_CHILDREN]) {
    count = siblings;
    expect(await answer(await add(first))).toEqual({ status: 200, ok: true, existing: true });
  }
  expect(rows.size).toBe(1);
  expect(stored()).toEqual(before);
});

// A page opened before UNI-346 sends no region and reads only `ok`: a retry with other fields than the stored child must
// not answer done, or that page closes as if the changes were saved. The same body answers done.
describe("a retry from a page opened before the region", () => {
  const first = { province: "BC", interests: ["games", "fashion"] };
  it.each([
    ["the same body", first, { status: 200, ok: true, existing: true }],
    ["the same body with its interests in another order", { province: "BC", interests: ["fashion", "games"] }, { status: 200, ok: true, existing: true }],
    ["another name", { ...first, firstName: "Renamed" }, { status: 409, ok: false, error: "already_added" }],
    ["another grade", { ...first, grade: 5 }, { status: 409, ok: false, error: "already_added" }],
    ["another province", { ...first, province: "ON" }, { status: 409, ok: false, error: "already_added" }],
    ["other interests", { ...first, interests: ["space"] }, { status: 409, ok: false, error: "already_added" }],
    ["no interests", { province: "BC" }, { status: 409, ok: false, error: "already_added" }],
  ])("answers %s", async (_name, retry, expected) => {
    expect((await add(first)).status).toBe(200);
    const before = { ...stored() };
    for (const siblings of [0, MAX_CHILDREN]) {
      count = siblings;
      expect(await answer(await add(retry))).toEqual(expected);
    }
    expect(rows.size).toBe(1);
    expect(stored()).toEqual(before);
  });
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

describe("the child's region", () => {
  it.each([
    ["a named Canadian province keeps its v1 code", { country: "CA", subdivision: "ON" }, { province: "ON", country: "CA", subdivision: "ON" }],
    ["another Canadian province is v1 other", { country: "ca", subdivision: "ns" }, { province: "other", country: "CA", subdivision: "NS" }],
    ["a US state is v1 other", { country: "US", subdivision: "CA" }, { province: "other", country: "US", subdivision: "CA" }],
  ])("stores the country and subdivision: %s", async (_name, region, saved) => {
    // The region decides the v1 province, whatever province the body sends.
    expect((await add({ province: "BC", region })).status).toBe(200);
    expect(stored()).toMatchObject(saved);
  });

  it("keeps a body with no region (a page opened before) as v1 alone, with no country", async () => {
    expect((await add({ province: "other" })).status).toBe(200);
    expect(stored()).toMatchObject({ province: "other", country: null, subdivision: null });
  });

  it("refuses a region that is not on the list before creating a child", async () => {
    for (const region of [{ country: "MX", subdivision: "JA" }, { country: "CA", subdivision: "CA" }, { country: "US" }, "CA"]) {
      expect((await add({ province: "BC", region })).status).toBe(400);
    }
    expect(rows.size).toBe(0);
  });

  it("answers a retry of the same form as done, and keeps the first send's region", async () => {
    expect((await add({ region: { country: "US", subdivision: "WA" } })).status).toBe(200);
    expect((await add({ region: { country: "US", subdivision: "WA" } })).status).toBe(200);
    expect(rows.size).toBe(1);
    expect(stored()).toMatchObject({ country: "US", subdivision: "WA", province: "other" });
  });
});
