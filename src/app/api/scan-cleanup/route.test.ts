import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ later: [] as (() => Promise<void>)[], recover: vi.fn(), clean: vi.fn(), monitor: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => { f.later.push(task); } }));
vi.mock("@/lib/sentry-cron", () => ({ monitored: (_name: string, run: unknown) => run }));
vi.mock("@/lib/product-monitoring", async (actual) => ({ ...await actual<typeof import("@/lib/product-monitoring")>(), monitorProduct: f.monitor }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/scan-photo-server", () => ({ cleanupScanPhotos: f.clean, scanJson: (data: unknown, status = 200) => Response.json(data, { status }) }));
vi.mock("@/lib/scan-recovery", () => ({ recoverRefusedScans: f.recover }));
import { POST } from "./route";

const run = (secret: string) => POST(new Request("https://example.test/api/scan-cleanup", { method: "POST", headers: { authorization: `Bearer ${secret}` } }));

beforeEach(() => {
  vi.resetAllMocks();
  f.later.length = 0;
  vi.stubEnv("CRON_SECRET", "synthetic");
});
afterEach(() => vi.unstubAllEnvs());

it("recovers refused scans after the scheduled cleanup, even when the cleanup fails", async () => {
  f.clean.mockResolvedValueOnce(3).mockRejectedValueOnce(new Error("storage"));
  expect(await (await run("synthetic")).json()).toEqual({ removed: 3 });
  expect((await run("synthetic")).status).toBe(503);
  expect(f.recover).not.toHaveBeenCalled();
  for (const task of f.later) await task();
  expect(f.recover).toHaveBeenCalledTimes(2);
});

it("schedules nothing for a caller without the secret", async () => {
  expect((await run("wrong")).status).toBe(401);
  expect(f.later).toEqual([]);
  expect(f.clean).not.toHaveBeenCalled();
});
