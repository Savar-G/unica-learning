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
import { copyToken } from "@/lib/workbook-v2-bank/bank-check";
import { freezeLevel, type FreezeLevelOptions } from "@/lib/workbook-v2-bank/freeze-level";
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
const copyVersion = async () => String(copyToken(await fake.store!.readLevel(LEVEL)));
const freezeBody = async (version: number, copy?: string, levelName = "3") => ({ action: "freeze", levelId: LEVEL, levelName, copyVersion: copy ?? await copyVersion(), version });
/** Version 1 as a freeze saves it, with the content hash `hash`, by `by`. */
const saveVersion1 = (by: string, hash: string) => {
  const meta: SnapshotMeta = { id: "snap-1", level_id: LEVEL, version: 1, name: `${LEVEL}-v1`, content_hash: hash, manifest_hash: "m", min_engine_version: "1", item_count: 1, frozen_by: by, frozen_at: "2026-12-05T00:00:00Z" };
  fake.store!.tables.snapshots.set(meta.id, meta);
};
/**
 * A freeze that writes content with the hash `sent` and loses its answer. With `saved`, version 1 is in the bank with that
 * hash by `by` when the route reads again (this request's save, or another request's); without it, the save has not
 * committed yet.
 */
const loseAnswer = (sent: string | null, saved?: { by: string; hash: string }) => async (_store: unknown, _levelId: string, options: FreezeLevelOptions) => {
  if (sent !== null) options.onWrite?.(sent);
  if (saved) saveVersion1(saved.by, saved.hash);
  throw new Error("the connection closed before the answer");
};
const ME = "reviewer@example.invalid";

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
    expect((await POST(post(await freezeBody(1)))).status).toBe(404);
    fake.admin = true;
    expect((await POST(post(await freezeBody(1), "https://other.invalid"))).status).toBe(403);
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post({ action: "freeze", levelId: LEVEL, levelName: "3", copyVersion: await copyVersion() }))).status).toBe(400);
    expect((await POST(post({ action: "freeze", levelId: LEVEL, levelName: "3", version: 1 }))).status).toBe(400);
    expect((await POST(post({ action: "freeze", levelId: LEVEL, copyVersion: await copyVersion(), version: 1 }))).status).toBe(400);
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

  it("fails a step after a direct edit of the level row that leaves its version as it was", async () => {
    const read = await copyVersion();
    const level = fake.store!.tables.levels.get(LEVEL)!;
    const version = level.version;
    level.row.default_region = level.row.default_region === null ? "ca" : null;
    expect(level.version).toBe(version);
    const stale = await POST(post({ action: "check", levelId: LEVEL, copyVersion: read, sheets: null }));
    expect(stale.status).toBe(409);
  });

  it("refuses, before it draws, a freeze from a page that read another working copy", async () => {
    const pageRead = await copyVersion();
    const rows = await fake.store!.readLevel(LEVEL);
    const written = await fake.store!.writeLevel({
      expected: rows.version, level: rows.level!, topics: [{ ...rows.topics[0], title: "A new title" }], sheets: [], questions: [], scenarios: [], regionPacks: [],
    });
    expect(written.ok).toBe(true);
    expect((await POST(post({ action: "check", levelId: LEVEL, copyVersion: pageRead, sheets: null }))).status).toBe(409);
    const readReviews = vi.spyOn(fake.store!, "readReviews");
    const refused = await POST(post(await freezeBody(1, pageRead)));
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems).toEqual(["The level changed since the page read it, so this freeze would save content that was not checked. Reload the page, run the check again, and then freeze."]);
    expect(readReviews).not.toHaveBeenCalled();
    expect(await fake.store!.readSnapshots(LEVEL)).toEqual([]);
  });

  it("refuses, before it draws, a freeze of another level than the one the admin confirmed", async () => {
    fake.store!.tables.levels.get(LEVEL)!.row.display_name = "4";
    const readReviews = vi.spyOn(fake.store!, "readReviews");
    const refused = await POST(post(await freezeBody(1, undefined, "3")));
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems).toEqual(["You confirmed a freeze of Level 3, and this level is Level 4 now. Reload the page, check the level again, and then freeze."]);
    expect(readReviews).not.toHaveBeenCalled();
    expect(await fake.store!.readSnapshots(LEVEL)).toEqual([]);
  });

  it("freezes with freezeLevel, as the signed-in admin, and says why it refused", async () => {
    const copy = await copyVersion();
    const refused = await POST(post(await freezeBody(1, copy)));
    expect(refused.status).toBe(422);
    expect((await refused.json()).problems).toContain(`Sheet "${SHEET}" (revision 1) is not approved.`);
    expect(freezeLevel).toHaveBeenCalledWith(fake.store, LEVEL, expect.objectContaining({ frozenBy: ME, expectedVersion: 1, expectedCopy: copy }));
    expect(await fake.store!.readSnapshots(LEVEL)).toEqual([]);

    vi.mocked(freezeLevel).mockResolvedValueOnce({ ok: true, snapshotId: "s", version: 1, name: `${LEVEL}-v1`, hash: "h", manifestHash: "m", snapshot: {}, capacity: [], warnings: ["w"], test: [] });
    expect(await (await POST(post(await freezeBody(1)))).json()).toEqual({ ok: true, version: 1, capacity: [], warnings: ["w"] });
  });

  it("tells the truth when the save committed and its answer was lost, and a retry saves no second version", async () => {
    vi.mocked(freezeLevel).mockImplementationOnce(loseAnswer("mine", { by: ME, hash: "mine" }));
    const lost = await POST(post(await freezeBody(1)));
    expect(lost.status).toBe(200);
    expect(await lost.json()).toEqual({ ok: true, version: 1, recovered: true });

    const retry = await POST(post(await freezeBody(1)));
    expect(retry.status).toBe(422);
    expect((await retry.json()).problems).toEqual(["The next version of this level is 2, not version 1: version 1 is frozen already. Reload the page before you freeze again."]);
    expect((await fake.store!.readSnapshots(LEVEL)).map((s) => s.version)).toEqual([1]);
  });

  it("never says a version was not saved: a save can commit after the read", async () => {
    vi.mocked(freezeLevel).mockImplementationOnce(loseAnswer("mine"));
    const stopped = await POST(post(await freezeBody(1)));
    expect(stopped.status).toBe(503);
    expect((await stopped.json()).error).toBe("The freeze stopped before it ended, and the bank does not show version 1 now. The save is not confirmed: it can still end. Reload the page to see the frozen versions before you try again.");
    // The write commits after the answer; the reloaded page shows it, and a retry saves no second version.
    saveVersion1(ME, "mine");
    expect((await fake.store!.readSnapshots(LEVEL)).map((s) => s.version)).toEqual([1]);
    expect((await POST(post(await freezeBody(1)))).status).toBe(422);
  });

  it("says the save ended only when the saved version holds the content that this request wrote", async () => {
    vi.mocked(freezeLevel).mockImplementationOnce(loseAnswer("mine", { by: ME, hash: "another request" }));
    const sameAdmin = await POST(post(await freezeBody(1)));
    expect(sameAdmin.status).toBe(409);
    expect((await sameAdmin.json()).error).toContain("saved by another freeze");
    fake.store!.tables.snapshots.clear();


    vi.mocked(freezeLevel).mockImplementationOnce(loseAnswer("mine", { by: "other@example.invalid", hash: "mine" }));
    const otherAdmin = await POST(post(await freezeBody(1)));
    expect(otherAdmin.status).toBe(409);
    expect((await otherAdmin.json()).error).toContain("saved by another freeze (other@example.invalid)");

    vi.mocked(freezeLevel).mockImplementationOnce(loseAnswer("mine"));
    vi.spyOn(fake.store!, "readSnapshots").mockRejectedValueOnce(new Error("no answer"));
    const unknown = await POST(post(await freezeBody(2)));
    expect(unknown.status).toBe(503);
    expect((await unknown.json()).error).toBe("The freeze stopped before it ended, and the bank could not be read to see if version 2 was saved. Reload the page to see the frozen versions before you try again.");
  });

  it("says plainly that nothing was saved when the freeze stopped before its write", async () => {
    vi.spyOn(fake.store!, "readReviews").mockRejectedValueOnce(new Error("no answer"));
    const stopped = await POST(post(await freezeBody(1)));
    expect(stopped.status).toBe(503);
    expect((await stopped.json()).error).toBe("The freeze stopped before it saved anything, so nothing was saved. Try again.");
    expect(await fake.store!.readSnapshots(LEVEL)).toEqual([]);
  });

  it("never says recovered for a request that did not write, even when another request saved the same content", async () => {
    vi.mocked(freezeLevel).mockImplementationOnce(loseAnswer(null, { by: ME, hash: "same" }));
    const neverWrote = await POST(post(await freezeBody(1)));
    expect(neverWrote.status).toBe(409);
    expect(await neverWrote.json()).toEqual({ ok: false, error: `This freeze stopped before it saved anything. The level was already frozen as version 1 by another request (${ME}). Reload the page.` });
  });
});
