import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database";
import { readPaceHistory } from "./pace-history";

function historyReader(respond: (query: URLSearchParams, init: RequestInit) => Response | Promise<Response>) {
  const queries: URLSearchParams[] = [];
  const db = createClient<Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init = {}) => {
      const query = new URL(input instanceof Request ? input.url : input).searchParams;
      queries.push(query);
      return respond(query, init);
    } },
  });
  return { queries, read: () => readPaceHistory(db, "child", "parent") };
}

const counted = (rows: unknown[], total = rows.length) =>
  Response.json(rows, { headers: { "Content-Range": `*/${total}` } });
const book = { number: 1, pages_per_day: 4, times: [] };
const detailed = (query: URLSearchParams) => query.get("select")?.includes("print_contract");

describe("shipped workbook pace history", () => {
  it.each([0, 1, 1000])("loads only paces and log presence when the number of unlogged books is %i", async (size) => {
    const rows = Array.from({ length: size }, (_, i) => ({ number: size - i, pages_per_day: i % 3 ? 6 : null, times: [] }));
    const { queries, read } = historyReader(query => detailed(query) ? Response.json([]) : counted(rows));
    expect(await read()).toEqual({ priorPaces: rows.map(row => row.pages_per_day), readDays: [] });
    expect(queries).toHaveLength(1);
    expect(Object.fromEntries(queries[0])).toMatchObject({
      select: "number,pages_per_day,times:workbook_time_logs!workbook_time_logs_workbook_child_fkey(day)",
      child_id: "eq.child", parent_id: "eq.parent", generator: "eq.v2", status: "eq.shipped", order: "number.desc",
      "times.reading_state": "eq.read", "times.child_id": "eq.child", "times.parent_id": "eq.parent", "times.limit": "1",
    });
  });

  it.each([
    ["missing count", () => Response.json([book])],
    ["incomplete count", () => counted([book], 2)],
    ["missing book", () => counted([null])],
    ["invalid book number", () => counted([{ ...book, number: 1001 }])],
    ["missing pace", () => counted([{ number: 1, times: [] }])],
    ["missing log list", () => counted([{ ...book, times: null }])],
    ["malformed log list", () => counted([{ ...book, times: { length: 0 } }])],
    ["duplicate number", () => counted([book, book])],
    ["wrong order", () => counted([book, { ...book, number: 2 }])],
    ["dropped connection", () => { throw new TypeError("connection reset"); }],
    ["service unavailable", () => Response.json({ message: "unavailable" }, { status: 503 })],
  ] as const)("restarts the full read once on %s", async (_, summary) => {
    const { queries, read } = historyReader(query => detailed(query) ? Response.json([{ ...book, pages_per_day: 8 }]) : summary());
    expect(await read()).toEqual({ priorPaces: [8], readDays: [] });
    expect(queries.map(detailed)).toEqual([false, true]);
  });

  it("follows a server row cap smaller than a full batch to the oldest book", async () => {
    const books = [{ ...book, number: 3, pages_per_day: null }, { ...book, number: 2, pages_per_day: 8 }, book];
    const { read, queries } = historyReader(query => {
      const rows = query.has("number") ? [book] : books;
      return counted(rows.slice(0, 2), rows.length);
    });
    expect(await read()).toEqual({ priorPaces: [null, 8, 4], readDays: [] });
    expect(queries.map(detailed)).toEqual([false, true, true]);
    expect(queries[2].get("number")).toBe("lt.2");
  });

  it.each([
    { problem: "empty", rows: [] },
    { problem: "missing cursor", rows: [{ pages_per_day: 4, times: [] }] },
    { problem: "repeated", rows: [book] },
  ])("refuses to continue incomplete history with a bad batch ($problem)", async ({ rows }) => {
    const { read } = historyReader(() => counted(rows, 2));
    await expect(read()).rejects.toThrow("v2 pace history: missing workbook rows");
  });

  it("uses the full read to discard invalid minutes before checking print evidence", async () => {
    const { read, queries } = historyReader(query => counted([{
      ...book, times: detailed(query) ? [null, 0, 1.5, 10000].map(minutes => ({ minutes })) : [{ day: 1 }],
    }]));
    expect(await read()).toEqual({ priorPaces: [4], readDays: [] });
    expect(queries.map(detailed)).toEqual([false, true]);
  });

  it("cancels a stalled optional read and surfaces a failure of the full read", async () => {
    const { queries, read } = historyReader((query, { signal }) => {
      if (detailed(query)) return Response.json({ message: "history unavailable" }, { status: 400 });
      return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
    });
    await expect(read()).rejects.toThrow("v2 pace history: history unavailable");
    expect(queries.map(detailed)).toEqual([false, true]);
  }, 1500);

  it("checks again on each call and verifies printed pages even when only an older book has a read log", async () => {
    const newest = { ...book, number: 2, pages_per_day: 6 };
    let logged = false;
    const { read, queries } = historyReader(query => {
      if (!detailed(query)) return counted([newest, { ...book, times: logged ? [{ day: 1 }] : [] }]);
      return Response.json([newest, { ...book, times: [{ day: 1, minutes: 12 }], pages: [], sheets: [] }]);
    });
    expect(await read()).toEqual({ priorPaces: [6, 4], readDays: [] });
    logged = true;
    await expect(read()).rejects.toThrow("workbook 1, day 1 has inconsistent printed practice pages");
    expect(queries.map(detailed)).toEqual([false, false, true]);
  });
});
