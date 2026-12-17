import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A parent saves more, fewer or keep as is for one child's next workbook (UNI-225). The fake client keeps the rows as the
// database does: the session sees only the parent's own children (an admin's session would see all, so the route filters by
// parent too), the family write fence refuses a family being deleted, and the books and allocations are read with filters,
// order and limit. The invented child's Workbook 1 ran at 8 pages a day (Level 7, range 6 to 8).
vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({
  parent: "parent-1" as string | null,
  adminSession: false,
  noKey: false,
  fenced: new Set<string>(),
  tables: { children: [], workbooks: [], workbook_v2_allocations: [] } as Record<string, Record<string, unknown>[]>,
}));

function client(kind: "session" | "admin") {
  return {
    from: (table: string) => {
      const filters: ((row: Row) => boolean)[] = [];
      let change: Row | null = null;
      let order: [string, boolean] | null = null;
      let max = Infinity;
      const run = () => {
        const visible = store.tables[table].filter((c) => table !== "children" || kind === "admin" || store.adminSession || c.parent_id === store.parent);
        let found = visible.filter((row) => filters.every((matches) => matches(row)));
        if (order) found = [...found].sort((a, b) => ((a[order![0]] as number) - (b[order![0]] as number)) * (order![1] ? 1 : -1));
        found = found.slice(0, max);
        if (!change) return { data: found, error: null };
        if (found.some((row) => store.fenced.has(row.parent_id as string))) return { data: null, error: { code: "55000", message: "family_unavailable" } };
        for (const row of found) Object.assign(row, change);
        return { data: found.map((r) => ({ id: r.id })), error: null };
      };
      const query = {
        select: () => query,
        update: (row: Row) => { change = row; return query; },
        eq: (k: string, v: unknown) => { filters.push((row) => row[k] === v); return query; },
        neq: (k: string, v: unknown) => { filters.push((row) => row[k] !== v); return query; },
        order: (k: string, o: { ascending: boolean }) => { order = [k, o.ascending]; return query; },
        limit: (n: number) => { max = n; return query; },
        maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
        then: (resolve: (r: ReturnType<typeof run>) => unknown) => resolve(run()),
      };
      return query;
    },
  };
}

vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => client("session"),
  parentId: async () => store.parent,
  adminClient: () => (store.noKey ? null : client("admin")),
}));

import { POST } from "./route";

