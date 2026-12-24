import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { mayaCallStore, sweepCallSource } from "@/lib/maya-call-store";
vi.mock("server-only", () => ({}));

function fixture(answer: unknown = []) {
  const urls: URL[] = [];
  const bodies: unknown[] = [];
  const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    urls.push(new URL(String(input)));
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    return Response.json(answer);
  } } });
  return { source: sweepCallSource(db), store: mayaCallStore(db), urls, bodies };
}

it("pages after the exact stored time, microseconds kept, so the last row of a page is not read again", async () => {
  const { source, urls } = fixture();
  const id = "00000000-0000-4000-8000-0000000000aa";
  await source.liveCalls("2026-11-05T06:00:00.000Z", { at: "2026-11-05T05:21:55.106413+00:00", id }, 20);
  await source.unfinishedCalls("2026-11-04T06:00:00.000Z", "2026-11-05T06:00:00.000Z", { at: "2026-11-05T05:21:55.106413+00:00", id }, 20);
  const live = urls[0].searchParams.get("or");
  expect(live).toBe(`(created_at.gt.2026-11-05T05:21:55.106413+00:00,and(created_at.eq.2026-11-05T05:21:55.106413+00:00,id.gt.${id}))`);
  expect(urls[0].searchParams.get("status")).toBe("eq.live");
  const unfinished = urls[1].searchParams.get("or");
  expect(unfinished).toContain("ended_at.gt.2026-11-05T05:21:55.106413+00:00");
  expect(unfinished).toContain("live.not.is.null");
  expect(urls[1].searchParams.get("updated_at")).toBe("lte.2026-11-05T06:00:00.000Z");
});

it("refuses a cursor that is not a stored time and an id", async () => {
  const { source, urls } = fixture();
  await expect(source.liveCalls("2026-11-05T06:00:00.000Z", { at: "2026-11-05),id.gt.(", id: "x" }, 20)).rejects.toThrow();
  expect(urls).toHaveLength(0);
});

it("keeps the sweep's place in each list as the exact stored time and call id, with the end of its pass (#586)", async () => {
  const id = "00000000-0000-4000-8000-0000000000aa";
  const at = "2026-11-05T05:21:55.106413+00:00";
  const until = "2026-11-05T05:30:00.000Z";
  const write = fixture();
  await write.source.writePlace("live", { after: { at, id }, until });
  await write.source.writePlace("unfinished", null);
  expect(write.urls[0].pathname).toBe("/rest/v1/maya_call_sweep_cursors");
  expect(write.urls[0].searchParams.get("on_conflict")).toBe("kind");
  expect(write.bodies[0]).toMatchObject({ kind: "live", at, call_id: id, until_at: until });
  expect(write.bodies[1]).toMatchObject({ kind: "unfinished", at: null, call_id: null, until_at: null });
  await expect(write.source.writePlace("live", { after: { at: "now", id }, until })).rejects.toThrow();
  await expect(write.source.writePlace("live", { after: { at, id }, until: "later" })).rejects.toThrow();

  const read = fixture({ at, call_id: id, until_at: until });
  expect(await read.source.readPlace("live")).toEqual({ after: { at, id }, until });
  expect(read.urls[0].searchParams.get("kind")).toBe("eq.live");
  expect(await fixture(null).source.readPlace("unfinished")).toBeNull();
});

it("raises a flag only over a lower one, and leaves the call's revision alone", async () => {
  const { store, urls, bodies } = fixture([{ id: "x" }]);
  const at = "2026-12-22T05:21:55.106Z";
  for (const level of ["unsafe_request", "safety_concern", "safety_immediate"] as const) expect(await store.raise("00000000-0000-4000-8000-0000000000aa", { level, at })).toBe(true);
  expect(urls.map((u) => u.searchParams.get("or"))).toEqual(["(flag.is.null)", "(flag.is.null,flag.in.(unsafe_request))", "(flag.is.null,flag.in.(unsafe_request,safety_concern))"]);
  expect(urls.every((u) => !u.searchParams.has("revision"))).toBe(true);
  expect(bodies.at(-1)).toMatchObject({ flag: "safety_immediate", flagged_at: at });
  expect(bodies.some((b) => "revision" in (b as object))).toBe(false);
});

it("keeps an old worker's words beside the call, without touching its revision or another writer's words", async () => {
  const seen = "2026-12-22T05:21:55.106413+00:00";
  const asked: { url: URL; body: Record<string, unknown> }[] = [];
  let moved = true;
  const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (!init?.body) return Response.json([{ late_words: ["one", "two"], updated_at: seen }]);
    asked.push({ url, body: JSON.parse(String(init.body)) });
    if (moved) { moved = false; return Response.json([]); }
    return Response.json([{ id: "x" }]);
  } } });
  await mayaCallStore(db).keepWords("00000000-0000-4000-8000-0000000000aa", ["three", "four"]);
  expect(asked).toHaveLength(2);
  for (const { url, body } of asked) {
    expect(url.searchParams.get("updated_at")).toBe(`eq.${seen}`);
    expect(body).toMatchObject({ late_words: ["one", "two", "three", "four"] });
    expect(body).not.toHaveProperty("revision");
  }
});

it("reads the flagged calls written lately, for alerts that are still owed", async () => {
  const row = { id: "00000000-0000-4000-8000-0000000000aa", kind: "chat", parent_id: "p", child_id: "c", flag: "safety_concern", flagged_at: "2026-12-22T05:21:55.106413+00:00" };
  const { source, urls } = fixture([row]);
  expect(await source.flaggedCalls("2026-12-21T06:00:00.000Z", "5f000000-0000-0000-0000-000000000000", 100)).toEqual([{ id: row.id, kind: "chat", parentId: "p", childId: "c", flag: { level: "safety_concern", at: row.flagged_at } }]);
  expect(urls[0].pathname).toBe("/rest/v1/maya_calls");
  expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({ flag: "not.is.null", flagged_at: "not.is.null", updated_at: "gte.2026-12-21T06:00:00.000Z", order: "id.asc", limit: "100", id: "gt.5f000000-0000-0000-0000-000000000000" });
  expect(urls[0].searchParams.get("select")).not.toMatch(/live|trace|words/);
});

it("checks a chat's place in one small read, without its saved lesson", async () => {
  const id = "00000000-0000-4000-8000-0000000000aa";
  const at = (row: unknown) => fixture(row === null ? [] : [row]);
  const live = at({ revision: 4, status: "live" });
  expect(await live.store.stands!(id, 4)).toBe(true);
  expect(live.urls).toHaveLength(1);
  expect(live.urls[0].searchParams.get("select")).toBe("revision,status");
  expect(live.urls[0].searchParams.get("id")).toBe(`eq.${id}`);
  expect(await at({ revision: 5, status: "live" }).store.stands!(id, 4)).toBe(false);
  expect(await at({ revision: 4, status: "ended" }).store.stands!(id, 4)).toBe(false);
  expect(await at(null).store.stands!(id, 4)).toBe(false);
  const bad = at(null);
  expect(await bad.store.stands!("not-an-id", 4)).toBe(false);
  expect(bad.urls).toHaveLength(0);
});
