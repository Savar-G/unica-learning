// UNI-404 keeps the database additive: 20261213193612_bank_freeze_story_dependencies adds bank_freeze_level_v2 for this
// code and leaves bank_freeze_level as it was for the code deployed before it, which still writes every live word
// problem, scenario and region pack and needs each one approved. This code calls only bank_freeze_level_v2 and never falls
// back to bank_freeze_level. The fake PostgREST models both functions with the rules of the memory store; the SQL itself
// is run on PGlite by scripts/bank-freeze-story-dependencies/pglite.mjs.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { quickRenderer, type Rec } from "./freeze-contract.fixtures";
import { approveAll, fullLevelDraft, QUICK_FREEZE } from "./freeze.fixtures";
import { freezeLevel, snapshotName } from "./freeze-level";
import { importDraft } from "./import-draft";
import { liveItems, reviewItem } from "./reviews";
import { sheetInputsOf } from "./sheet-inputs";
import { everyLiveItem, frozenItems, frozenSnapshot, freezeSnapshot, hashOf, manifestHash, snapshotWriteProblem } from "./snapshot-items";
import { fakeBankSupabase } from "./store.fixtures";
import { supabaseBankStore } from "./supabase-store";
import type { BankStore, LevelRows, SnapshotWrite } from "./types";

const FULL_LEVEL_TIMEOUT = 120_000;
const TAG = "rpc404";
const levelId = String((fullLevelDraft(TAG).level as Rec).id);

/** A full snapshot write of the rows, as this code makes it (freezeSnapshot) or as the code from before UNI-404 made it (every live item). */
function writeOf(rows: LevelRows, version: number, client: "current" | "before UNI-404"): SnapshotWrite {
  const name = snapshotName(levelId, version);
  const snapshot = client === "current" ? freezeSnapshot(rows, name) : frozenSnapshot(rows, name);
  const items = client === "current" ? frozenItems(rows, name) : everyLiveItem(rows, name);
  if (!snapshot || !items) throw new Error("no level");
  const write = { levelId, expected: String(rows.version), version, name, frozenBy: "Test admin", minEngineVersion: "test", contentHash: hashOf(snapshot), manifestHash: manifestHash(items), items };
  expect(snapshotWriteProblem(write)).toBeNull();
  return write;
}

/** Approves every live sheet on its pages, with the hash of the pages, as the review page does. */
async function approvePages(store: BankStore): Promise<void> {
  const rows = await store.readLevel(levelId);
  const inputsOf = sheetInputsOf(rows);
  for (const sheet of liveItems(rows).filter((item) => item.kind === "sheet")) {
    const added = await reviewItem(store, {
      level_id: levelId, item_kind: "sheet", item_key: sheet.key, revision: sheet.revision, reviewer: "Test founder", decision: "approved", comment: null,
      inputs_hash: inputsOf(sheet.key), request_key: randomUUID(),
    }, rows);
    if (!added.ok) throw new Error(added.problem);
  }
}

/** A fake database with the full level imported. */
async function imported(missingFreezeV2 = false) {
  const fake = fakeBankSupabase();
  fake.missingFreezeV2 = missingFreezeV2;
  const store = supabaseBankStore(fake.db);
  const done = await importDraft(fullLevelDraft(TAG), store);
  if (!done.ok) throw new Error(done.problems.join("\n"));
  return { fake, store };
}

const rpc = async (fake: ReturnType<typeof fakeBankSupabase>, fn: "bank_freeze_level" | "bank_freeze_level_v2", write: SnapshotWrite) =>
  fake.db.rpc(fn, { p_freeze: JSON.parse(JSON.stringify(write)) });

describe("the freeze functions of the database", () => {
  it("freezes through bank_freeze_level_v2 and never calls bank_freeze_level", async () => {
    const { fake, store } = await imported();
    await approvePages(store);
    const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test founder", checks: QUICK_FREEZE });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(fake.calls.filter((call) => call.includes("/rpc/bank_freeze_level"))).toEqual(["POST /rest/v1/rpc/bank_freeze_level_v2?"]);
  }, FULL_LEVEL_TIMEOUT);

  it("refuses to freeze on a database without bank_freeze_level_v2, and does not fall back to bank_freeze_level", async () => {
    const { fake, store } = await imported(true);
    await approveAll(store, levelId);
    await expect(freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test founder", checks: QUICK_FREEZE }))
      .rejects.toThrow("bank freeze: the database has no bank_freeze_level_v2; apply migration 20261213193612_bank_freeze_story_dependencies");
    expect(fake.calls.filter((call) => call.includes("/rpc/bank_freeze_level"))).toEqual(["POST /rest/v1/rpc/bank_freeze_level_v2?"]);
    expect(await store.readSnapshots(levelId)).toEqual([]);
  }, FULL_LEVEL_TIMEOUT);

  it("keeps bank_freeze_level for the code deployed before UNI-404: every live item approved and written, and refuses the other write", async () => {
    const { fake, store } = await imported();
    await approvePages(store);
    const rows = await store.readLevel(levelId);
    const before = writeOf(rows, 1, "before UNI-404");
    const current = writeOf(rows, 1, "current");

    // Page approvals alone do not approve the word problems for the old rules, and the old function wants every live item.
    const unapproved = await rpc(fake, "bank_freeze_level", before);
    expect(unapproved.error?.code).toBe("PT409");
    expect(unapproved.error?.message).toContain('these items are not approved at their current revision: question "muffin-boxes" (revision 1)');
    // bank_freeze_level_v2 refuses the old write (it holds unused items) and bank_freeze_level the new one.
    expect((await rpc(fake, "bank_freeze_level_v2", before)).error?.message).toContain("the snapshot items do not match the working copy: question/half-of-them");
    await approveAll(store, levelId);
    expect((await rpc(fake, "bank_freeze_level", current)).error?.message).toContain("the snapshot items do not match the working copy: question/half-of-them");

    const old = await rpc(fake, "bank_freeze_level", before);
    expect(old.error).toBeNull();
    expect(old.data).toMatchObject({ version: 1 });
    // And this code freezes the next version through bank_freeze_level_v2 on the same database.
    const next = await rpc(fake, "bank_freeze_level_v2", writeOf(await store.readLevel(levelId), 2, "current"));
    expect(next.error).toBeNull();
    expect(next.data).toMatchObject({ version: 2 });
    const kinds = async (version: number) => {
      const meta = (await store.readSnapshots(levelId)).find((one) => one.version === version)!;
      return (await store.readSnapshotItems(meta.id, [])).filter((item) => item.kind === "question").map((item) => item.key);
    };
    expect(await kinds(1)).toHaveLength(7);
    expect(await kinds(2)).toEqual(["muffin-boxes", "muffins-left"]);
  }, FULL_LEVEL_TIMEOUT);
});
