import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setProductObserver } from "@/lib/product-monitoring";
import type { Database } from "@/lib/database";
import {
  familySlotFree, markSentPhotos, sendMarkingStart, SEND_MARKING_SLOT_WAITS_MS, SEND_MARKING_LIMIT_MS, SEND_MARKING_MARGIN_MS, SEND_MARKING_BUSY_TRIES, SEND_MARKING_LEASE_MS,
} from "./scan-send-marking";
import type { ProcessMarkingOptions } from "./scan-marking-server";

vi.mock("@supabase/supabase-js", async (original) => (await import("@/lib/testing/no-read-retries")).noReadRetries(original as never));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => null }));
const ai = vi.hoisted(() => ({ transports: 0 }));
vi.mock("@/lib/scan-marking-ai", () => ({ markingClientReady: () => true, markingAiClient: () => () => { ai.transports++; return null; }, markingEscalationClient: () => undefined }));
vi.mock("@/lib/child-profile", () => ({ rebuildChildProfile: async () => ({ built: false, reason: "nothing_to_build" }) }));

const parent = "11111111-1111-4111-8111-111111111111", child = "22222222-2222-4222-8222-222222222222";
const photo = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
const state = { test: false, workbookReadFailed: false, plan: { open: true, reason: "open" }, requests: [] as string[], commands: [] as string[], taken: [] as string[], slotDown: false, slotQueries: [] as URL[] };
const SLOT = { scan_photos: "upload", scan_calibrations: "check", scan_marking_jobs: "job" } as const;
const db = createClient<Database>("https://send-marking.example.test", "synthetic-service-key", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: async (input, init) => {
    const url = new URL(String(input)); state.requests.push(url.pathname);
    if (url.pathname.endsWith("/test_accounts")) return Response.json(state.test ? [{ parent_id: parent }] : []);
    if (url.pathname.endsWith("/admin_users")) return Response.json([]);
    if (url.pathname.endsWith("/scan_limits")) return Response.json([{ active_jobs: 2 }]);
    if (url.pathname.endsWith("/children")) return Response.json([{ id: child }]);
    const table = url.pathname.split("/").pop() as keyof typeof SLOT;
    if (table in SLOT && url.searchParams.has("lease_until")) {
      state.slotQueries.push(url);
      if (state.slotDown) return Response.json({ message: "down" }, { status: 503 });
      return Response.json(state.taken.includes(SLOT[table]) ? [{ id: "row", photo_id: "row" }] : []);
    }
    if (url.pathname.endsWith("/scan_photos")) return Response.json([{ child_id: child }]);
    if (url.pathname.endsWith("/workbooks")) {
      expect(url.searchParams.get("child_id")).toBe(`eq.${child}`);
      expect(url.searchParams.get("generator")).toBe("eq.v2");
      return state.workbookReadFailed ? Response.json({ message: "workbook lookup failed" }, { status: 400 }) : Response.json([]);
    }
    if (url.pathname.endsWith("/scan_marking_revisions")) {
      expect(url.searchParams.get("parent_id")).toBe(`eq.${parent}`);
      expect(url.searchParams.get("child_id")).toBe(`eq.${child}`);
      return Response.json([]);
    }
    if (url.pathname.endsWith("/rpc/scan_marking_command")) {
      const body = JSON.parse(String(init?.body)); state.commands.push(body.p_action);
      if (body.p_action === "outbox") return Response.json([]);
      if (body.p_action === "frame") return Response.json("unavailable");
    }
    throw Error(`Unexpected request, including any claim, image read or paid dispatch: ${url.pathname}`);
  } },
});
const plan = async () => state.plan as never;
const clock = (start = 0) => { let t = start; return { now: () => t, advance: (ms: number) => { t += ms; } }; };

