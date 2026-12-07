import { beforeEach, describe, expect, it, vi } from "vitest";

// An admin marks a card alert resolved (UNI-360): admins only, same origin, JSON, a real id.

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ admin: true, resolved: true, fail: false, ids: [] as string[] }));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => (state.admin ? { db: {}, userId: "u", email: "a@example.com" } : null) }));
vi.mock("@/lib/card-alerts-server", () => ({
  resolveCardAlert: async (_a: unknown, id: string) => {
    state.ids.push(id);
    if (state.fail) throw new Error("down");
    return state.resolved;
  },
}));
const { POST } = await import("./route");

const ID = "7A7A7A7A-1111-4111-8111-111111111111";
const call = (id = ID, headers: Record<string, string> = { origin: "https://unica.test", "content-type": "application/json" }) =>
  POST(new Request(`https://unica.test/api/admin/card-alerts/${id}`, { method: "POST", headers, body: "{}" }), { params: Promise.resolve({ id }) } as never);

beforeEach(() => Object.assign(state, { admin: true, resolved: true, fail: false, ids: [] }));

describe("marking a card alert resolved", () => {
  it("resolves an open alert for an admin", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.ids).toEqual([ID.toLowerCase()]);
  });

  it("says an alert already resolved is resolved, and a failed write is not", async () => {
    state.resolved = false;
    expect((await call()).status).toBe(409);
    state.fail = true;
    expect((await call()).status).toBe(503);
  });

  it("is not there for anyone else, another site, a form post or a bad id", async () => {
    state.admin = false;
    expect((await call()).status).toBe(404);
    state.admin = true;
    expect((await call(ID, { origin: "https://evil.test", "content-type": "application/json" })).status).toBe(403);
    expect((await call(ID, { origin: "https://unica.test", "content-type": "text/plain" })).status).toBe(415);
    expect((await call("nope")).status).toBe(404);
    expect(state.ids).toEqual([]);
  });
});
