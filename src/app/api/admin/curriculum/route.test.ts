import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

// The route's clock is fixed per test (only Date is faked): each write's time is set, never read from the wall clock.
const T0 = "2026-11-30T10:00:00.000Z";
const at = (iso: string) => vi.setSystemTime(new Date(iso));
afterEach(() => vi.useRealTimers());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(T0);
  const { store, state } = memoryCurriculumStore({ names: { "u-savar": "Savar", "u-cedric": "Cedric", "u-luis": "Luis" } });
  Object.assign(fake, { admin: true, service: true, userId: "u-savar", fail: false, store, state });
});

describe("POST /api/admin/curriculum", () => {
  it("answers 404 to a non-admin and 403 to another origin, before any write", async () => {
    fake.admin = false;
    expect((await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null }))).status).toBe(404);
    fake.admin = true;
    expect((await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null }, "https://other.invalid"))).status).toBe(403);
    expect(fake.state.signoffs).toEqual([]);
  });

  it.each([
    "not json", { action: "toggle-topic", level: "4", topic: 1, approved: true }, { action: "toggle-topic", level: "3", topic: 0, approved: true },
    { action: "toggle-missing-sheet", level: "3", sheetCode: "102a", sent: true }, { action: "toggle-level", level: "3" }, "x".repeat(3000),
    { action: "approve-all-topics", level: "3", expectedUpdatedAt: null, approved: false }, { action: "approve-all-topics", level: "3" },
    { action: "toggle-topic", level: "3", topic: 1, approved: true, note: { x: 1 } }, { action: "toggle-missing-sheet", level: "3", sheetCode: "151a", sent: true, note: "n" },
  ])("answers 400 to %j", async (body) => {
    const r = await POST(post(body));
    expect(r.status).toBe(400);
    expect((await r.json()).ok).toBe(false);
  });

  it("records a topic approval for the signed-in founder", async () => {
    const r = await POST(post({ action: "toggle-topic", level: "3", topic: 6, approved: true, founder: "savar", expectedUpdatedAt: null }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, founder: "savar", name: "Savar", saved: 1, updatedAt: T0 });
    expect(fake.state.signoffs).toEqual([expect.objectContaining({ level: "3", scope: "topic", topic_number: 6, founder: "savar", approved: true, updated_by_email: "u-savar@example.invalid" })]);
  });

  it("answers 403 when an admin who is not a founder signs, or a founder signs as the other", async () => {
    fake.userId = "u-luis";
    const r = await POST(post({ action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: null }));
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe("Only Savar or Cedric can record founder approval.");
    fake.userId = "u-cedric";
    expect((await POST(post({ action: "toggle-topic", level: "3", topic: 1, approved: true, founder: "savar", expectedUpdatedAt: null }))).status).toBe(403);
    fake.userId = "u-unknown";
    expect((await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null }))).status).toBe(403);
    expect(fake.state.signoffs).toEqual([]);
  });

  it("approves all 20 topics, and records the level sign-off and the prior-review skip, as the signed-in founder", async () => {
    fake.userId = "u-cedric";
    expect(await (await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null }))).json()).toMatchObject({ ok: true, founder: "cedric", saved: 20 });
    expect((await POST(post({ action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: null }))).status).toBe(200);
    expect((await POST(post({ action: "toggle-prior-skip", level: "3", approved: true, expectedUpdatedAt: null }))).status).toBe(200);
    const rows = fake.state.signoffs as { scope: string; founder: string }[];
    expect(rows).toHaveLength(22);
    expect(rows.every((s) => s.founder === "cedric")).toBe(true);
    expect(rows.filter((s) => s.scope !== "topic").map((s) => s.scope).sort()).toEqual(["level", "prior_review_skip"]);
  });

  it("lets any admin mark a missing opening sheet sent, and back", async () => {
    fake.userId = "u-luis";
    expect(await (await POST(post({ action: "toggle-missing-sheet", level: "3", sheetCode: "151a", sent: true }))).json()).toEqual({ ok: true, sheetCode: "151a", status: "sent" });
    expect((await POST(post({ action: "toggle-missing-sheet", level: "3", sheetCode: "151a", sent: false }))).status).toBe(200);
    expect(fake.state.sheets).toEqual([expect.objectContaining({ level: "3", sheet_code: "151a", status: "needed", updated_by_email: "u-luis@example.invalid" })]);
  });

  it("answers 409 to Approve all from a tab that has not seen a later withdrawal, and writes nothing", async () => {
    const seen = await POST(post({ action: "toggle-topic", level: "3", topic: 4, approved: true, expectedUpdatedAt: null }));
    const stamp: string = (await seen.json()).updatedAt;
    expect(stamp).toBe(T0);
    // Another tab withdraws topic 4 a minute later.
    at("2026-11-30T10:01:00.000Z");
    expect((await POST(post({ action: "toggle-topic", level: "3", topic: 4, approved: false, expectedUpdatedAt: stamp }))).status).toBe(200);
    const before = JSON.stringify(fake.state.signoffs);
    const stale = await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: stamp }));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ ok: false, reason: "Approvals changed in another tab. Refresh the page and try again." });
    // A single toggle from the old page is refused the same way.
    expect((await POST(post({ action: "toggle-topic", level: "3", topic: 4, approved: true, expectedUpdatedAt: stamp }))).status).toBe(409);
    expect(JSON.stringify(fake.state.signoffs)).toBe(before);
    // With the time it now sees, the page approves all.
    const latest = (fake.state.signoffs as { updated_at: string }[])[0].updated_at;
    expect((await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: latest }))).status).toBe(200);
    expect(fake.state.signoffs).toHaveLength(20);
  });

  it("answers 409 to a stale Approve all after a delayed write whose clock read earlier", async () => {
    // Tab A approves topic 2 at 10:05: the latest time it sees.
    at("2026-11-30T10:05:00.000Z");
    const a: string = (await (await POST(post({ action: "toggle-topic", level: "3", topic: 2, approved: true, expectedUpdatedAt: null }))).json()).updatedAt;
    // A slow request from tab B, whose clock read 10:02, lands after it and withdraws topic 9.
    at("2026-11-30T10:02:00.000Z");
    const late = await (await POST(post({ action: "toggle-topic", level: "3", topic: 9, approved: false, expectedUpdatedAt: null }))).json();
    expect(Date.parse(late.updatedAt)).toBeGreaterThan(Date.parse(a));
    // Tab A's Approve all, sent with 10:05, is refused: topic 9's withdrawal stands.
    at("2026-11-30T10:06:00.000Z");
    expect((await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: a }))).status).toBe(409);
    expect((fake.state.signoffs as { topic_number: number; approved: boolean }[]).find((s) => s.topic_number === 9)?.approved).toBe(false);
  });

  it("keeps a founder's note on a single sign-off", async () => {
    const action = { action: "toggle-prior-skip", level: "3", approved: true, note: "Topics 1 to 5 are review.", expectedUpdatedAt: null };
    expect((await POST(post(action))).status).toBe(403);
    expect(fake.state.signoffs).toEqual([]);
    fake.userId = "u-cedric";
    expect((await POST(post(action))).status).toBe(200);
    expect(fake.state.signoffs).toEqual([expect.objectContaining({ founder: "cedric", scope: "prior_review_skip", note: action.note })]);
  });

  it("answers 503 without the service key or when the save fails", async () => {
    fake.service = false;
    expect((await POST(post({ action: "approve-all-topics", level: "3", expectedUpdatedAt: null }))).status).toBe(503);
    fake.service = true;
    fake.fail = true;
    expect((await POST(post({ action: "toggle-missing-sheet", level: "3", sheetCode: "151a", sent: true }))).status).toBe(503);
    expect((await POST(post({ action: "toggle-level", level: "3", approved: true, expectedUpdatedAt: null }))).status).toBe(503);
  });
});