const MINE = "7f1c2a4e-1b2c-4d3e-8f90-123456789abc";
const THEIRS = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const send = (id: string, body: unknown, headers: Record<string, string> = {}) => POST(new Request(`https://unica.test/api/account/children/${id}/pace`, {
  method: "POST",
  headers: { origin: "https://unica.test", "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
}), { params: Promise.resolve({ id }) });
const child = (id: string) => store.tables.children.find((c) => c.id === id)!;
const book1 = { parent_id: "parent-1", child_id: MINE, number: 1, generator: "v2", levels: [7], pages_per_day: 8 };

beforeEach(() => {
  vi.stubEnv("PACE_CHOICE_ENABLED", "on");
  store.parent = "parent-1";
  store.adminSession = false;
  store.noKey = false;
  store.fenced = new Set();
  store.tables.children = [
    { id: MINE, parent_id: "parent-1", next_pace_choice: null, next_pace_book: null },
    { id: THEIRS, parent_id: "parent-2", next_pace_choice: null, next_pace_book: null },
  ];
  store.tables.workbooks = [{ ...book1 }];
  store.tables.workbook_v2_allocations = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("saving the pages-a-day choice for the next workbook", () => {
  it("stores the choice and the book it is for on the parent's own child, and answers the pages a day", async () => {
    const fewer = await send(MINE, { choice: "fewer", book: 2 });
    expect(fewer.status).toBe(200);
    expect(await fewer.json()).toEqual({ ok: true, book: 2, pagesPerDay: 6 });
    expect(child(MINE)).toMatchObject({ next_pace_choice: "fewer", next_pace_book: 2 });
    expect(child(THEIRS)).toMatchObject({ next_pace_choice: null, next_pace_book: null });
    // A second save replaces the first, and "keep as is" is a saved choice too.
    expect(await (await send(MINE, { choice: "keep", book: 2 })).json()).toEqual({ ok: true, book: 2, pagesPerDay: 8 });
    expect(child(MINE)).toMatchObject({ next_pace_choice: "keep", next_pace_book: 2 });
  });

  it("ignores a voided v1 book when choosing the next v2 book", async () => {
    store.tables.workbooks.push({ ...book1, generator: "v1", status: "voided", number: 2 });
    expect(await (await send(MINE, { choice: "keep", book: 2 })).json()).toEqual({ ok: true, book: 2, pagesPerDay: 8 });
  });

  it("is closed until the release switch is exactly on", async () => {
    vi.stubEnv("PACE_CHOICE_ENABLED", "true");
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(404);
    vi.unstubAllEnvs();
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(404);
    expect(child(MINE).next_pace_choice).toBeNull();
  });

  it("names the book after the newest one that is planned, and refuses a choice for a book planned since", async () => {
    store.tables.workbook_v2_allocations = [{ parent_id: "parent-1", child_id: MINE, workbook_number: 2, allocation: { levels: [7], pagesPerDay: 6 } }];
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(409);
    expect(child(MINE).next_pace_choice).toBeNull();
    // Book 3 starts from the 6 pages a day of the planned Book 2.
    expect(await (await send(MINE, { choice: "more", book: 3 })).json()).toEqual({ ok: true, book: 3, pagesPerDay: 8 });
    expect(child(MINE)).toMatchObject({ next_pace_choice: "more", next_pace_book: 3 });
  });

  it("adds two at the edge of the level's range, and has no choice before a v2 book", async () => {
    expect(await (await send(MINE, { choice: "more", book: 2 })).json()).toEqual({ ok: true, book: 2, pagesPerDay: 10 });
    store.tables.workbooks = [{ ...book1, pages_per_day: 19 }];
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(404);
    store.tables.workbooks = [{ ...book1, generator: "v1", pages_per_day: null }];
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(404);
    store.tables.workbooks = [];
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(404);
  });

  it("refuses another site, a form post, a signed-out parent and a body that is too large", async () => {
    const good = { choice: "more", book: 2 };
    expect((await send(MINE, good, { origin: "https://other.test" })).status).toBe(403);
    expect((await send(MINE, good, { "content-type": "text/plain" })).status).toBe(415);
    expect((await send(MINE, JSON.stringify({ ...good, pad: "x".repeat(600) }))).status).toBe(413);
    store.parent = null;
    expect((await send(MINE, good)).status).toBe(401);
    expect(child(MINE).next_pace_choice).toBeNull();
  });

  it("refuses an unknown choice, a missing or odd book, extra fields and bad JSON, and writes nothing", async () => {
    expect((await send(MINE, { choice: "double", book: 2 })).status).toBe(400);
    expect((await send(MINE, { choice: "more" })).status).toBe(400);
    expect((await send(MINE, { choice: "more", book: 1 })).status).toBe(400);
    expect((await send(MINE, { choice: "more", book: "2" })).status).toBe(400);
    expect((await send(MINE, { choice: "more", book: 2, pagesPerDay: 12 })).status).toBe(400);
    expect((await send(MINE, "{not json")).status).toBe(400);
    expect(child(MINE).next_pace_choice).toBeNull();
  });

  it("answers not found for another family's child, also when the session reads every family", async () => {
    store.tables.workbooks.push({ ...book1, parent_id: "parent-2", child_id: THEIRS });
    expect((await send(THEIRS, { choice: "more", book: 2 })).status).toBe(404);
    store.adminSession = true;
    expect((await send(THEIRS, { choice: "more", book: 2 })).status).toBe(404);
    expect((await send("not-a-uuid", { choice: "more", book: 2 })).status).toBe(404);
    expect(child(THEIRS).next_pace_choice).toBeNull();
  });

  it("fails when the family is being deleted or the server has no key", async () => {
    store.fenced.add("parent-1");
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(502);
    store.fenced.clear();
    store.noKey = true;
    expect((await send(MINE, { choice: "more", book: 2 })).status).toBe(503);
    expect(child(MINE).next_pace_choice).toBeNull();
  });
});
