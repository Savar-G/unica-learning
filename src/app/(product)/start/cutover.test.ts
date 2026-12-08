import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { access, signedIn } = vi.hoisted(() => ({
  access: vi.fn<typeof import("@/lib/assessment-v2-attempt/access-server").assessmentV2Access>(),
  signedIn: vi.fn<() => Promise<string | null>>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-auth", () => ({ parentId: signedIn, sessionClient: async () => ({}) }));
vi.mock("@/lib/assessment-v2-attempt/access-server", () => ({ assessmentV2Access: access }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`REDIRECT ${path}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
import Start from "./page";

const open = (query: Record<string, string> = {}) => Start({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });

beforeEach(() => {
  signedIn.mockReset().mockResolvedValue(null);
  access.mockReset().mockResolvedValue({ open: true, parentId: null });
});
afterEach(() => { vi.unstubAllEnvs(); });

it.each([undefined, "test-only", "off"])("keeps a signed-out visitor on the v1 signup when ASSESSMENT_V2_ENABLED is %s", async (value) => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", value);
  await expect(open()).resolves.toBeTruthy();
  expect(access).not.toHaveBeenCalled();
});

it("sends a signed-out visitor to the v2 test with the visit's tags once ASSESSMENT_V2_ENABLED is on", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  await expect(open({ utm_source: "flyer" })).rejects.toThrow("REDIRECT /start/test?utm_source=flyer");
  expect(access).toHaveBeenCalledOnce();
});

it("keeps the v1 signup when the v2 gate is closed by a signup pause", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  access.mockResolvedValue({ open: false, parentId: null });
  await expect(open()).resolves.toBeTruthy();
});

it("still sends a signed-in parent to their account, never to the guest v2 test", async () => {
  vi.stubEnv("ASSESSMENT_V2_ENABLED", "on");
  signedIn.mockResolvedValue("parent");
  await expect(open()).rejects.toThrow("REDIRECT /account");
  expect(access).not.toHaveBeenCalled();
});
