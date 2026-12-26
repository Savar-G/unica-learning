import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ admin: true, changed: true, fail: false, calls: [] as unknown[] }));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => (state.admin ? { db: {}, userId: "u", email: "a@example.com" } : null) }));
vi.mock("@/lib/problems-server", () => ({
  updateProblem: async (_a: unknown, id: string, action: string) => { state.calls.push([id, action]); if (state.fail) throw new Error("down"); return state.changed; },
  reportProblem: async (_a: unknown, input: unknown) => { state.calls.push(input); if (state.fail) throw new Error("down"); return "new-id"; },
}));
const one = await import("./[id]/route");
const all = await import("./route");

const ID = "7A7A7A7A-1111-4111-8111-111111111111";
const GOOD = { origin: "https://unica.test", "content-type": "application/json" };
const request = (body: unknown, headers: Record<string, string>) => new Request("https://unica.test/api/admin/problems", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const act = (action: unknown, id = ID, headers: Record<string, string> = GOOD) => one.POST(request({ action }, headers), { params: Promise.resolve({ id }) } as never);
const report = (body: unknown, headers: Record<string, string> = GOOD) => all.POST(request(body, headers));

beforeEach(() => Object.assign(state, { admin: true, changed: true, fail: false, calls: [] }));

describe("changing a problem", () => {
  it.each(["take", "release", "fixed", "reopen"])("lets an admin %s it", async (action) => {
    expect((await act(action)).status).toBe(200);
    expect(state.calls).toEqual([[ID.toLowerCase(), action]]);
  });

  it("says so when somebody was first or it did not save", async () => {
    state.changed = false;
    expect((await act("take")).status).toBe(409);
    state.fail = true;
    expect((await act("take")).status).toBe(503);
  });

  it("refuses an unknown action or id", async () => {
    expect((await act("delete")).status).toBe(400);
    expect((await act("take", "nope")).status).toBe(404);
    expect(state.calls).toEqual([]);
  });
});

describe("reporting a problem", () => {
  it("saves trimmed words, with or without a description", async () => {
    const response = await report({ title: "  Print does nothing ", area: "workbooks", what: " " });
    expect(await response.json()).toEqual({ ok: true, id: "new-id" });
    await report({ title: "x".repeat(300), area: "photos", what: "Tapped it" });
    expect(state.calls).toEqual([{ title: "Print does nothing", area: "workbooks", what: null }, { title: "x".repeat(160), area: "photos", what: "Tapped it" }]);
  });

  it("asks for what is missing and never claims a failed save worked", async () => {
    for (const body of [{ title: " ", area: "photos" }, { title: "x", area: "moon" }, { title: 4, area: "photos" }, { title: "x", area: "photos", owner: "u" }, "not json"]) expect((await report(body)).status).toBe(400);
    expect(state.calls).toEqual([]);
    state.fail = true;
    expect((await report({ title: "x", area: "photos" })).status).toBe(503);
  });
});

it("is not there for anyone else, another site or a form post", async () => {
  for (const send of [(h: Record<string, string>) => act("take", ID, h), (h: Record<string, string>) => report({ title: "x", area: "photos" }, h)]) {
    expect((await send({ ...GOOD, origin: "https://evil.test" })).status).toBe(403);
    expect((await send({ ...GOOD, "content-type": "text/plain" })).status).toBe(415);
    state.admin = false;
    expect((await send(GOOD)).status).toBe(404);
    state.admin = true;
  }
  expect(state.calls).toEqual([]);
});
