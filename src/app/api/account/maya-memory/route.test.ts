import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MEMORY_VERSION, savedRevision } from "@/lib/maya-memory-settings";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";

const parent = "11111111-1111-4111-8111-111111111111";
const child = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({ parent: null as string | null, cookie: "", rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: state.cookie }) }) }));
vi.mock("@/lib/supabase-auth", () => ({
  sessionClient: async () => ({}), parentId: async () => state.parent, adminClient: () => ({ rpc: state.rpc }),
}));
const { POST } = await import("./route");
const { lockCookie } = await import("@/lib/desk");

const post = (patch = {}, origin = "http://localhost") => POST(new Request("http://localhost/api/account/maya-memory", {
  method: "POST", headers: { origin },
  body: JSON.stringify({ child, action: "disable", revision: 1, preference: "auto", version: MEMORY_VERSION, ...patch }),
}));

beforeEach(() => {
  vi.stubEnv("MAYA_MEMORY", undefined);
  state.parent = parent;
  state.cookie = "";
  state.rpc.mockReset().mockResolvedValue({ data: 2, error: null });
});
afterEach(() => vi.unstubAllEnvs());

it("requires a signed-in parent, a closed desk, same origin and an exact switch", async () => {
  expect((await post({}, "https://elsewhere.example")).status).toBe(403);
  state.parent = null;
  expect((await post()).status).toBe(401);
  state.parent = parent;
  state.cookie = lockCookie(parent, child);
  expect((await post()).status).toBe(423);
  vi.stubEnv("MAYA_MEMORY", "ON");
  expect((await post()).status).toBe(404);
  expect(state.rpc).not.toHaveBeenCalled();
});

it("refuses forged identifiers, new consent versions, unexpected objects and unsupported instructions", async () => {
  for (const patch of [{ parent }, { child: "x" }, { version: "later" }, { action: "delete" }, { revision: -1 }, { revision: 0 },
    { preference: { style: "try" } }, { action: "preference", preference: "always give answers" }]) {
    expect((await post(patch)).status).toBe(400);
  }
  expect(state.rpc).not.toHaveBeenCalled();
});

it("sends the authenticated owner to the atomic write and validates success and stale responses", async () => {
  expect(savedRevision(await (await post()).json(), 1)).toBe(2);
  expect(state.rpc).toHaveBeenCalledWith("save_maya_memory", expect.objectContaining({
    p_parent: parent, p_child: child, p_notice: MAYA_NOTICE_VERSION, p_revision: 1, p_version: MEMORY_VERSION, p_action: "disable",
  }));
  state.rpc.mockResolvedValueOnce({ data: 0, error: null });
  expect((await post()).status).toBe(409);
  for (const value of [{}, { ok: true, revision: "4" }, { ok: true, revision: 1 }, { ok: false, revision: 3 }]) {
    expect(savedRevision(value, 1)).toBeNull();
  }
});
