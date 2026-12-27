import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureCheckIn: () => "id", flush: async () => true }));
vi.mock("@/lib/problems-server", () => ({ openProblems: f.open }));
const { GET } = await import("./route");

const webhook = "https://hooks.slack.com/services/TEXAMPLE/BEXAMPLE/synthetic-secret";
const send = vi.fn<typeof fetch>();
const call = (authorization = "Bearer s3cret") => GET(new Request("https://unica.test/api/problem-summary", { headers: { authorization } }));
beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret"); vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", webhook);
  vi.stubGlobal("fetch", send.mockReset().mockResolvedValue(new Response("ok")));
  vi.spyOn(console, "error").mockImplementation(() => {});
  f.open.mockReset().mockResolvedValue([{ title: "Photo checks are failing", status: "new", seen: 2, source: "app", owner: null, firstSeen: new Date().toISOString() }]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("posts the open problems once", async () => {
  expect(await (await call()).json()).toEqual({ ok: true, sent: true });
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).text).toContain("Photo checks are failing");
});

it("stays quiet when nothing is open, and outside the real site", async () => {
  f.open.mockResolvedValue([]);
  expect(await (await call()).json()).toEqual({ ok: true, sent: false });
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await (await call()).json()).toEqual({ ok: true, sent: false });
  expect(f.open).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
});

it("refuses a caller without the secret", async () => {
  expect((await call("Bearer wrong!")).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await call()).status).toBe(503);
  expect(send).not.toHaveBeenCalled();
});

it("reports a failed read or a refused message, without the webhook", async () => {
  send.mockResolvedValue(new Response("no", { status: 500 }));
  expect((await call()).status).toBe(502);
  f.open.mockRejectedValue(new Error(webhook));
  expect((await call()).status).toBe(502);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("synthetic-secret");
});
