import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ admin: true as boolean, calls: [] as { parentId: string; on: boolean }[], fail: false, answer: "saved" }));
vi.mock("@/lib/admin-store", () => ({
  adminSession: async () => (h.admin ? { userId: "00000000-0000-4000-8000-0000000000ad", email: "admin@example.com" } : null),
}));
vi.mock("@/lib/admin-free-month", () => ({
  setFreeMonth: async (_a: unknown, parentId: string, on: boolean) => {
    if (h.fail) throw new Error("database down");
    h.calls.push({ parentId, on });
    return h.answer;
  },
}));

import { POST } from "./route";

const FAMILY = "00000000-0000-4000-8000-0000000000F1";
const send = (body: unknown, o: { origin?: string; type?: string; id?: string } = {}) => POST(new Request(`https://unicalearning.com/api/admin/parents/${o.id ?? FAMILY}/free-month`, {
  method: "POST", headers: { origin: o.origin ?? "https://unicalearning.com", "content-type": o.type ?? "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
}), { params: Promise.resolve({ id: o.id ?? FAMILY }) } as never);

beforeEach(() => { h.admin = true; h.calls = []; h.fail = false; h.answer = "saved"; vi.spyOn(console, "error").mockImplementation(() => {}); });

it("gives the free month and takes it back, with the id in lower case", async () => {
  const on = await send({ on: true });
  expect(on.status).toBe(200);
  expect(await on.json()).toEqual({ ok: true, on: true });
  expect((await send({ on: false })).status).toBe(200);
  expect(h.calls).toEqual([{ parentId: FAMILY.toLowerCase(), on: true }, { parentId: FAMILY.toLowerCase(), on: false }]);
});

it("is a 404 for anyone who is not an admin, and changes nothing", async () => {
  h.admin = false;
  expect((await send({ on: true })).status).toBe(404);
  expect(h.calls).toEqual([]);
});

it("refuses another origin, another content type, a bad id and a body without a boolean", async () => {
  expect((await send({ on: true }, { origin: "https://evil.example" })).status).toBe(403);
  expect((await send({ on: true }, { type: "text/plain" })).status).toBe(415);
  expect((await send({ on: true }, { id: "not-a-family" })).status).toBe(404);
  expect((await send({ on: "yes" })).status).toBe(400);
  expect((await send({})).status).toBe(400);
  expect((await send("{")).status).toBe(400);
  expect((await send({ on: true, family: "other" })).status).toBe(400);
  expect(h.calls).toEqual([]);
});

it.each(["plan_started", "promised"])("answers 409 with the reason when the change is refused: %s", async (reason) => {
  h.answer = reason;
  const res = await send({ on: false });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ ok: false, error: reason });
});

it("is a 404 for a family that is not there", async () => {
  h.answer = "not_found";
  expect((await send({ on: true })).status).toBe(404);
});

it("answers 503 when the database refuses the change", async () => {
  h.fail = true;
  const res = await send({ on: true });
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false });
});
