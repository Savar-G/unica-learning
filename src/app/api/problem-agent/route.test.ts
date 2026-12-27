import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), keyDigest: "" }));
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
f.keyDigest = sha("k3y");
vi.mock("server-only", () => ({}));
vi.mock("@/lib/problem-agent", () => ({ AGENT_KEY_SHA256: f.keyDigest, agentList: f.list, saveFindings: f.save, weeklyText: (note: string) => `weekly ${note}` }));
const { GET, POST } = await import("./route");

const id = "11111111-1111-4111-8111-111111111111", url = "https://unica.test/api/problem-agent";
const readAt = "2026-12-27T13:00:00.000Z";
const webhook = "https://hooks.slack.com/services/TEXAMPLE/BEXAMPLE/synthetic-secret";
const send = vi.fn<typeof fetch>();
const post = (body: unknown, authorization = "Bearer k3y") => POST(new Request(url, { method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body) }));
const get = (authorization = "Bearer k3y") => GET(new Request(url, { headers: { authorization } }));
beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("SLACK_PRODUCT_ALERTS_WEBHOOK_URL", webhook);
  vi.stubGlobal("fetch", send.mockReset().mockResolvedValue(new Response("ok")));
  vi.spyOn(console, "error").mockImplementation(() => {});
  f.list.mockReset().mockResolvedValue({ look: [id], problems: [] }); f.save.mockReset().mockResolvedValue(true);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("refuses a caller without the key, also one that sends its fingerprint", async () => {
  expect((await get("Bearer wrong")).status).toBe(401);
  expect((await post({ id, readAt, cause: "C" }, "Bearer nop")).status).toBe(401);
  expect((await get(`Bearer ${sha("k3y")}`)).status).toBe(401);
  expect((await get("")).status).toBe(401);
  expect(f.list).not.toHaveBeenCalled(); expect(f.save).not.toHaveBeenCalled();
});

it("gives the list and saves what was found", async () => {
  expect(await (await get()).json()).toEqual({ ok: true, look: [id], problems: [] });
  const fixUrl = "https://github.com/Savar-G/unica-learning/pull/12";
  expect((await post({ id, readAt, affects: " Parents ", cause: "C", fix: "", fixUrl })).status).toBe(200);
  expect(f.save).toHaveBeenCalledWith(id, { affects: "Parents", cause: "C", fix: null, fixUrl }, readAt, expect.anything());
  f.save.mockResolvedValue(false);
  expect((await post({ id, readAt, cause: "C" })).status).toBe(409);
});

it("refuses anything outside the findings", async () => {
  for (const body of [null, true, "text", [], {}, { id: "x", readAt, cause: "C" }, { id, readAt }, { id, cause: "C" }, { id, readAt: "soon", cause: "C" }, { id, readAt, cause: "C", status: "fixed" }, { id, readAt, cause: "C", fixUrl: "https://evil.test/pull/1" }, { weekly: "W", id }, { weekly: " " }])
    expect((await post(body)).status).toBe(400);
  expect(f.save).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
});

it("sends the weekly note from the real site only", async () => {
  expect(await (await post({ weekly: "W" })).json()).toEqual({ ok: true, sent: true });
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).text).toBe("weekly W");
  vi.stubEnv("VERCEL_ENV", "preview");
  expect(await (await post({ weekly: "W" })).json()).toEqual({ ok: true, sent: false });
  expect(send).toHaveBeenCalledOnce();
});

it("reports a failure without its details", async () => {
  f.list.mockRejectedValue(new Error(webhook)); f.save.mockRejectedValue(new Error(webhook)); send.mockRejectedValue(new Error(webhook));
  for (const response of [await get(), await post({ id, readAt, cause: "C" }), await post({ weekly: "W" })]) expect(response.status).toBe(502);
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("synthetic-secret");
});
