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
import { editSheet } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { synthDraft } from "@/lib/workbook-v2-bank/store.fixtures";
import type { SnapshotMeta } from "@/lib/workbook-v2-bank/types";
import { POST } from "./route";

const post = (body: unknown, origin = "https://test.invalid") =>
  new Request("https://test.invalid/api/admin/bank-check", { method: "POST", headers: { origin, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const LEVEL = "synth-test-rt";
const SHEET = "rt-column-multiplication-1";
const copyVersion = async () => String((await fake.store!.readLevel(LEVEL)).version);
/** A freeze whose save commits and whose answer is then lost, as a database response lost after the commit. */
const commitThenLose = (by: string) => async () => {
  const meta: SnapshotMeta = { id: "snap-1", level_id: LEVEL, version: 1, name: `${LEVEL}-v1`, content_hash: "h", manifest_hash: "m", min_engine_version: "1", item_count: 1, frozen_by: by, frozen_at: "2026-12-05T00:00:00Z" };
  fake.store!.tables.snapshots.set(meta.id, meta);
  throw new Error("the connection closed before the answer");
};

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
    expect((await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }))).status).toBe(404);
    fake.admin = true;
    expect((await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }, "https://other.invalid"))).status).toBe(403);
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post({ action: "freeze", levelId: LEVEL }))).status).toBe(400);
    expect((await POST(post({ action: "check", levelId: LEVEL, copyVersion: await copyVersion(), sheets: ["rt-story-problems-1", SHEET] }))).status).toBe(400);
    expect(freezeLevel).not.toHaveBeenCalled();
  });

  it("answers 503 without the bank and 404 for an unknown level", async () => {
    fake.store = null;
    expect((await POST(post({ action: "check", levelId: LEVEL, copyVersion: "v1", sheets: null }))).status).toBe(503);
    fake.store = memoryBankStore();
    expect((await POST(post({ action: "check", levelId: LEVEL, copyVersion: "v1", sheets: null }))).status).toBe(404);
  });

  it("runs the level step and a drawn step of one sheet", async () => {
    const level = await (await POST(post({ action: "check", levelId: LEVEL, copyVersion: await copyVersion(), sheets: null }))).json();
    expect(level).toMatchObject({ ok: true, drawnSheets: 0, problems: ["The level has 1 topic and a full level has 20.", 'Topic "topic-20" has 3 sheets and a topic of a full level has 10.'] });
    expect(level.capacity).toHaveLength(3);
    const sheet = await (await POST(post({ action: "check", levelId: LEVEL, copyVersion: await copyVersion(), sheets: [SHEET] }))).json();
    expect(sheet).toMatchObject({ ok: true, problems: [], drawnSheets: 1, capacity: [{ sheet: SHEET }] });
  }, 60_000);

  it("fails a step when the level changed after the check read it, so one check never mixes two versions", async () => {
    const read = await copyVersion();
    expect((await POST(post({ action: "check", levelId: LEVEL, copyVersion: read, sheets: null }))).status).toBe(200);
    await editSheet(fake.store!, LEVEL, SHEET, (content) => { (content.front as Record<string, unknown>).instruction = "Multiply. Start with the ones digit."; });
    const stale = await POST(post({ action: "check", levelId: LEVEL, copyVersion: read, sheets: [SHEET] }));
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toBe("The level changed since the check started. Reload the page and start the check again.");
  });

  it("freezes with freezeLevel, as the signed-in admin, and says why it refused", async () => {
    const refused = await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }));
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems).toContain(`Sheet "${SHEET}" (revision 1) is not approved.`);
    expect(freezeLevel).toHaveBeenCalledWith(fake.store, LEVEL, expect.objectContaining({ frozenBy: "reviewer@example.invalid", expectedVersion: 1 }));
    expect(await fake.store!.readSnapshots(LEVEL)).toEqual([]);

    vi.mocked(freezeLevel).mockResolvedValueOnce({ ok: true, snapshotId: "s", version: 1, name: `${LEVEL}-v1`, hash: "h", manifestHash: "m", snapshot: {}, capacity: [], warnings: ["w"], test: [] });
    expect(await (await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }))).json()).toEqual({ ok: true, version: 1, capacity: [], warnings: ["w"] });
  });

  it("tells the truth when the save committed and its answer was lost, and a retry saves no second version", async () => {
    vi.mocked(freezeLevel).mockImplementationOnce(commitThenLose("reviewer@example.invalid"));
    const lost = await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }));
    expect(lost.status).toBe(200);
    expect(await lost.json()).toEqual({ ok: true, version: 1, recovered: true });

    const retry = await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }));
    expect(retry.status).toBe(422);
    expect((await retry.json()).problems).toEqual(["The next version of this level is 2, not version 1: version 1 is frozen already. Reload the page before you freeze again."]);
    expect((await fake.store!.readSnapshots(LEVEL)).map((s) => s.version)).toEqual([1]);
  });

  it("says a version was not saved only after it reads that the bank does not have it", async () => {
    vi.mocked(freezeLevel).mockRejectedValueOnce(new Error("the connection closed"));
    const stopped = await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }));
    expect(stopped.status).toBe(503);
    expect((await stopped.json()).error).toBe("The freeze stopped before it ended. Version 1 was not saved. Try again.");

    vi.mocked(freezeLevel).mockImplementationOnce(commitThenLose("other@example.invalid"));
    const other = await POST(post({ action: "freeze", levelId: LEVEL, version: 1 }));
    expect(other.status).toBe(409);
    expect((await other.json()).error).toContain("saved by another freeze");

    vi.mocked(freezeLevel).mockRejectedValueOnce(new Error("the connection closed"));
    vi.spyOn(fake.store!, "readSnapshots").mockRejectedValueOnce(new Error("no answer"));
    const unknown = await POST(post({ action: "freeze", levelId: LEVEL, version: 2 }));
    expect(unknown.status).toBe(503);
    expect((await unknown.json()).error).toBe("The freeze stopped before it ended, and the bank could not be read to see if version 2 was saved. Reload the page to see the frozen versions before you try again.");
  });
});
