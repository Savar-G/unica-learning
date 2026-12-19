import level2 from "../../../docs/workbook-v2-levels/level-2/placement-draft.json";
import { copyToken } from "./bank-check";
import { checkDraft } from "./draft";
import { testOnlyDraft, withOwnPrompts } from "./freeze.fixtures";
import { freezeTestLevel } from "./freeze-level";
import { planImport } from "./import-draft";
import { readLadder, readLadderAtVersions, type PinnedLevel } from "./ladder-reader";
import { memoryBankStore, type MemoryBankStore } from "./memory-store";

async function freezeFixture(store: MemoryBankStore, draft: unknown, expectedVersion: number) {
  const checked = checkDraft(draft);
  if (!checked.ok) throw new Error(checked.problems.join(" "));
  const id = checked.rows.level.id;
  const { write } = planImport(await store.readLevel(id), checked.rows);
  const written = await store.writeLevel(write);
  if (!written.ok) throw new Error(written.problem);
  const expectedCopy = copyToken(await store.readLevel(id));
  if (expectedCopy === null) throw new Error("Expected a staged level");
  const frozen = await freezeTestLevel(store, id, { frozenBy: "Synthetic test", expectedVersion, expectedCopy });
  if (!frozen.ok) throw new Error(frozen.problems.join(" "));
  return frozen;
}

export async function level2E2Bank() {
  const bankStore = { ...memoryBankStore(), snapshotCacheScope: {} };
  const v1 = {
    ...level2,
    topics: level2.topics.map((topic) => ({ ...topic, test: topic.test.filter(({ id }) => !id.startsWith("e2-add-")) })),
  };
  await freezeFixture(bankStore, v1, 1);

  const higher = withOwnPrompts(testOnlyDraft("e2-adjacent"), "Synthetic adjacent level");
  for (const topic of higher.topics as Record<string, unknown>[]) delete topic.buildsOn;
  await freezeFixture(bankStore, higher, 1);

  const ladder = async (versions?: PinnedLevel[]) => {
    const read = versions ? await readLadderAtVersions({ ...bankStore, snapshotCacheScope: undefined }, versions)
      : await readLadder(bankStore, { lower: 2, upper: 3 });
    if (!read.ok) throw new Error(read.problems.join(" "));
    return read;
  };
  const freezeV2 = () => freezeFixture(bankStore, level2, 2);
  return { bankStore, ladder, freezeV2 };
}
