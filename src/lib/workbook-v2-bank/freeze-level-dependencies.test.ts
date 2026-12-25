import { freezeContract, quickRenderer, type Rec, recs, freshTag, levelOf } from "./freeze-contract.fixtures";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { freezeReadiness } from "./bank-check";
import { freezeLevel } from "./freeze-level";
import { approveAll, fullLevelDraft, QUICK_FREEZE, sheetIdOf, STORY_AT } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { approvalProblems, liveItems, reviewItem } from "./reviews";
import { acceptedInputsOf, legacySnapshotSheetInputs, SHEET_SNAPSHOT_ID, sheetInputsOf } from "./sheet-inputs";
import { frozenSnapshot } from "./snapshot-items";
import { sheetList } from "@/lib/workbook-v2-review/view";
import type { BankStore, ReviewDecision } from "./types";

vi.mock("@/lib/workbook-v2/checks/images", async (original) =>
  (await import("@/lib/workbook-v2/testing/skip-image-checks")).skipImageChecks(original));

const storyId = (tag: string) => sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet);
const secondStoryId = (tag: string) => sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet + 1);

function twoStorySheets(tag: string): Rec {
  const draft = fullLevelDraft(tag);
  const sheets = recs(draft.sheets);
  const story = sheets.find((sheet) => sheet.id === storyId(tag))!;
  const at = sheets.findIndex((sheet) => sheet.id === secondStoryId(tag));
  sheets[at] = { ...structuredClone(story), id: secondStoryId(tag), firstPage: sheets[at].firstPage };
  return draft;
}

function frontQuestionOnly(tag: string): Rec {
  const draft = fullLevelDraft(tag);
  const story = recs(draft.sheets).find((sheet) => sheet.id === storyId(tag))!;
  for (const side of ["front", "back"]) for (const row of recs((story[side] as Rec).rows)) (row.limits as { questions: string[] }).questions = ["muffin-boxes"];
  return draft;
}

const legacyInputsOf = (rows: Parameters<typeof frozenSnapshot>[0]) => legacySnapshotSheetInputs(frozenSnapshot(rows, SHEET_SNAPSHOT_ID)!);

async function decideOnPages(store: BankStore, levelId: string, sheetIds: readonly string[], decision: ReviewDecision = "approved", reviewer = "Test founder", legacy = false): Promise<void> {
  const rows = await store.readLevel(levelId);
  const inputsOf = legacy ? legacyInputsOf(rows) : sheetInputsOf(rows);
  for (const sheetId of sheetIds) {
    const sheet = rows.sheets.find((one) => one.sheet_id === sheetId)!;
    const added = await reviewItem(store, {
      level_id: levelId, item_kind: "sheet", item_key: sheetId, revision: sheet.revision, reviewer, decision, comment: null,
      inputs_hash: inputsOf(sheetId), request_key: randomUUID(),
    }, rows);
    if (!added.ok) throw new Error(added.problem);
  }
}

const sheetsOf = async (store: BankStore, levelId: string) => liveItems(await store.readLevel(levelId)).filter((item) => item.kind === "sheet").map((item) => item.key);

async function reviewDirectly(store: BankStore, levelId: string, kind: "question" | "scenario" | "region_pack", key: string, decision: ReviewDecision): Promise<void> {
  const rows = await store.readLevel(levelId);
  const item = liveItems(rows).find((one) => one.kind === kind && one.key === key)!;
  const added = await reviewItem(store, { level_id: levelId, item_kind: kind, item_key: key, revision: item.revision, reviewer: "Test founder", decision, comment: null }, rows);
  if (!added.ok) throw new Error(added.problem);
}

