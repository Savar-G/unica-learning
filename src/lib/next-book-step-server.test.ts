import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("./next-book-planner", () => ({
  nextBookPlanner: () => ({ plan: async () => ({ ok: false, reason: "unused" }) }),
  nextBookWiring: (planner: unknown) => ({ planner, testOnly: true }),
  NEXT_BOOK_REAL_FAMILIES: false,
}));
import { createClient } from "@supabase/supabase-js";
import { createNextBookStepServer } from "./next-book-step-server";
import { NEXT_BOOK_STEP_ANSWER_MS } from "./next-book-step";

// #476, #773: the step on the real service client. A candidate GET that never answers ends at the step's deadline,
// before endAt, and the client does not retry it after the abort (the SDK retries a failed GET after 1, 2 and 4 s).

const T0 = Date.parse("2026-11-08T18:00:00.000Z");
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** A fetch that never answers; it rejects only when its signal aborts, as fetch does. */
function stalledFetch() {
  const calls: string[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(input));
    return new Promise<Response>((_, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  return { fetch, calls };
}

async function runStalled(client?: Parameters<typeof createNextBookStepServer>[1]) {
  const step = createNextBookStepServer({ NEXT_BOOK_PREPARE_ENABLED: "families" }, client)!;
  const endAt = Date.now() + 55_000;
  let returnedAt = 0;
  const running = step.run({ now: () => Date.now(), endAt }).then(r => { returnedAt = Date.now(); return r; });
  await vi.advanceTimersByTimeAsync(55_000);
  const result = await running;
  return { result, returnedAt, endAt };
}

it("a stalled candidate read ends at the deadline with no retry, through adminClient's no-retry client", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: T0 });
  vi.stubEnv("SUPABASE_SECRET_KEY", "synthetic-key");
  const f = stalledFetch();
  vi.stubGlobal("fetch", f.fetch);
  const { result, returnedAt, endAt } = await runStalled();
  expect(result).toMatchObject({ status: "ran", timedOut: true, prepared: 0, due: 0 });
  expect(returnedAt).toBe(endAt - NEXT_BOOK_STEP_ANSWER_MS);
  // Only the first candidate read was sent, and nothing was sent again after the abort.
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0]).toContain("/rest/v1/next_book_snapshots");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(f.calls).toHaveLength(1);
});

it("the same stall on a client that keeps the SDK's retries sends the read again: the setting matters", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: T0 });
  const f = stalledFetch();
  const retrying = (signal: AbortSignal) => createClient("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: (input, init) => f.fetch(input, { ...init, signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]) }) },
  });
  await runStalled(retrying as never);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(f.calls.length).toBeGreaterThan(1);
});

// UNI-260: with WORKBOOK_V2_NEXT_BOOK on, the step skips a test family's child only when it has a row of child_bank_state
// (the v2 book is made for it); a test child with no bank row is not in the v2 program and goes on to the v1 prepare call.
// UNI-408: the v2 side asks public.is_v2_family (a test family or one on the v2 list), not test_accounts.
it("skips a seeded test child for the v2 book and gives an unseeded test child the v1 step, unless it was placed below Level 3 (UNI-383)", async () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const parent = id(1), seeded = id(2), unseeded = id(3), lower = id(4);
  const claim = (n: number, childId: string) => ({ id: id(10 + n), workbook_id: id(20 + n), parent_id: parent, child_id: childId, claimed_at: `2026-11-08T17:0${n}:00.000Z`, next_book_snapshots: [] });
  const asked: string[] = [];
  const preparedTriggers: string[] = [];
  const v2Asked: string[] = [];
  const answer = (table: string, url: URL): unknown[] => {
    if (table === "workbook_scan_trigger_claims") return url.searchParams.has("workbook_id") ? [] : [claim(1, seeded), claim(2, unseeded), claim(3, lower)];
    if (table === "test_accounts") return [{ parent_id: parent }];
    if (table === "assessment_v2_attempts") return url.searchParams.get("child_id") === `eq.${lower}` ? [{ result: { status: "placed", start: { levelId: "level-2", topicId: "2-7" } } }] : [];
    if (table === "bank_levels") return [{ status: "draft" }];
    if (table === "child_bank_state") {
      asked.push(url.searchParams.get("child_id")!);
      return url.searchParams.get("child_id") === `eq.${seeded}` ? [{ child_id: seeded }] : [];
    }
    return [];
  };
  const client = () => createClient("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false }, db: { retry: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/rpc/claim_next_book_snapshot") && typeof init?.body === "string") {
        preparedTriggers.push(String((JSON.parse(init.body) as { p_trigger?: unknown }).p_trigger));
      }
      if (url.pathname.endsWith("/rpc/is_v2_family")) {
        v2Asked.push(url.searchParams.get("p")!);
        return Response.json(url.searchParams.get("p") === parent);
      }
      const rows = answer(url.pathname.split("/").pop()!, url);
      const single = url.pathname.includes("/rpc/") ? {} : null;
      return Response.json(single ?? rows, { headers: { "content-range": rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0" } });
    } },
  });
  const step = createNextBookStepServer({ NEXT_BOOK_PREPARE_ENABLED: "test-only", WORKBOOK_SCAN_TEST_PARENT_IDS: parent, WORKBOOK_V2_NEXT_BOOK: "test-only" }, client as never)!;
  const result = await step.run({ now: () => Date.now(), endAt: Date.now() + 55_000 });
  expect(result).toMatchObject({ status: "ran", due: 3, skipped: 2, outcomes: { "refused:placed-lower": 1 } });
  if (result.status !== "ran") throw new Error("not run");
  // Only the unseeded child's claim (id 12) passed the gate and reached the v1 prepare boundary.
  expect(result.prepared + result.errors).toBe(1);
  expect(asked.sort()).toEqual([`eq.${seeded}`, `eq.${unseeded}`, `eq.${lower}`].sort());
  expect(preparedTriggers).toEqual([id(12)]);
  expect(v2Asked).toEqual([parent, parent, parent]);
});
