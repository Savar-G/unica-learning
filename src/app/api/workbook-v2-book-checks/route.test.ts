import { homedir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { projectAssets } from "@/lib/workbook-v2/render/typst";
import { vercelAssets } from "@/lib/workbook-v2/render/vercel";
import { RenderError } from "@/lib/workbook-v2/renderer";

const typst = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@/lib/workbook-v2/render/typst", async (original) => ({ ...(await original<typeof import("@/lib/workbook-v2/render/typst")>()), openRenderer: typst.open }));
import { POST } from "./route";

const call = (body: string, authorization: string | null = "Bearer test-secret") =>
  POST(new Request("https://unica.test/api/workbook-v2-book-checks", { method: "POST", headers: authorization ? { authorization } : {}, body }));
const FAKE = JSON.stringify({ renderer: "fake" });

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "test-secret");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "preview");
  typst.open.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("answers 503 with no secret, and 401 for a missing or wrong header, before it draws", async () => {
  vi.stubEnv("CRON_SECRET", "");
  expect((await call(FAKE)).status).toBe(503);
  vi.stubEnv("CRON_SECRET", "test-secret");
  expect((await call(FAKE, null)).status).toBe(401);
  expect((await call(FAKE, "Bearer test-secre")).status).toBe(401);
  expect((await call(FAKE, "Bearer test-secretx")).status).toBe(401);
  expect(typst.open).not.toHaveBeenCalled();
});

it("is off in production unless the switch is on", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  expect((await call(FAKE)).status).toBe(404);
  vi.stubEnv("WORKBOOK_V2_TEST_PUBLISH", "on");
  expect((await call(FAKE)).status).toBe(200);
}, 60_000);

it.each([
  ["no JSON", "not json"],
  ["a list", "[]"],
  ["an unknown renderer", JSON.stringify({ renderer: "chromium" })],
  ["an unknown field", JSON.stringify({ renderer: "fake", sheets: 2 })],
])("answers 400 for %s", async (_case, body) => {
  expect((await call(body)).status).toBe(400);
  expect(typst.open).not.toHaveBeenCalled();
});

it("checks the 120-page book and answers with the time of each check, which add up to the total", async () => {
  const res = await call(FAKE);
  expect(res.status).toBe(200);
  const record = await res.json();
  expect(record).toMatchObject({ ok: true, renderer: "fake", totalPages: 120, interiorPages: 116, findings: 0, problems: [] });
  expect(record.itemCount).toBeGreaterThan(1000);
  const { sourceMs, layoutMs, levelMs } = record.checks;
  for (const ms of [sourceMs, layoutMs, levelMs, record.totalMs, record.drawMs]) expect(Number.isInteger(ms) && ms >= 0).toBe(true);
  expect(record.totalMs).toBe(sourceMs + layoutMs + levelMs);
  expect(record.underBudget).toBe(true);
  expect(typst.open).not.toHaveBeenCalled();
}, 60_000);

it("answers 413 for a body of more than 1,024 bytes, before it draws", async () => {
  expect((await call(JSON.stringify({ renderer: "fake", pad: "x".repeat(2000) }))).status).toBe(413);
  expect((await call(JSON.stringify({ renderer: "fake", pad: "x".repeat(900) }))).status).toBe(400);
  expect(typst.open).not.toHaveBeenCalled();
});

it("draws with the pinned Typst by default, and answers 500 when it cannot draw", async () => {
  typst.open.mockRejectedValue(new RenderError("Typst is not installed"));
  const res = await call("");
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "The book could not be drawn.", detail: "Typst is not installed" });
  expect(typst.open).toHaveBeenCalledTimes(1);
  expect(typst.open).toHaveBeenCalledWith(vercelAssets(process.cwd()));
});

it("resolves the local Typst target outside Vercel before opening the renderer", async () => {
  vi.stubEnv("VERCEL", undefined);
  typst.open.mockRejectedValue(new RenderError("Local Typst is not installed"));
  const res = await call("");
  expect(res.status).toBe(500);
  if (process.platform === "win32") {
    expect(await res.json()).toEqual({ error: "The book could not be drawn.", detail: `The workbook engine has no pinned Typst for win32 ${process.arch}.` });
    expect(typst.open).not.toHaveBeenCalled();
    return;
  }
  expect(await res.json()).toEqual({ error: "The book could not be drawn.", detail: "Local Typst is not installed" });
  expect(typst.open).toHaveBeenCalledTimes(1);
  expect(typst.open).toHaveBeenCalledWith(projectAssets(process.cwd(), homedir(), process.platform, process.arch));
});

it("checks one book at a time", async () => {
  let release = () => {};
  typst.open.mockReturnValue(new Promise((_resolve, reject) => { release = () => reject(new RenderError("stopped")); }));
  const first = call("");
  try {
    await vi.waitFor(() => expect(typst.open).toHaveBeenCalledTimes(1));
    const busy = await call(FAKE);
    expect(busy.status).toBe(429);
    expect(busy.headers.get("Retry-After")).toBe("30");
  } finally {
    release();
  }
  expect((await first).status).toBe(500);
  typst.open.mockRejectedValue(new RenderError("stopped"));
  expect((await call("")).status).toBe(500);
  expect(typst.open).toHaveBeenCalledTimes(2);
});
