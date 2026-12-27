import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database";
import { setProductObserver } from "@/lib/product-monitoring";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

const h = vi.hoisted(() => ({
  real: false,
  stalledRequest: vi.fn<() => void>(),
  create: vi.fn(),
  run: vi.fn(),
  send: vi.fn(),
  admin: vi.fn(),
  after: vi.fn<(work: () => Promise<unknown>) => void>(),
  capture: vi.fn<(event: { monitorSlug: string; status: string }, config?: unknown) => string>(event => event.monitorSlug + "-id"),
  flush: vi.fn(async () => true),
  claimAlerts: vi.fn(),
  claimStarts: vi.fn(),
  v2Server: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => ({ captureCheckIn: h.capture, flush: h.flush }));
vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: h.after,
}));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: (signal?: AbortSignal, options?: { retry?: boolean }) => {
    h.admin(signal, options);
    if (process.env.VERCEL_ENV === "production") return {
      rpc: (name: string, args: unknown) => name === "claim_workbook_start_alerts" ? h.claimStarts(args) : h.claimAlerts(),
    };
    if (!(h.real && signal && options?.retry === false)) return null;
    return createClient<Database>("https://fixture.invalid", "synthetic-key", {
      auth: { persistSession: false }, db: { retry: false },
      global: { fetch: (_input, init) => {
        h.stalledRequest();
        const stop = AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]);
        return new Promise<Response>((_, reject) => stop.addEventListener("abort", () => reject(stop.reason), { once: true }));
      } },
    });
  },
}));
vi.mock("@/lib/next-book-planner", () => ({
  nextBookPlanner: () => h.real ? { plan: async () => ({ ok: false, reason: "unused" }) } : null,
  nextBookWiring: (planner: unknown) => planner ? { planner, testOnly: true } : null,
  NEXT_BOOK_REAL_FAMILIES: false,
}));
vi.mock("@/lib/next-book-step-server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/next-book-step-server")>();
  return { createNextBookStepServer: (env: Parameters<typeof real.createNextBookStepServer>[0]) => h.real ? real.createNextBookStepServer(env) : h.create(env) };
});
vi.mock("@/lib/email-resend", () => ({ resendTransport: h.send }));
vi.mock("@/lib/workbook-v2-publish/make-book-server", () => ({ v2NextBookServer: (env: unknown) => h.v2Server(env) }));
import { POST } from "./route";

