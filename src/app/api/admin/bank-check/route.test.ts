import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
const fake = vi.hoisted(() => ({ admin: true as boolean, store: null as unknown as MemoryBankStore | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-store", () => ({ adminSession: async () => fake.admin ? { db: "admin-db", userId: "u-1", email: "reviewer@example.invalid" } : null }));
vi.mock("@/lib/workbook-v2-bank/server", () => ({ bankServerStore: () => fake.store }));
vi.mock("@/lib/workbook-v2-bank/admin-renderer", async () => {
  const { fakeRenderer } = await import("@/lib/workbook-v2/testing/fake-renderer");
  return { bankRenderer: async () => fakeRenderer() };
});
vi.mock("@/lib/workbook-v2-bank/freeze-level", async (load) => {
  const real = await load<typeof import("@/lib/workbook-v2-bank/freeze-level")>();
  return { ...real, freezeLevel: vi.fn(real.freezeLevel) };
});
import { freezeLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { synthDraft } from "@/lib/workbook-v2-bank/store.fixtures";
import { POST } from "./route";

const post = (body: unknown, origin = "https://test.invalid") =>
  new Request("https://test.invalid/api/admin/bank-check", { method: "POST", headers: { origin, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const LEVEL = "synth-test-rt";
const SHEET = "rt-column-multiplication-1";

beforeEach(async () => {
  vi.mocked(freezeLevel).mockClear();
  fake.admin = true;
  fake.store = memoryBankStore();
  const imported = await importDraft(synthDraft("rt"), fake.store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
});

describe("POST /api/admin/bank-check", () => {
  it("answers 404 to a non-admin, 403 to another origin and 400 to a bad body", async () => {
    fake.admin = false;
    expect((await POST(post({ action: "freeze", levelId: LEVEL }))).status).toBe(404);
    fake.admin = true;
    expect((await POST(post({ action: "freeze", levelId: LEVEL }, "https://other.invalid"))).status).toBe(403);
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post({ action: "check", levelId: LEVEL, sheets: ["rt-story-problems-1", SHEET] }))).status).toBe(400);
    expect(freezeLevel).not.toHaveBeenCalled();
  });

  it("answers 503 without the bank and 404 for an unknown level", async () => {
    fake.store = null;
    expect((await POST(post({ action: "check", levelId: LEVEL, sheets: null }))).status).toBe(503);
    fake.store = memoryBankStore();
    expect((await POST(post({ action: "check", levelId: LEVEL, sheets: null }))).status).toBe(404);
  });

  it("runs the level step and a drawn step of one sheet", async () => {
    const level = await (await POST(post({ action: "check", levelId: LEVEL, sheets: null }))).json();
    expect(level).toMatchObject({ ok: true, drawnSheets: 0, problems: ["The level has 1 topic and a full level has 20.", 'Topic "topic-20" has 3 sheets and a topic of a full level has 10.'] });
    expect(level.capacity).toHaveLength(3);
    const sheet = await (await POST(post({ action: "check", levelId: LEVEL, sheets: [SHEET] }))).json();
    expect(sheet).toMatchObject({ ok: true, problems: [], drawnSheets: 1, capacity: [{ sheet: SHEET }] });
  }, 60_000);

  it("freezes with freezeLevel, as the signed-in admin, and says why it refused", async () => {
    const refused = await POST(post({ action: "freeze", levelId: LEVEL }));
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems).toContain(`Sheet "${SHEET}" (revision 1) is not approved.`);
    expect(freezeLevel).toHaveBeenCalledWith(fake.store, LEVEL, expect.objectContaining({ frozenBy: "reviewer@example.invalid" }));
    expect(await fake.store!.readSnapshots(LEVEL)).toEqual([]);

    vi.mocked(freezeLevel).mockResolvedValueOnce({ ok: true, snapshotId: "s", version: 1, name: `${LEVEL}-v1`, hash: "h", manifestHash: "m", snapshot: {}, capacity: [], warnings: ["w"], test: [] });
    expect(await (await POST(post({ action: "freeze", levelId: LEVEL }))).json()).toEqual({ ok: true, version: 1, capacity: [], warnings: ["w"] });
  });
});
