import { beforeEach, expect, it, vi } from "vitest";

// "Mark printed" and "Mark shipped" (#314), and the typed confirmation before a book drafted for a higher level ships
// to a child since placed lower (UNI-383).
vi.mock("server-only", () => ({}));
const h = vi.hoisted(() => ({ admin: true, lower: vi.fn(), mark: vi.fn() }));
vi.mock("@/lib/lower-placement", async (original) => ({ ...await original<typeof import("@/lib/lower-placement")>(), lowerPlacement: h.lower }));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => (h.admin ? { userId: "admin", email: "admin@example.com" } : null) }));
vi.mock("@/lib/supabase-auth", () => ({
  adminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { child_id: "child-1", levels: [3] }, error: null }) }) }) }) }),
}));
vi.mock("@/lib/workbook-ship-store", () => ({ workbookShipStore: () => ({ mark: h.mark }) }));
import { POST } from "./route";

const BOOK = "00000000-0000-4000-8000-0000000000b2";
const AT = "2026-12-08T18:00:00.000Z";
const mark = (body: unknown) => POST(new Request(`https://unicalearning.com/api/admin/workbooks/${BOOK}/status`, {
  method: "POST", headers: { origin: "https://unicalearning.com", "content-type": "application/json" }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id: BOOK }) } as never);

beforeEach(() => {
  h.admin = true;
  h.lower.mockReset().mockResolvedValue(null);
  h.mark.mockReset().mockResolvedValue({ status: "marked", to: "shipped", at: AT, firstShipped: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("ships a book with no question when the latest finished test is Level 3 or above", async () => {
  const res = await mark({ to: "shipped" });
  expect(await res.json()).toEqual({ ok: true, at: AT, firstShipped: true });
  expect(h.lower.mock.calls[0][1]).toBe("child-1");
});

it("ships nothing to a child placed lower since, until the placed level is typed", async () => {
  h.lower.mockResolvedValue({ levelId: "level-2", levelName: "2", live: false });
  for (const placedLevel of [undefined, "", "Level 3", "yes", true, null]) {
    const res = await mark({ to: "shipped", placedLevel });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, confirmLevel: "Level 2" });
  }
  expect(h.mark).not.toHaveBeenCalled();
  expect((await mark({ to: "shipped", placedLevel: "Level 2" })).status).toBe(200);
  expect(h.mark).toHaveBeenCalledOnce();
});

it("ships nothing when the newest test cannot be read, and nothing for anyone who is not an admin", async () => {
  h.lower.mockRejectedValue(new Error("down"));
  expect((await mark({ to: "shipped", placedLevel: "Level 2" })).status).toBe(503);
  h.admin = false;
  expect((await mark({ to: "shipped" })).status).toBe(404);
  expect(h.mark).not.toHaveBeenCalled();
});