const post = (query = "", auth: string | null = "Bearer cron") =>
  POST(new Request(`https://unicalearning.com/api/next-book-prepare${query}`, { method: "POST", headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "cron");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", "");
  vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "families");
  vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "");
  h.real = false;
  h.stalledRequest.mockReset();
  h.claimAlerts.mockReset().mockResolvedValue({ data: [], error: null });
  h.claimStarts.mockReset().mockResolvedValue({ data: { state: "unchanged", count: 0, oldest_minutes: 0, missed: false }, error: null });
});
afterEach(() => { setProductObserver(null); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("the next-book cron route", () => {
  it("refuses a request without the secret, and does not run without one configured", async () => {
    expect((await post("", null)).status).toBe(401);
    expect((await post("", "Bearer wrong")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await post()).status).toBe(503);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.admin).not.toHaveBeenCalled();
  });

  it("?dry=1 answers before any client or step is made, and writes nothing", async () => {
    vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "families");
    const res = await post("?dry=1");
    expect(await res.json()).toEqual({ ok: true, dry: true });
    expect(h.create).not.toHaveBeenCalled();
    expect(h.run).not.toHaveBeenCalled();
    expect(h.admin).not.toHaveBeenCalled();
  });

  it("with the secret runs the step with its switch and a 55-second budget, and sends no email", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 9, 18) });
    vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "test-only");
    vi.stubEnv("WORKBOOK_SCAN_TEST_PARENT_IDS", "00000000-0000-4000-8000-000000000001");
    const answer = { status: "ran", due: 1, prepared: 1, skipped: 0, errors: 0, outOfTime: false, timedOut: false, readFailed: false, outcomes: { queued: 1 } };
    h.run.mockResolvedValue(answer);
    h.create.mockReturnValue({ run: h.run });
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ...answer });
    expect(h.create).toHaveBeenCalledWith({ NEXT_BOOK_PREPARE_ENABLED: "test-only", WORKBOOK_SCAN_TEST_PARENT_IDS: "00000000-0000-4000-8000-000000000001" });
    expect(h.run.mock.calls[0][0].endAt).toBe(Date.UTC(2026, 10, 9, 18) + 55_000);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("answers off when the switch is off, and hides a stopped step's details", async () => {
    vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "");
    h.create.mockReturnValue(null);
    expect(await (await post()).json()).toEqual({ ok: true, status: "off" });
    expect(h.create).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "families");
    h.create.mockReturnValue({ run: async () => { throw new Error("private family diagnostic"); } });
    const res = await post();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("private family diagnostic");
  });

  it("runs the v1 step first and then the day-7 v2 phase when its switch is on, inside the step's budget, and answers counts only", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 9, 18) });
    const order: string[] = [];
    const answer = { status: "ran", due: 0, prepared: 0, skipped: 0, errors: 0, outOfTime: false, timedOut: false, readFailed: false, outcomes: {} };
    h.create.mockReturnValue({ run: h.run.mockImplementation(async () => { order.push("v1"); return answer; }) });
    const make = vi.fn(async () => { order.push("v2 book"); return { status: "published", requestKey: "v2-next:x", workbookIds: ["private-book"], notice: "none" }; });
    const due = async () => { order.push("v2 claims"); return [{ claimId: "c", workbookId: "w", parentId: "p", childId: "private-child", claimedAt: "t" }]; };
    h.v2Server.mockReturnValue({ claims: { due }, make });
    expect(await (await post()).json()).toEqual({ ok: true, ...answer });
    expect(h.v2Server).not.toHaveBeenCalled();
    vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
    order.length = 0;
    const body = await (await post()).json();
    expect(body).toEqual({ ok: true, ...answer, v2: { status: "ran", due: 1, built: 1, outOfTime: false, readFailed: false, outcomes: { published: 1 } } });
    expect(order).toEqual(["v1", "v2 claims", "v2 book"]);
    expect(make).toHaveBeenCalledWith("private-child", { sourceWorkbookId: "w" });
    expect(h.create).toHaveBeenLastCalledWith(expect.objectContaining({ WORKBOOK_V2_NEXT_BOOK: "test-only" }));
    expect(h.run.mock.calls.at(-1)![0].endAt).toBe(Date.UTC(2026, 10, 9, 18) + 55_000);
    expect(JSON.stringify(body)).not.toMatch(/private/);
  });

  it("gives the v1 step its whole budget: a slow v1 step leaves the v2 phase out of time, and a stopped v1 step still lets it run", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 9, 18) });
    vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
    const answer = { status: "ran", due: 3, prepared: 3, skipped: 0, errors: 0, outOfTime: false, timedOut: false, readFailed: false, outcomes: { queued: 3 } };
    h.create.mockReturnValue({ run: h.run.mockImplementation(async () => { vi.setSystemTime(Date.now() + 15_000); return answer; }) });
    const due = vi.fn(async () => []);
    const make = vi.fn();
    h.v2Server.mockReturnValue({ claims: { due }, make });
    expect(await (await post()).json()).toEqual({ ok: true, ...answer, v2: { status: "ran", due: 0, built: 0, outOfTime: true, readFailed: false, outcomes: {} } });
    expect(due).not.toHaveBeenCalled();
    expect(make).not.toHaveBeenCalled();
    h.create.mockReturnValue({ run: async () => { throw new Error("private family diagnostic"); } });
    const res = await post();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("private");
    expect(due).toHaveBeenCalledTimes(1);
  });

  it("reports a failed claim read of the v2 phase with its step only, and the v1 step still runs", async () => {
    const seen: unknown[] = [];
    setProductObserver((event) => { seen.push(event); });
    vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
    h.create.mockReturnValue(null);
    h.v2Server.mockReturnValue({ claims: { due: async () => { throw new Error("private read"); } }, make: vi.fn() });
    expect(await (await post()).json()).toMatchObject({ ok: true, status: "off", v2: { readFailed: true } });
    expect(seen).toEqual([{ code: "workbook.v2_book_failed", attributes: { step: "claims" } }]);
  });

  it.each<[string, () => void, boolean, unknown]>([
    ["the v2 server cannot be made", () => { h.v2Server.mockReturnValue(null); }, false, { status: "off" }],
    ["making the v2 server throws", () => { h.v2Server.mockImplementation(() => { throw new Error("private import"); }); }, false, { status: "failed" }],
    ["a v2 book throws after the server was made", () => {
      h.v2Server.mockReturnValue({ claims: { due: async () => [{ claimId: "c", workbookId: "w", parentId: "p", childId: "private-child", claimedAt: "t" }] },
        make: async () => { throw new Error("private book"); } });
    }, true, { status: "failed" }],
  ])("when %s, reports a stopped phase with its step only, and the v1 step runs and skips test families only with a v2 server", async (_, arrange, skips, v2) => {
    const seen: { code: string; attributes: unknown }[] = [];
    setProductObserver((event) => { seen.push(event); });
    vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
    const answer = { status: "ran", due: 0, prepared: 0, skipped: 0, errors: 0, outOfTime: false, timedOut: false, readFailed: false, outcomes: {} };
    h.create.mockReturnValue({ run: h.run.mockResolvedValue(answer) });
    arrange();
    const res = await post();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, ...answer, v2 });
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0].WORKBOOK_V2_NEXT_BOOK).toBe(skips ? "test-only" : undefined);
    const failed = (v2 as { status: string }).status === "failed";
    expect(seen.filter((e) => e.code === "workbook.v2_book_failed")).toEqual(failed ? [{ code: "workbook.v2_book_failed", attributes: { step: "phase" } }] : []);
    expect(JSON.stringify(body)).not.toMatch(/private/);
  });

  it("answers before its 60-second limit when the real step's candidate read stalls, with no request sent again", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.UTC(2026, 10, 9, 18) });
    h.real = true;
    vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "families");
    const started = Date.now();
    const entered = Promise.withResolvers<void>();
    h.stalledRequest.mockImplementationOnce(entered.resolve);
    let answeredAt = 0;
    const answer = post().then(async (res) => { answeredAt = Date.now(); return res.json(); });
    await Promise.race([entered.promise, answer]);
    expect(h.stalledRequest).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await answer).toMatchObject({ ok: true, status: "ran", timedOut: true, prepared: 0 });
    expect(answeredAt - started).toBeLessThan(55_000);
    expect(h.stalledRequest).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.stalledRequest).toHaveBeenCalledTimes(1);
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("workbook job alerts on the cron route", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_BOOK_PREPARE_ENABLED", "");
    vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", "https://hooks.slack.com/services/test/alerts/example");
    h.create.mockReturnValue(null);
  });

  const finishRequest = async () => {
    for (const [i, [work]] of h.after.mock.calls.entries()) {
      if (h.after.mock.results[i].type === "return") await work();
    }
  };

  const checks = () => h.capture.mock.calls.filter(([event]) => event.monitorSlug === "workbook-alert-checks");
  const statuses = () => checks().map(([event]) => event.status);

  it("reports success only after both alert reads finish, even when the route already returned 200", async () => {
    const pending = Promise.withResolvers<unknown>();
    h.claimStarts.mockReturnValueOnce(pending.promise);
    expect((await post()).status).toBe(200);
    expect(statuses()).toEqual(["in_progress"]);
    expect(checks()[0][1]).toEqual({
      schedule: { type: "crontab", value: "*/15 * * * *" }, timezone: "Etc/UTC",
      checkinMargin: 5, maxRuntime: 2, failureIssueThreshold: 3, recoveryThreshold: 1,
    });
    const finishing = finishRequest();
    await vi.waitFor(() => expect(h.claimAlerts).toHaveBeenCalledOnce());
    expect(statuses()).toEqual(["in_progress"]);
    pending.resolve({ data: { state: "unchanged", count: 0, oldest_minutes: 0, missed: false }, error: null });
    await finishing;
    expect(statuses()).toEqual(["in_progress", "ok"]);
    expect(checks()[1][0]).toMatchObject({ checkInId: "workbook-alert-checks-id" });
    expect(h.flush.mock.invocationCallOrder.at(-1)).toBeGreaterThan(h.capture.mock.invocationCallOrder.at(-1)!);
  });

  it("never confirms a skipped or unscheduled production check", async () => {
    await post("", null);
    await post("?dry=1");
    vi.stubEnv("VERCEL_ENV", "preview");
    await post();
    expect(statuses()).toEqual([]);
    vi.stubEnv("VERCEL_ENV", "production");
    h.after.mockImplementationOnce(() => { throw Error("cannot schedule"); });
    setProductObserver(vi.fn());
    expect((await post()).status).toBe(200);
    expect(statuses()).toEqual(["in_progress", "error"]);
    vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", "");
    await post();
    await finishRequest();
    expect(statuses()).toEqual(["in_progress", "error", "in_progress", "error"]);
    expect(h.admin).not.toHaveBeenCalled();
  });

  it("rejects a malformed job count, then records the next successful check", async () => {
    const observe = vi.fn();
    setProductObserver(observe);
    h.claimAlerts.mockResolvedValueOnce({ data: [
      { reason: "failed", job_count: "PRIVATE" }, { reason: "waiting", job_count: 1 },
    ], error: null });
    for (let i = 0; i < 2; i++) {
      await post();
      await finishRequest();
      h.after.mockClear();
    }
    expect(statuses()).toEqual(["in_progress", "error", "in_progress", "ok"]);
    expect(observe.mock.calls).toEqual([
      [{ code: "workbook.job_waiting", attributes: { count: 1 } }],
      [{ code: "workbook.alert_check_failed", attributes: {} }],
    ]);
    expect(JSON.stringify(checks())).not.toContain("PRIVATE");
  });

  it("alerts on a stalled start and recovery after the request, even with preparation off", async () => {
    vi.stubEnv("REPORT_V2_ENABLED", "on");
    const observe = vi.fn();
    setProductObserver(observe);
    for (const [state, count, oldest_minutes, missed] of [
      ["opened", 2, 60, true], ["unchanged", 2, 60, false], ["recovered", 0, 0, false],
    ]) {
      h.claimStarts.mockResolvedValueOnce({ data: { state, count, oldest_minutes, missed, name: "PRIVATE" }, error: null });
      expect(await (await post()).json()).toEqual({ ok: true, status: "off" });
      await finishRequest();
      h.after.mockClear();
    }
    expect(h.claimStarts).toHaveBeenCalledWith({ p_report_enabled: true });
    expect(observe.mock.calls).toEqual([
      [{ code: "workbook.start_check_missed", attributes: {} }],
      [{ code: "workbook.start_stalled", attributes: { count: 2, oldestMinutes: 60 } }],
      [{ code: "workbook.start_recovered", attributes: {} }],
    ]);
  });

  it.each([
    { data: null, error: { message: "PRIVATE" } },
    { data: { state: "opened", count: 0, oldest_minutes: 0, missed: false }, error: null },
    { data: { state: "recovered", count: 3, oldest_minutes: 15, missed: false }, error: null },
    { data: { state: ["opened"], count: 1, oldest_minutes: 60, missed: false }, error: null },
  ])("reports a failed start check without hiding other job alerts", async reply => {
    const observe = vi.fn();
    setProductObserver(observe);
    h.claimStarts.mockResolvedValueOnce(reply);
    h.claimAlerts.mockResolvedValueOnce({ data: [{ reason: "waiting", job_count: 1 }], error: null });
    expect((await post()).status).toBe(200);
    await finishRequest();
    expect(observe.mock.calls.flat()).toEqual(expect.arrayContaining([
      { code: "workbook.start_check_failed", attributes: {} },
      { code: "workbook.job_waiting", attributes: { count: 1 } },
    ]));
    expect(observe).toHaveBeenCalledTimes(2);
    expect(statuses()).toEqual(["in_progress", "error"]);
  });

  it("reports only the new job counts even when next-book preparation is off", async () => {
    const observe = vi.fn();
    setProductObserver(observe);
    h.claimAlerts.mockResolvedValueOnce({ data: [
      { reason: "failed", job_count: 2 },
      { reason: "stalled", job_count: 1 },
      { reason: "waiting", job_count: 3 },
    ], error: null }).mockResolvedValueOnce({ data: [], error: null });
    expect(await (await post()).json()).toEqual({ ok: true, status: "off" });
    await finishRequest();
    h.after.mockClear();
    await post();
    await finishRequest();
    expect(h.claimAlerts).toHaveBeenCalledTimes(2);
    expect(observe.mock.calls).toEqual([
      [{ code: "workbook.job_failed", attributes: { count: 2 } }],
      [{ code: "workbook.job_stalled", attributes: { count: 1 } }],
      [{ code: "workbook.job_waiting", attributes: { count: 3 } }],
    ]);
  });

  it("keeps test accounts apart from real families with the same job problem", async () => {
    const observe = vi.fn();
    setProductObserver(observe);
    h.claimAlerts.mockResolvedValueOnce({ data: [
      { reason: "failed", job_count: 2, test: false },
      { reason: "failed", job_count: 1, test: true },
    ], error: null });
    await post();
    await finishRequest();
    expect(observe.mock.calls).toEqual([
      [{ code: "workbook.job_failed", attributes: { count: 2 } }],
      [{ code: "workbook.job_failed", attributes: { count: 1, kind: "admin_test" } }],
    ]);
  });

  it("does not claim alerts for an unauthorized or dry request, a preview, or an invalid webhook", async () => {
    await post("", null);
    await post("?dry=1");
    vi.stubEnv("VERCEL_ENV", "preview");
    await post();
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", "https://example.test/services/test/alerts/example");
    await post();
    await finishRequest();
    expect(h.claimAlerts).not.toHaveBeenCalled();
    expect(h.claimStarts).not.toHaveBeenCalled();
  });

  it("reports a check failure without sending database details or changing the cron response", async () => {
    const observe = vi.fn();
    setProductObserver(observe);
    h.claimAlerts.mockResolvedValueOnce({ error: { message: "private error" }, data: null });
    expect(await (await post()).json()).toEqual({ ok: true, status: "off" });
    await finishRequest();
    expect(observe.mock.calls).toEqual([[{ code: "workbook.alert_check_failed", attributes: {} }]]);
    expect(statuses()).toEqual(["in_progress", "error"]);
  });
});

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.posix.join("src", spec.slice(2)) : spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : null;
  if (!base) return null;
  return [`${base}.ts`, `${base}.tsx`, path.posix.join(base, "index.ts"), base].find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
}
function reached(start: string): Set<string> {
  const seen = new Set([start]), queue = [start];
  while (queue.length) {
    const file = queue.shift()!;
    const source = readFileSync(file, "utf8");
    const specs = [
      ...[...source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\s+from\s+)?["']([^"']+)["']/g)].filter((m) => !m[1]).map((m) => m[2]),
      ...[...source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]),
    ];
    for (const spec of specs) {
      const to = resolve(file, spec);
      if (to && !seen.has(to)) { seen.add(to); queue.push(to); }
    }
  }
  return seen;
}