beforeEach(() => { vi.clearAllMocks(); setProductObserver(null); Object.assign(state, { test: false, workbookReadFailed: false, plan: { open: true, reason: "open" }, requests: [], commands: [], taken: [], slotDown: false, slotQueries: [] }); ai.transports = 0; });
const free = async () => true;
afterEach(() => { setProductObserver(null); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([
  ["off", { SCAN_MARKING_ENABLED: "off" }],
  ["unset", {}],
  ["test-only with a real family", { SCAN_MARKING_ENABLED: "test-only" }],
  ["families with a closed plan", { SCAN_MARKING_ENABLED: "families" }],
])("%s: Send starts no marking, and a direct run makes no claim, image read or AI call", async (_name, env) => {
  state.plan = { open: false, reason: "no_plan" };
  expect(await sendMarkingStart(db, parent, child, [photo(1), photo(2)], env, plan)).toEqual([]);
  const t = clock();
  const results = await markSentPhotos(parent, [photo(1)], 0, { env, plan, db: () => db, now: t.now });
  expect(results).toEqual({ [photo(1)]: "off" });
  expect(state.commands.filter((c) => c !== "outbox")).toEqual([]);
  expect(state.requests.some((p) => p.includes("/storage/"))).toBe(false);
  expect(ai.transports).toBe(0);
});

it("off and test-only with a real family read nothing but the slot and the gate", async () => {
  for (const env of [{ SCAN_MARKING_ENABLED: "off" }, { SCAN_MARKING_ENABLED: "test-only" }]) {
    state.requests = []; state.slotQueries = [];
    await markSentPhotos(parent, [photo(1)], 0, { env, plan, db: () => db, now: clock().now });
    const others = state.requests.filter((p) => !p.endsWith("/test_accounts") && !p.endsWith("/admin_users") && !p.endsWith("/scan_limits"));
    expect(others).toHaveLength(state.slotQueries.length);
  }
});

it.each([false, true])("test family Send reaches the marking lane, workbook lookup failed: %s", async (lookupFailed) => {
  state.test = true;
  state.workbookReadFailed = lookupFailed;
  const env = { SCAN_MARKING_ENABLED: "test-only" };
  expect(await sendMarkingStart(db, parent, child, [photo(2), photo(1), photo(1)], env, plan)).toEqual([photo(1), photo(2)]);
  const results = await markSentPhotos(parent, [photo(1)], 0, { env, plan, db: () => db, now: clock().now });
  expect(results).toEqual({ [photo(1)]: "terminal" });
  expect(state.commands).toContain("frame");
  expect(ai.transports).toBe(0);
});

it("a test family not on SCAN_MARKING_TEST_PARENT_IDS gets no marking although Send admits it", async () => {
  state.test = true;
  const env = { SCAN_MARKING_ENABLED: "test-only", SCAN_MARKING_TEST_PARENT_IDS: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
  expect(await sendMarkingStart(db, parent, child, [photo(1)], env, plan)).toEqual([]);
  expect(await markSentPhotos(parent, [photo(1)], 0, { env, plan, db: () => db, now: clock().now })).toEqual({ [photo(1)]: "off" });
  expect(state.commands).toEqual([]);
});

it("families mode with a running plan starts marking; a failed rule read starts none", async () => {
  const env = { SCAN_MARKING_ENABLED: "families" };
  expect(await sendMarkingStart(db, parent, child, [photo(1)], env, plan)).toEqual([photo(1)]);
  expect(await sendMarkingStart(db, parent, child, [photo(1)], env, async () => { throw Error("plan read"); })).toEqual([]);
  expect(await sendMarkingStart(db, parent, child, [], env, plan)).toEqual([]);
});

it("starts marking on every photo sent, however many", async () => {
  state.test = true;
  const ids = Array.from({ length: 30 }, (_, n) => photo(n + 1));
  expect(await sendMarkingStart(db, parent, child, ids, { SCAN_MARKING_ENABLED: "test-only" }, plan)).toEqual(ids);
});

it.each([[1, 1], [2, 1], [3, 2], [6, 4], [20, 4]])("a family limit of %i marks %i at once; one photo's error does not stop the others", async (limit, atOnce) => {
  let running = 0, most = 0;
  const seen: string[] = [];
  const mark = vi.fn(async (_db: unknown, _parent: string, id: string) => {
    running++; most = Math.max(most, running); seen.push(id);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    if (id === photo(2)) throw Error("synthetic failure");
    return "finished" as const;
  });
  const ids = Array.from({ length: 12 }, (_, n) => photo(n + 1));
  const results = await markSentPhotos(parent, ids, 0, { db: () => db, mark, slot: free, limit: async () => limit, now: clock().now });
  expect(results).toEqual(Object.fromEntries(ids.map((id) => [id, id === photo(2) ? "error" : "finished"])));
  expect(seen).toEqual(ids);
  expect(most).toBe(atOnce);
});

it("counts its own photos toward the family limit", async () => {
  const own: number[] = [];
  const slot = async (_db: unknown, _parent: string, _at: string, limit?: number, mine: readonly string[] = []) => { expect(limit).toBe(6); own.push(mine.length); return true; };
  const mark = async () => { await new Promise((r) => setTimeout(r, 1)); return "finished" as const; };
  await markSentPhotos(parent, [photo(1), photo(2), photo(3), photo(4)], 0, { db: () => db, mark, slot, limit: async () => 6, now: clock().now });
  expect(own).toEqual([0, 1, 2, 3]);
});

it("marks one at a time after a rate limit, and still tries every photo", async () => {
  let running = 0, most = 0, calls = 0;
  const mark = vi.fn(async (_db: unknown, _parent: string, _id: string, _env: unknown, _plan: unknown, options?: ProcessMarkingOptions) => {
    running++;
    if (++calls === 1) options!.onRateLimit!(60_000);
    if (calls > 4) most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    return "finished" as const;
  });
  const ids = Array.from({ length: 9 }, (_, n) => photo(n + 1));
  const results = await markSentPhotos(parent, ids, 0, { db: () => db, mark: mark as never, slot: free, limit: async () => 6, now: clock().now });
  expect(Object.values(results)).toEqual(Array(9).fill("finished"));
  expect(most).toBe(1);
});

it("rebuilds the child's results once, after the last photo; a failed rebuild is reported and keeps the marks", async () => {
  const observer = vi.fn(); setProductObserver(observer);
  const order: string[] = [];
  const mark = async (_db: unknown, _parent: string, id: string, _env: unknown, _plan: unknown, options?: ProcessMarkingOptions) => { order.push(id); options!.deferRebuild!(child); return "finished" as const; };
  const rebuild = async (c: string) => { order.push(c); throw Error("synthetic"); };
  const results = await markSentPhotos(parent, [photo(1), photo(2)], 0, { db: () => db, mark: mark as never, slot: free, rebuild, now: clock().now });
  expect(order).toEqual([photo(1), photo(2), child]);
  expect(results).toEqual({ [photo(1)]: "finished", [photo(2)]: "finished" });
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "scan.recovery_failed", attributes: { step: "profile" } });
});

it("starts a photo only while a whole lease plus the margin fits before the time limit; the rest wait for the cron", async () => {
  expect(SEND_MARKING_LIMIT_MS - SEND_MARKING_MARGIN_MS - SEND_MARKING_LEASE_MS).toBe(105_000);
  const t = clock(1_000);
  const lengths = [104_000, 1, 1];
  const mark = vi.fn(async () => { t.advance(lengths.shift()!); return "finished" as const; });
  const results = await markSentPhotos(parent, [photo(1), photo(2), photo(3)], 0, { db: () => db, mark, slot: free, now: t.now });
  expect(results).toEqual({ [photo(1)]: "finished", [photo(2)]: "finished", [photo(3)]: "not-started" });
  expect(mark).toHaveBeenCalledTimes(2);
});

it("the database client stops at the deadline; with no time left nothing starts", async () => {
  const signals: AbortSignal[] = [];
  const mark = vi.fn(async () => "finished" as const);
  await markSentPhotos(parent, [photo(1)], 0, { db: (s) => { signals.push(s); return db; }, mark, slot: free, now: clock().now });
  expect(signals).toHaveLength(1);
  expect(await markSentPhotos(parent, [photo(1)], 0, { db: () => db, mark, slot: free, now: clock(SEND_MARKING_LIMIT_MS).now })).toEqual({ [photo(1)]: "not-started" });
  expect(mark).toHaveBeenCalledTimes(1);
});

it("waits for the family's slot with backoff, then calls the lane once for the photo", async () => {
  const t = clock();
  const waits: number[] = [];
  let reads = 0;
  const slot = vi.fn(async () => ++reads > 3);
  const mark = vi.fn(async () => "finished" as const);
  const results = await markSentPhotos(parent, [photo(1)], 0, { db: () => db, mark, slot, now: t.now, sleep: async (ms) => { waits.push(ms); t.advance(ms); } });
  expect(results).toEqual({ [photo(1)]: "finished" });
  expect(waits).toEqual([1_000, 2_000, 4_000]);
  expect(mark).toHaveBeenCalledTimes(1);
});

it("a slot that never frees stops at the start rule's deadline with no call to the lane", async () => {
  const t = clock();
  const mark = vi.fn(async () => "finished" as const);
  const results = await markSentPhotos(parent, [photo(1), photo(2)], 0, { db: () => db, mark, slot: async () => false, now: t.now, sleep: async (ms) => t.advance(ms) });
  expect(results).toEqual({ [photo(1)]: "not-started", [photo(2)]: "not-started" });
  expect(mark).not.toHaveBeenCalled();
  expect(t.now()).toBeLessThanOrEqual(105_000);
  expect(t.now() + SEND_MARKING_SLOT_WAITS_MS.at(-1)!).toBeGreaterThan(105_000);
});

it("puts a photo whose claim answers busy at the back of the queue, and gives up after a few tries", async () => {
  const calls: string[] = [], waits: number[] = [];
  const mark = vi.fn(async (_db: unknown, _parent: string, id: string) => {
    calls.push(id);
    return id === photo(1) || (id === photo(2) && calls.filter((c) => c === id).length < 2) ? "busy" as const : "finished" as const;
  });
  const results = await markSentPhotos(parent, [photo(1), photo(2), photo(3)], 0, { db: () => db, mark, slot: free, now: clock().now, sleep: async (ms) => { waits.push(ms); } });
  expect(results).toEqual({ [photo(1)]: "busy", [photo(2)]: "finished", [photo(3)]: "finished" });
  expect(calls).toEqual([photo(1), photo(2), photo(3), photo(1), photo(2), photo(1)]);
  expect(calls.filter((c) => c === photo(1))).toHaveLength(SEND_MARKING_BUSY_TRIES);
  expect(waits).toEqual([2_000, 2_000, 4_000]);
});

it("reads the slot as the claim counts it: an upload, a photo check or a marking job with a live lease takes it", async () => {
  const observer = vi.fn(); setProductObserver(observer);
  const at = "2026-11-07T20:00:00.000Z";
  expect(await familySlotFree(db, parent, at)).toBe(true);
  for (const holder of ["upload", "check", "job"]) {
    state.taken = [holder];
    expect(await familySlotFree(db, parent, at)).toBe(false);
    expect(await familySlotFree(db, parent, at, 2)).toBe(true);
    expect(await familySlotFree(db, parent, at, 2, [photo(1)])).toBe(false);
    expect(state.slotQueries.at(-1)!.searchParams.get("photo_id") ?? state.slotQueries.map((q) => q.searchParams.get("photo_id")).find(Boolean)).toBe(`not.in.(${photo(1)})`);
  }
  state.taken = ["upload", "check", "job"];
  expect(await familySlotFree(db, parent, at, 3)).toBe(false);
  expect(await familySlotFree(db, parent, at, 4)).toBe(true);
  state.taken = []; state.slotDown = true;
  expect(observer).not.toHaveBeenCalled();
  expect(await familySlotFree(db, parent, at)).toBe(false);
  expect(observer).toHaveBeenCalledExactlyOnceWith({ code: "scan.recovery_failed", attributes: { step: "marking" } });
  for (const q of state.slotQueries) {
    expect(q.searchParams.get("parent_id")).toBe(`eq.${parent}`);
    expect(q.searchParams.get("lease_until")).toBe(`gt.${at}`);
  }
  const states = Object.fromEntries(state.slotQueries.slice(0, 3).map((q) => [q.pathname.split("/").pop(), q.searchParams.get("state")]));
  expect(states).toEqual({ scan_photos: "eq.processing", scan_calibrations: "eq.running", scan_marking_jobs: "in.(running,extracted)" });
  expect(state.commands).toEqual([]);
});
