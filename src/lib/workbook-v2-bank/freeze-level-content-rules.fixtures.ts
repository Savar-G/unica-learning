import { quickRenderer, type Rec, levelOf } from "./freeze-contract.fixtures";
import { expect } from "vitest";
import { contentRulesFor } from "@/lib/workbook-v2/checks/content-rules";
import { freezeLevel } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { readSnapshot } from "./snapshot-read";
import type { BankStore } from "./types";

export async function checkContentRules(store: BankStore, tag: string, contentRules: "source-content-v1" | undefined) {
  const draft = fullLevelDraft(tag);
  if (contentRules) (draft.level as Rec).contentRules = contentRules;
  const levelId = levelOf(draft);
  expect(await importDraft(draft, store)).toMatchObject({ ok: true });
  await approveAll(store, levelId);
  expect((await store.readLevel(levelId)).level?.config).toMatchObject({ draft: contentRules ? { contentRules } : {} });
  const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  const whole = await readSnapshot(store, frozen.snapshotId);
  if (!whole.ok) throw new Error(whole.problem);
  expect((whole.snapshot.level as Rec).contentRules).toBe(contentRules);
  expect(contentRulesFor(whole.snapshot.level as Rec)).toBe(contentRules);
  expect(Object.hasOwn(whole.snapshot.level as Rec, "contentRules")).toBe(contentRules !== undefined);
}