async function edit(store: BankStore, draft: Rec, change: (copy: Rec) => void): Promise<Rec> {
  const copy = structuredClone(draft);
  change(copy);
  const imported = await importDraft(copy, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  return copy;
}

const FULL_LEVEL_TIMEOUT = 120_000;

const freeze = (store: BankStore, levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test founder", checks: QUICK_FREEZE });

const storyKeys = (snapshot: Rec) => ({
  questions: recs(snapshot.questions ?? []).map((one) => one.id),
  scenarios: recs(snapshot.scenarios ?? []).map((one) => one.id),
  regionPacks: recs(snapshot.regionPacks ?? []).map((one) => one.id),
});

const USED = { questions: ["muffin-boxes", "muffins-left"], scenarios: ["bakery-boxes", "station-crates"], regionPacks: ["CA", "US"] };

freezeContract((makeStore) => {
  it("freezes a level whose 200 sheets are approved on their pages, with no approval of a word problem, scenario or region pack", async () => {
    const { store } = makeStore();
    const draft = fullLevelDraft(freshTag());
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    const sheets = await sheetsOf(store, levelId);
    expect(sheets).toHaveLength(200);
    await decideOnPages(store, levelId, sheets);

    const rows = await store.readLevel(levelId);
    const reviews = await store.readReviews(levelId);
    expect(approvalProblems(rows, reviews)).toEqual([]);
    expect(freezeReadiness(rows, reviews)).toMatchObject({ ready: true, problems: [] });

    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(storyKeys(frozen.snapshot)).toEqual(USED);
  }, FULL_LEVEL_TIMEOUT);

  it("makes the sheets that draw on a changed word problem stale, and refuses the freeze until they are approved again", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await decideOnPages(store, levelId, await sheetsOf(store, levelId));

    await edit(store, draft, (copy) => {
      recs(copy.questions).find((q) => q.id === "muffin-boxes")!.difficulty = 2;
    });
    const refused = await freeze(store, levelId);
    expect(refused.ok).toBe(false);
    const problems = refused.ok ? [] : refused.problems;
    expect(problems).toContain(`Sheet "${storyId(tag)}" (revision 1) was approved by Test founder on pages that have changed since (a word problem, scenario or region pack it draws from, or its level or topic): open the sheet again and decide.`);
    expect(problems.some((p) => p.startsWith(`Question "muffin-boxes" (revision 2)`) && p.includes(`"${storyId(tag)}"`))).toBe(true);
    expect(problems.filter((p) => p.startsWith("Sheet "))).toHaveLength(1);
    expect(await store.readSnapshots(levelId)).toEqual([]);

    await decideOnPages(store, levelId, [storyId(tag)]);
    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(recs(frozen.snapshot.questions).find((q) => q.id === "muffin-boxes")?.difficulty).toBe(2);
  }, FULL_LEVEL_TIMEOUT);

  it("keeps the approvals made before this rule: they count, and a changed word problem needs its sheets approved again on their pages", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await approveAll(store, levelId);
    const before = await freeze(store, levelId);
    if (!before.ok) throw new Error(before.problems.join("\n"));

    await edit(store, draft, (copy) => {
      recs(copy.questions).find((q) => q.id === "muffins-left")!.difficulty = 2;
    });
    const refused = await freeze(store, levelId);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? [] : refused.problems).toEqual([
      `Question "muffins-left" (revision 2) counts as approved only when every live sheet that draws on it is approved on pages that show this revision, and these are not: "${storyId(tag)}". Open them on the review page and approve them.`,
    ]);
    await decideOnPages(store, levelId, [storyId(tag)]);
    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(frozen.version).toBe(2);
  }, FULL_LEVEL_TIMEOUT);

  it("needs every sheet that draws on a shared word problem, scenario or region pack", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = twoStorySheets(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await decideOnPages(store, levelId, (await sheetsOf(store, levelId)).filter((id) => id !== secondStoryId(tag)));

    const rows = await store.readLevel(levelId);
    const problems = approvalProblems(rows, await store.readReviews(levelId));
    const shared = [...USED.questions.map((key) => `Question "${key}"`), ...USED.scenarios.map((key) => `Scenario "${key}"`), ...USED.regionPacks.map((key) => `Region pack "${key}"`)];
    for (const name of shared) expect(problems.some((p) => p.startsWith(`${name} (revision 1)`) && p.includes(`"${secondStoryId(tag)}"`) && !p.includes(`"${storyId(tag)}"`))).toBe(true);
    expect(problems).toContain(`Sheet "${secondStoryId(tag)}" (revision 1) is not approved.`);
    expect(await freeze(store, levelId)).toMatchObject({ ok: false });

    await decideOnPages(store, levelId, [secondStoryId(tag)], "rejected");
    expect(approvalProblems(await store.readLevel(levelId), await store.readReviews(levelId)).some((p) => p.startsWith('Question "muffin-boxes"'))).toBe(true);

    await decideOnPages(store, levelId, [secondStoryId(tag)]);
    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(storyKeys(frozen.snapshot)).toEqual(USED);
  }, FULL_LEVEL_TIMEOUT);

  it("never blocks on an item that no live sheet draws on, and leaves it out of the snapshot and so of every book", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await decideOnPages(store, levelId, await sheetsOf(store, levelId));
    await reviewDirectly(store, levelId, "question", "ribbon-cut", "rejected");
    await reviewDirectly(store, levelId, "scenario", "piggy-bank", "changes_requested");

    const rows = await store.readLevel(levelId);
    const reviews = await store.readReviews(levelId);
    expect(approvalProblems(rows, reviews)).toEqual([]);
    const readiness = freezeReadiness(rows, reviews);
    expect(readiness).toMatchObject({ ready: true, items: 206, approved: 206 });

    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    const keys = storyKeys(frozen.snapshot);
    expect(keys).toEqual(USED);
    expect(keys.questions).not.toContain("ribbon-cut");
    expect(keys.scenarios).not.toContain("piggy-bank");
    const items = await store.readSnapshotItems(frozen.snapshotId, []);
    expect(items.filter((item) => item.kind === "question").map((item) => [item.key, item.position])).toEqual([["muffin-boxes", 0], ["muffins-left", 1]]);
  }, FULL_LEVEL_TIMEOUT);

  it("still refuses a word problem that a founder rejected at its current revision, even with every sheet approved", async () => {
    const { store } = makeStore();
    const draft = fullLevelDraft(freshTag());
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await decideOnPages(store, levelId, await sheetsOf(store, levelId));
    await reviewDirectly(store, levelId, "question", "muffin-boxes", "rejected");
    const refused = await freeze(store, levelId);
    expect(refused.ok ? [] : refused.problems).toEqual(['Question "muffin-boxes" (revision 1) was rejected by Test founder: fix it, then approve revision 1.']);
  }, FULL_LEVEL_TIMEOUT);
  it("leaves out an unused word problem that shares its scenarios with a used one, and keeps only the limits of the slots in use", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = frontQuestionOnly(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await decideOnPages(store, levelId, await sheetsOf(store, levelId));
    expect(freezeReadiness(await store.readLevel(levelId), await store.readReviews(levelId))).toMatchObject({ ready: true, problems: [] });

    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(storyKeys(frozen.snapshot)).toEqual({ ...USED, questions: ["muffin-boxes"] });
    for (const scenario of recs(frozen.snapshot.scenarios)) expect(Object.keys(scenario.quantityLimits as Rec).sort()).toEqual(["each", "groups"]);
    const items = await store.readSnapshotItems(frozen.snapshotId, []);
    expect(items.some((item) => item.kind === "question" && item.key === "muffins-left")).toBe(false);

    await edit(store, draft, (copy) => {
      const limits = recs(copy.scenarios).find((s) => s.id === "bakery-boxes")!.quantityLimits as Rec;
      limits.taken = { min: 1, max: 3 };
      recs(copy.questions).find((q) => q.id === "muffins-left")!.difficulty = 2;
    });
    const edited = await store.readLevel(levelId);
    expect(liveItems(edited).filter((item) => item.revision > 1).map((item) => `${item.kind}/${item.key}`).sort()).toEqual(["question/muffins-left", "scenario/bakery-boxes"]);
    expect(approvalProblems(edited, await store.readReviews(levelId))).toEqual([]);
    const again = await freeze(store, levelId);
    if (!again.ok) throw new Error(again.problems.join("\n"));
    expect(again.version).toBe(2);
  }, FULL_LEVEL_TIMEOUT);

  it("keeps every page approval when a word problem or scenario that no sheet draws on changes", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    await decideOnPages(store, levelId, await sheetsOf(store, levelId));
    await edit(store, draft, (copy) => {
      recs(copy.questions).find((q) => q.id === "ribbon-cut")!.difficulty = 3;
      recs(copy.scenarios).find((s) => s.id === "piggy-bank")!.place = "toy store";
    });

    const rows = await store.readLevel(levelId);
    expect(liveItems(rows).filter((item) => item.revision > 1).map((item) => `${item.kind}/${item.key}`).sort()).toEqual(["question/ribbon-cut", "scenario/piggy-bank"]);
    const reviews = await store.readReviews(levelId);
    expect(approvalProblems(rows, reviews)).toEqual([]);
    expect(sheetList(rows, reviews, new Map()).filter((sheet) => sheet.state !== "approved")).toEqual([]);
    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(storyKeys(frozen.snapshot)).toEqual(USED);
  }, FULL_LEVEL_TIMEOUT);

  it("reuses a sheet's approval hashes across dependency checks within one level read", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const inputs = acceptedInputsOf(await store.readLevel(levelOf(draft)));
    const hashes = inputs(storyId(tag));
    expect(hashes).toHaveLength(2);
    expect(inputs(storyId(tag))).toBe(hashes);
  });

  it("counts a page approval recorded with the hash from before UNI-404 while the level gives that hash, and not after a word problem changes", async () => {
    const { store } = makeStore();
    const tag = freshTag();
    const draft = fullLevelDraft(tag);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    const levelId = levelOf(draft);
    const sheets = await sheetsOf(store, levelId);
    const before = await store.readLevel(levelId);
    expect(legacyInputsOf(before)(storyId(tag))).not.toBe(sheetInputsOf(before)(storyId(tag)));
    expect(sheets.filter((id) => id !== storyId(tag)).every((id) => legacyInputsOf(before)(id) === sheetInputsOf(before)(id))).toBe(true);
    await decideOnPages(store, levelId, sheets, "approved", "Test founder", true);
    const reviews = await store.readReviews(levelId);
    expect(reviews.find((r) => r.item_key === storyId(tag))?.inputs_hash).toBe(legacyInputsOf(before)(storyId(tag)));
    expect(approvalProblems(before, reviews)).toEqual([]);
    expect(sheetList(before, reviews, new Map()).find((sheet) => sheet.sheetId === storyId(tag))?.state).toBe("approved");
    const frozen = await freeze(store, levelId);
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));

    await edit(store, draft, (copy) => {
      recs(copy.questions).find((q) => q.id === "ribbon-cut")!.difficulty = 3;
    });
    const refused = await freeze(store, levelId);
    expect(refused.ok ? [] : refused.problems.filter((p) => p.startsWith("Sheet "))).toEqual([
      `Sheet "${storyId(tag)}" (revision 1) was approved by Test founder on pages that have changed since (a word problem, scenario or region pack it draws from, or its level or topic): open the sheet again and decide.`,
    ]);
    await decideOnPages(store, levelId, [storyId(tag)]);
    const again = await freeze(store, levelId);
    if (!again.ok) throw new Error(again.problems.join("\n"));
    expect(again.version).toBe(2);
  }, FULL_LEVEL_TIMEOUT);
});
