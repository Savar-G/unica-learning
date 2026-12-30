import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { TIME_LIMITS } from "@/lib/maya";
import type { CallRecord, FlagLevel } from "@/lib/maya-call";
import { memoryCallStore } from "@/lib/maya-call-memory";
import { mayaCallStore, sweepCallSource } from "@/lib/maya-call-store";
import { abandonedAt, SWEEP_GRACE_MS } from "@/lib/maya-call-sweep";
import { VOICE_CALL_STALE_MS } from "@/lib/maya-voice";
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

it("reads live deadlines without the saved lesson, keeping default, shorter and unstarted calls distinct", async () => {
  const created_at = "2026-11-05T05:21:55.106413+00:00";
  const started_at = "2026-11-05T05:22:00.000Z";
  const row = { id: "a", revision: 7, status: "live", mode: "text", created_at, started_at, session_version: 4, limits: null };
  const limits = { closingAtMs: 60_000, endAtMs: 120_000 };
  const { source, urls } = fixture([
    row,
    { ...row, id: "b", limits },
    { ...row, id: "c", mode: "voice", limits },
    { ...row, id: "d", mode: "voice", started_at: null, limits },
  ]);
  const before = "2026-11-05T06:00:00.000Z";
  const calls = await source.liveCalls(before, null, 100);
  expect(Object.fromEntries(urls[0].searchParams)).toEqual({
    select: "id,revision,status,created_at,started_at,mode,session_version:live->text->session->version,limits:live->text->session->limits",
    status: "eq.live", created_at: `lte.${before}`, order: "created_at.asc,id.asc", limit: "50",
  });
  expect(calls[0]).toEqual({ id: "a", revision: 7, status: "live", createdAt: created_at, startedAt: started_at, mode: "text", endAtMs: TIME_LIMITS.endAtMs });
  expect(calls.map(abandonedAt)).toEqual([
    Date.parse(started_at) + TIME_LIMITS.endAtMs + SWEEP_GRACE_MS,
    Date.parse(started_at) + limits.endAtMs + SWEEP_GRACE_MS,
    Date.parse(started_at) + VOICE_CALL_STALE_MS,
    Date.parse(created_at) + limits.endAtMs + SWEEP_GRACE_MS,
  ]);
});

it("does not treat a missing saved session as a session with the default limit", async () => {
  const created_at = "2026-11-05T05:21:55.106413+00:00";
  const { source } = fixture([{ id: "a", revision: 7, status: "live", mode: "text", created_at, started_at: null, session_version: null, limits: null }]);
  const [call] = await source.liveCalls("2026-11-05T06:00:00.000Z", null, 1);
  expect(() => abandonedAt(call)).toThrow("missing saved session");
});

it("selects only the cursor and end request fields for all three unfinished cases", async () => {
  const ended_at = "2026-11-05T05:21:55.106413+00:00";
  const created_at = "2026-11-05T05:20:00.000Z";
  const { source, urls } = fixture([{ id: "a", revision: 8, status: "ended", created_at, ended_at }]);
  const calls = await source.unfinishedCalls("2026-11-04T06:00:00.000Z", "2026-11-05T06:00:00.000Z", null, 0);
  expect(Object.fromEntries(urls[0].searchParams)).toEqual({
    select: "id,revision,status,created_at,ended_at", status: "eq.ended",
    ended_at: "gte.2026-11-04T06:00:00.000Z", updated_at: "lte.2026-11-05T06:00:00.000Z", order: "ended_at.asc,id.asc", limit: "1",
    or: "(live.not.is.null,note_pending.not.is.null,and(learning_event_id.not.is.null,profile_rebuilt_at.is.null))",
  });
  expect(calls).toEqual([{ id: "a", revision: 8, status: "ended", createdAt: created_at, endedAt: ended_at }]);
});

