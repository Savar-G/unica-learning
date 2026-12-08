import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const { monitor, recover, rpc } = vi.hoisted(() => ({
  monitor: vi.fn(),
  recover: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/sentry-cron", () => ({ monitored: (_name: string, run: unknown) => run }));
vi.mock("@/lib/product-monitoring", () => ({ monitorProduct: monitor }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => ({ rpc }) }));
vi.mock("@/lib/scan-send", () => ({ sendDuePhotos: async () => [] }));
vi.mock("@/lib/scan-marking-server", () => ({
  RECOVERY_DB_LIMIT_MS: 170_000,
  recoverScanMarking: recover,
  scanMarkingServerReadiness: () => ({ mode: process.env.SCAN_MARKING_ENABLED }),
}));

const run = () => POST(new Request("https://example.test/api/scan-marking", {
  method: "POST",
  headers: { authorization: "Bearer synthetic" },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "synthetic");
  vi.stubEnv("SCAN_MARKING_ENABLED", "families");
});
afterEach(() => vi.unstubAllEnvs());

it.each(["saved", "cancelled", "transport failure"])("returns the answer result when the time-log sweep is %s", async (outcome) => {
  const order: string[] = [];
  recover.mockImplementation(async () => {
    await Promise.resolve();
    order.push("answers");
    return { status: "processed", results: ["finished"] };
  });
  rpc.mockImplementation(async () => {
    order.push("time log");
    if (outcome === "transport failure") throw Error("synthetic loss of connection");
    return outcome === "cancelled" ? { error: { code: "57014" } } : { data: 1, error: null };
  });

  const response = await run();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "processed", results: ["finished"], dueSent: 0 });
  expect(order).toEqual(["answers", "time log"]);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("recover_scan_time_logs");
  if (outcome === "saved") expect(monitor).not.toHaveBeenCalled();
  else expect(monitor).toHaveBeenCalledExactlyOnceWith("scan.recovery_failed", { step: "recovery" });
});

it("skips both recovery calls when marking is off", async () => {
  vi.stubEnv("SCAN_MARKING_ENABLED", "off");
  expect(await (await run()).json()).toEqual({ status: "off", dueSent: 0 });
  expect(recover).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
