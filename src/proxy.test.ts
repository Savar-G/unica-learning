import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

const family = vi.hoisted(() => ({ at: "2026-12-07T20:00:00Z", reads: 0, unavailable: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => null }));
vi.mock("@/lib/scan-pages-access", () => ({ scanPagesAccess: async () => false }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: async () => family.unavailable
      ? { data: null, error: { name: "AuthRetryableFetchError" } }
      : { data: { claims: { sub: "synthetic-parent" } }, error: null } },
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => {
      family.reads++;
      return { data: { created_at: family.at }, error: null };
    } }) }) }),
  }),
}));

const request = (path: string, method = "GET") => new NextRequest(`https://example.invalid${path}`, { method });
afterEach(() => { family.unavailable = false; vi.unstubAllEnvs(); });

it("sends stale account and placement links to signup confirmation, and stops legacy assessment APIs", async () => {
  vi.stubEnv("SIGNUP_PAUSE_FROM", family.at);
  for (const path of ["/account", "/account/goals", "/account/start/sam?via=link", "/account/test/sam", "/start/test", "/start/resume?attempt=synthetic"]) {
    expect((await proxy(request(path))).headers.get("location")).toBe("https://example.invalid/signup/thanks");
  }
  for (const [method, path] of [
    ["POST", "/api/account/assessments"], ["GET", "/api/account/assessments/attempt"],
    ["POST", "/api/account/assessments/attempt/answers"], ["POST", "/api/account/assessments/attempt/finish"],
  ]) {
    expect((await proxy(request(path, method))).status).toBe(403);
  }

  for (const path of ["/start", "/account/report/existing-report", "/account/plan", "/api/account/finish", "/api/account/card-update/return"]) {
    expect((await proxy(request(path))).headers.get("x-middleware-next")).toBe("1");
  }
});

it("keeps existing families' assessment access and performs no cohort read with the switch off", async () => {
  vi.stubEnv("SIGNUP_PAUSE_FROM", "2026-12-07T20:00:01Z");
  expect((await proxy(request("/account/start/sam"))).headers.get("x-middleware-next")).toBe("1");
  vi.stubEnv("SIGNUP_PAUSE_FROM", "");
  const before = family.reads;
  expect((await proxy(request("/api/account/assessments", "POST"))).headers.get("x-middleware-next")).toBe("1");
  expect(family.reads).toBe(before);
});

it("refuses a direct legacy assessment when the session could not be checked during the pause", async () => {
  vi.stubEnv("SIGNUP_PAUSE_FROM", family.at);
  family.unavailable = true;
  expect((await proxy(request("/api/account/assessments", "POST"))).status).toBe(503);
});