it("imports no email delivery module, directly or through any module it imports, and is no sender", () => {
  const files = reached("src/app/api/next-book-prepare/route.ts");
  expect(files.has("src/lib/next-book-step.ts")).toBe(true);
  for (const delivery of ["src/lib/email-delivery.ts", "src/lib/email-resend.ts", "src/lib/workbook-email-server.ts"]) expect(files.has(delivery), delivery).toBe(false);
  expect([...files].filter((f) => /\bfetch\(\s*["'`]https:\/\/api\.resend\.com/.test(readFileSync(f, "utf8")))).toEqual([]);
});

describe("the daily note about a child placed below the levels sold", () => {
  const ran = (outcomes: Record<string, number>) => ({ status: "ran", due: 1, prepared: 0, skipped: 1, errors: 0, outOfTime: false, timedOut: false, readFailed: false, outcomes });
  async function alerts(at: number, outcomes: Record<string, number>) {
    vi.useFakeTimers({ toFake: ["Date"], now: at });
    const seen: unknown[] = [];
    setProductObserver((event) => { seen.push(event); });
    h.run.mockResolvedValue(ran(outcomes));
    h.create.mockReturnValue({ run: h.run });
    expect((await post()).status).toBe(200);
    return seen.filter((event) => (event as { code: string }).code === "workbook.v2_book_failed");
  }
  const lower = { "refused:placed-lower": 1 };
  it("goes out once a day, with no child or family in it", async () => {
    expect(await alerts(Date.UTC(2026, 11, 18, 16, 3), lower)).toEqual([{ code: "workbook.v2_book_failed", attributes: { step: "level" } }]);
    for (const [hour, minute] of [[15, 59], [16, 15], [16, 45], [17, 0], [4, 3]]) expect(await alerts(Date.UTC(2026, 11, 18, hour, minute), lower), `${hour}:${minute}`).toEqual([]);
  });
  it("does not go out when no child was left out for it", async () => {
    expect(await alerts(Date.UTC(2026, 11, 18, 16, 3), { queued: 1 })).toEqual([]);
  });
});

describe("the daily note about a first v2 book stopped by its start check", () => {
  async function alerts(at: number, reason: string) {
    vi.useFakeTimers({ toFake: ["Date"], now: at });
    vi.stubEnv("WORKBOOK_V2_NEXT_BOOK", "test-only");
    const seen: unknown[] = [];
    setProductObserver((event) => { seen.push(event); });
    h.run.mockResolvedValue({ status: "ran", due: 0, prepared: 0, skipped: 0, errors: 0, outOfTime: false, timedOut: false, readFailed: false, outcomes: {} });
    h.create.mockReturnValue({ run: h.run });
    const due = async () => [{ claimId: "c", workbookId: "w", parentId: "p", childId: "private-child", claimedAt: "t" }];
    h.v2Server.mockReturnValue({ claims: { due }, make: async () => ({ status: "refused", reason, problems: ["private words"] }) });
    expect((await post()).status).toBe(200);
    return seen.filter((event) => (event as { code: string }).code === "workbook.v2_book_failed");
  }
  it.each(["newer-start", "newer-clear", "level-not-open"])("%s goes out once a day, with the step only", async (reason) => {
    expect(await alerts(Date.UTC(2026, 11, 18, 16, 3), reason)).toEqual([{ code: "workbook.v2_book_failed", attributes: { step: "start" } }]);
    for (const [hour, minute] of [[15, 59], [16, 15], [17, 0]]) expect(await alerts(Date.UTC(2026, 11, 18, hour, minute), reason), `${hour}:${minute}`).toEqual([]);
  });
  it("does not go out for another refusal", async () => {
    expect(await alerts(Date.UTC(2026, 11, 18, 16, 3), "newer-book")).toEqual([]);
  });
});
