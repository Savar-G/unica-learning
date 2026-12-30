import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ send: vi.fn(), admin: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/customer-alerts-server", () => ({ sendCustomerAlerts: h.send }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: h.admin }));
import { POST } from "./route";

const post = (auth: string | null = "Bearer cron") =>
  POST(new Request("https://unica.test/api/customer-alerts", { method: "POST", headers: auth ? { authorization: auth } : {} }));
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "cron"); vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", "https://hooks.slack.com/services/test/alerts/example");
  vi.stubEnv("SLACK_CUSTOMER_ACTIVITY_WEBHOOK_URL", "");
  h.admin.mockReset().mockReturnValue({}); h.send.mockReset().mockResolvedValue({ sent: 2, failed: 0, unknown: 0 });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("refuses a caller without the secret", async () => {
  expect((await post(null)).status).toBe(401);
  expect((await post("Bearer nope")).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await post()).status).toBe(503);
  expect(h.send).not.toHaveBeenCalled();
});

it("claims and sends nothing outside production", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await (await post()).json()).toEqual({ ok: true, status: "off" });
  expect(h.admin).not.toHaveBeenCalled();
});

it("sends the waiting messages and answers with counts", async () => {
  expect(await (await post()).json()).toEqual({ ok: true, sent: 2, failed: 0, unknown: 0 });
  expect(h.send.mock.calls[0][1].activityWebhook).toBeUndefined();
  expect(logged).not.toHaveBeenCalled();
});

it("uses a dedicated activity webhook only when configured and validates both destinations", async () => {
  const activity = "https://hooks.slack.com/services/test/activity/example";
  vi.stubEnv("SLACK_CUSTOMER_ACTIVITY_WEBHOOK_URL", activity);
  await post();
  expect(h.send.mock.calls[0][1].activityWebhook).toEqual(new URL(activity));
  vi.stubEnv("SLACK_CUSTOMER_ACTIVITY_WEBHOOK_URL", "https://example.test/secret");
  await post();
  expect(h.send.mock.calls[1][1].activityWebhook).toBeNull();
});

it("claims nothing without a usable Slack address", async () => {
  vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", "https://example.test/services/x");
  expect((await post()).status).toBe(503);
  expect(h.send).not.toHaveBeenCalled();
});

it("reports a stopped run without private details", async () => {
  h.send.mockRejectedValue(new Error("customer_alerts_claim"));
  const res = await post();
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ ok: false, error: "run_failed" });
});
