import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, vi } from "vitest";
import { currentWorkbooks } from "@/lib/account-workbooks";
import type { Database } from "@/lib/database";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";

const session = (fetch: typeof globalThis.fetch) => createClient<Database>("https://fixture.invalid", "synthetic", {
  auth: { persistSession: false, autoRefreshToken: false },
  db: { retry: false },
  global: { fetch },
});

afterEach(() => { vi.restoreAllMocks(); });

it("asks for just the highest shipped number per valid child and skips missing books", async () => {
  const requests: URL[] = [];
  const db = session(async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    const child = url.searchParams.get("child_id");
    return Response.json(child === `eq.${first}` ? [{ number: 11 }] : child === `eq.${third}` ? [{ number: 2 }] : []);
  });
  const books = await currentWorkbooks(db, [first, "invalid", second, third]);
  expect(books).toEqual(new Map([[first, { number: 11 }], [third, { number: 2 }]]));
  expect(requests.map(url => [url.pathname, Object.fromEntries(url.searchParams)])).toEqual(
    [first, second, third].map(id => ["/rest/v1/workbooks", {
      select: "number", child_id: `eq.${id}`, status: "eq.shipped", order: "number.desc", limit: "1",
    }]),
  );
});

it("discards every child's book if one read fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const db = session(async (input) => new URL(String(input)).searchParams.get("child_id") === `eq.${second}`
    ? Response.json({ message: "unavailable" }, { status: 503 })
    : Response.json([{ number: 3 }]));
  expect(await currentWorkbooks(db, [first, second])).toEqual(new Map());
  expect(log).toHaveBeenCalledWith("[account] workbooks load failed", "child workbooks load: unavailable");
});
