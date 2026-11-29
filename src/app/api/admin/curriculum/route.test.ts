import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CurriculumStore } from "@/lib/admin-curriculum-store";
const fake = vi.hoisted(() => ({
  admin: true as boolean, service: true as boolean, userId: "u-savar", fail: false,
  store: null as unknown as CurriculumStore, state: null as unknown as { signoffs: unknown[]; sheets: unknown[] },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => fake.admin ? { db: "admin-db", userId: fake.userId, email: `${fake.userId}@example.invalid` } : null }));
vi.mock("@/lib/supabase-auth", () => ({ adminClient: () => fake.service ? "service-db" : null }));
vi.mock("@/lib/admin-curriculum-store", async (load) => ({ ...(await load<typeof import("@/lib/admin-curriculum-store")>()),
  supabaseCurriculumStore: () => fake.fail ? { ...fake.store, saveSignoffs: async () => { throw Error("db"); }, saveSheet: async () => { throw Error("db"); } } : fake.store }));
import { memoryCurriculumStore } from "@/lib/admin-curriculum-store";
import { POST } from "./route";

const post = (body: unknown, origin = "https://test.invalid") =>
  new Request("https://test.invalid/api/admin/curriculum", { method: "POST", headers: { origin, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  const { store, state } = memoryCurriculumStore({ names: { "u-savar": "Savar", "u-cedric": "Cedric", "u-luis": "Luis" } });
  Object.assign(fake, { admin: true, service: true, userId: "u-savar", fail: false, store, state });
});

describe("POST /api/admin/curriculum", () => {
  it("answers 404 to a non-admin and 403 to another origin, before any write", async () => {
    fake.admin = false;
    expect((await POST(post({ action: "approve-all-topics", level: "3" }))).status).toBe(404);
    fake.admin = true;
    expect((await POST(post({ action: "approve-all-topics", level: "3" }, "https://other.invalid"))).status).toBe(403);
    expect(fake.state.signoffs).toEqual([]);
  });

  it.each([
    "not json", { action: "toggle-topic", level: "4", topic: 1, approved: true }, { action: "toggle-topic", level: "3", topic: 0, approved: true },
    { action: "toggle-missing-sheet", level: "3", sheetCode: "102a", sent: true }, { action: "toggle-level", level: "3" }, "x".repeat(3000),
  ])("answers 400 to %j", async (body) => {
    const r = await POST(post(body));
    expect(r.status).toBe(400);
    expect((await r.json()).ok).toBe(false);
  });

  it("records a topic approval for the signed-in founder", async () => {
    const r = await POST(post({ action: "toggle-topic", level: "3", topic: 6, approved: true, founder: "savar" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, founder: "savar", name: "Savar", saved: 1 });
    expect(fake.state.signoffs).toEqual([expect.objectContaining({ level: "3", scope: "topic", topic_number: 6, founder: "savar", approved: true, updated_by_email: "u-savar@example.invalid" })]);
  });

  it("answers 403 when an admin who is not a founder signs, or a founder signs as the other", async () => {
    fake.userId = "u-luis";
    const r = await POST(post({ action: "toggle-level", level: "3", approved: true }));
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe("Only Savar or Cedric can record founder approval.");
    fake.userId = "u-cedric";
    expect((await POST(post({ action: "toggle-topic", level: "3", topic: 1, approved: true, founder: "savar" }))).status).toBe(403);
    fake.userId = "u-unknown";
    expect((await POST(post({ action: "approve-all-topics", level: "3" }))).status).toBe(403);
    expect(fake.state.signoffs).toEqual([]);
  });

  it("approves all 20 topics, and records the level sign-off and the prior-review skip, as the signed-in founder", async () => {
    fake.userId = "u-cedric";
    expect(await (await POST(post({ action: "approve-all-topics", level: "3" }))).json()).toMatchObject({ ok: true, founder: "cedric", saved: 20 });
    expect((await POST(post({ action: "toggle-level", level: "3", approved: true }))).status).toBe(200);
    expect((await POST(post({ action: "toggle-prior-skip", level: "3", approved: true }))).status).toBe(200);
    const rows = fake.state.signoffs as { scope: string; founder: string }[];
    expect(rows).toHaveLength(22);
    expect(rows.every((s) => s.founder === "cedric")).toBe(true);
    expect(rows.filter((s) => s.scope !== "topic").map((s) => s.scope).sort()).toEqual(["level", "prior_review_skip"]);
  });

  it("lets any admin mark a missing opening sheet sent, and back", async () => {
    fake.userId = "u-luis";
    expect(await (await POST(post({ action: "toggle-missing-sheet", level: "3", sheetCode: "101a", sent: true }))).json()).toEqual({ ok: true, sheetCode: "101a", status: "sent" });
    expect((await POST(post({ action: "toggle-missing-sheet", level: "3", sheetCode: "101a", sent: false }))).status).toBe(200);
    expect(fake.state.sheets).toEqual([expect.objectContaining({ level: "3", sheet_code: "101a", status: "needed", updated_by_email: "u-luis@example.invalid" })]);
  });

  it("answers 503 without the service key or when the save fails", async () => {
    fake.service = false;
    expect((await POST(post({ action: "approve-all-topics", level: "3" }))).status).toBe(503);
    fake.service = true;
    fake.fail = true;
    expect((await POST(post({ action: "toggle-missing-sheet", level: "3", sheetCode: "101a", sent: true }))).status).toBe(503);
    expect((await POST(post({ action: "toggle-level", level: "3", approved: true }))).status).toBe(503);
  });
});