it("pages after the exact stored time, microseconds kept, so the last row of a page is not read again", async () => {
  const { source, urls } = fixture();
  const id = "00000000-0000-4000-8000-0000000000aa";
  await source.liveCalls("2026-11-05T06:00:00.000Z", { at: "2026-11-05T05:21:55.106413+00:00", id }, 20);
  await source.unfinishedCalls("2026-11-04T06:00:00.000Z", "2026-11-05T06:00:00.000Z", { at: "2026-11-05T05:21:55.106413+00:00", id }, 20);
  const live = urls[0].searchParams.get("or");
  expect(live).toBe(`(created_at.gt.2026-11-05T05:21:55.106413+00:00,and(created_at.eq.2026-11-05T05:21:55.106413+00:00,id.gt.${id}))`);
  expect(urls[0].searchParams.get("status")).toBe("eq.live");
  const unfinished = urls[1].searchParams.get("or");
  expect(unfinished).toBe(`(and(or(live.not.is.null,note_pending.not.is.null,and(learning_event_id.not.is.null,profile_rebuilt_at.is.null)),or(ended_at.gt.2026-11-05T05:21:55.106413+00:00,and(ended_at.eq.2026-11-05T05:21:55.106413+00:00,id.gt.${id}))))`);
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

it("raises a flag for a call that was left alone only while its revision stands", async () => {
  const { store, urls, bodies } = fixture([]);
  expect(await store.raise("00000000-0000-4000-8000-0000000000aa", { level: "safety_concern", at: "2026-12-22T05:21:55.106Z" }, 7)).toBe(false);
  expect(Object.fromEntries(urls[0].searchParams)).toMatchObject({ revision: "eq.7", or: "(flag.is.null,flag.in.(unsafe_request))" });
  expect(bodies[0]).not.toHaveProperty("revision");
});

const ID = "00000000-0000-4000-8000-0000000000aa", FIRST = "2026-12-22T05:21:55.106Z", LATER = "2026-12-22T05:22:00.000Z";

async function savedRow(kind: "memory" | "supabase", level: FlagLevel | null) {
  if (kind === "memory") {
    const store = memoryCallStore({ testFamilies: [] });
    await store.insert({ id: ID, kind: "chat", status: "live", live: {}, revision: 7, flag: level && { level, at: FIRST } } as unknown as CallRecord);
    return { store, asked: null, read: () => { const { flag, revision, status } = store.rows()[0]; return { flag: flag?.level, at: flag?.at, revision, status }; } };
  }
  const row: Record<string, unknown> = { id: ID, status: "live", revision: 7, flag: level, flagged_at: level && FIRST };
  const asked: URLSearchParams[] = [];
  const db = createClient<Database>("https://fixture.invalid", "key", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
    const query = new URL(String(input)).searchParams, or = query.get("or");
    asked.push(query);
    const below = or === null || (row.flag === null ? or.includes("flag.is.null") : or.includes(String(row.flag)));
    const found = query.get("id") === `eq.${row.id}` && query.get("revision") === `eq.${row.revision}` && below;
    if (found) Object.assign(row, JSON.parse(String(init?.body)));
    return Response.json(found ? [{ id: row.id }] : []);
  } } });
  return { store: mayaCallStore(db), asked, read: () => ({ flag: row.flag, at: row.flagged_at, revision: row.revision, status: row.status }) };
}

it.each((["memory", "supabase"] as const).flatMap((kind) => ([
  [null, "safety_concern", "safety_concern", LATER, 1],
  ["unsafe_request", "safety_concern", "safety_concern", LATER, 1],
  ["safety_concern", "safety_concern", "safety_concern", FIRST, 2],
  ["safety_immediate", "safety_concern", "safety_immediate", FIRST, 2],
  ["safety_immediate", null, "safety_immediate", FIRST, 1],
] as const).map((row) => [kind, ...row] as const)))("the %s store, holding flag %s, saves a change flagged %s and keeps %s", async (kind, stored, flag, kept, at, writes) => {
  const { store, asked, read } = await savedRow(kind, stored);
  expect(await store.update(ID, 7, { status: "ended", ...(flag && { flag: { level: flag, at: LATER } }) })).toBe(true);
  expect(read()).toEqual({ flag: kept, at, revision: 8, status: "ended" });
  if (asked) expect(asked).toHaveLength(writes);
});

it.each(["memory", "supabase"] as const)("the %s store saves nothing over another revision, not even a higher flag", async (kind) => {
  const { store, asked, read } = await savedRow(kind, "safety_concern");
  expect(await store.update(ID, 6, { status: "ended", flag: { level: "safety_immediate", at: LATER } })).toBe(false);
  expect(read()).toEqual({ flag: "safety_concern", at: FIRST, revision: 7, status: "live" });
  if (asked) expect(asked.map((query) => query.get("revision"))).toEqual(["eq.6", "eq.6"]);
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

it("tells the sweep when an ended voice call was last written and when a live one was flagged, not a chat", async () => {
  const row = { id: "a", kind: "family", parent_id: "p", child_id: "c", flag: "safety_concern", flagged_at: "2026-12-22T05:21:55.106Z", mode: "voice", status: "ended", updated_at: "2026-12-22T05:22:00.000Z" };
  const { source, urls } = fixture([row, { ...row, id: "b", status: "live" }, { ...row, id: "c", mode: "text" }]);
  expect((await source.flaggedCalls("2026-12-21T06:00:00.000Z", null, 100)).map((x) => x.voiceWaitsFrom)).toEqual([row.updated_at, row.flagged_at, undefined]);
  expect(urls[0].searchParams.get("select")).toMatch(/mode,status,updated_at$/);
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
