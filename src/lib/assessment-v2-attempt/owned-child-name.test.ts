// UNI-411: the resume page's saved-child name for a signed-in parent's own attempt, read only through that parent.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-admin", () => ({ adminClient: () => null }));

const { ownedAttemptChildName } = await import("./server");

const PARENT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ATTEMPT = "33333333-3333-4333-8333-333333333333";
const CHILD = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** A PostgREST stand-in for select().eq()...maybeSingle(), with an optional failure per table. */
function fakeDb(tables: Tables, failing: string | null = null) {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return query;
        },
        async maybeSingle() {
          if (table === failing) return { data: null, error: { message: "down" } };
          const row = (tables[table] ?? []).find((r) => filters.every(([column, value]) => r[column] === value));
          return { data: row ?? null, error: null };
        },
      };
      return query;
    },
  } as unknown as Parameters<typeof ownedAttemptChildName>[2];
}

const tables: Tables = {
  assessment_v2_attempts: [{ id: ATTEMPT, parent_id: PARENT, child_id: CHILD }],
  children: [{ id: CHILD, parent_id: PARENT, first_name: " Alex " }],
};

describe("ownedAttemptChildName (UNI-411)", () => {
  it("gives the saved child's trimmed first name on the parent's own attempt", async () => {
    expect(await ownedAttemptChildName(PARENT, ATTEMPT, fakeDb(tables))).toBe("Alex");
  });

  it("gives nothing for another parent's attempt, a failed read or no secret key", async () => {
    expect(await ownedAttemptChildName(OTHER, ATTEMPT, fakeDb(tables))).toBeNull();
    expect(await ownedAttemptChildName(PARENT, ATTEMPT, fakeDb(tables, "assessment_v2_attempts"))).toBeNull();
    expect(await ownedAttemptChildName(PARENT, ATTEMPT, fakeDb(tables, "children"))).toBeNull();
    expect(await ownedAttemptChildName(PARENT, ATTEMPT, null)).toBeNull();
  });

  it("gives nothing for an unclaimed attempt or a blank saved name", async () => {
    const unclaimed = { ...tables, assessment_v2_attempts: [{ id: ATTEMPT, parent_id: PARENT, child_id: null }] };
    expect(await ownedAttemptChildName(PARENT, ATTEMPT, fakeDb(unclaimed))).toBeNull();
    const blank = { ...tables, children: [{ id: CHILD, parent_id: PARENT, first_name: "  " }] };
    expect(await ownedAttemptChildName(PARENT, ATTEMPT, fakeDb(blank))).toBeNull();
  });
});
