import { describe, expect, it } from "vitest";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { checkBank } from "@/lib/workbook-v2/build/check-bank";
import { capacityOf, contentOf, freezeContent } from "@/lib/workbook-v2/build/freeze-bank";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { approveAll, fullLevelDraft } from "./freeze.fixtures";
import { planReview } from "@/lib/workbook-v2-review/render-plan";
import { allPagesShown, drawReview, memoryRenderCache } from "@/lib/workbook-v2-review/render-cache";
import { approvePagesProblem } from "@/lib/workbook-v2-review/actions";
import { memoryCommentStore } from "@/lib/workbook-v2-review/comments";
import { SHAPES, shapeLibrary } from "@/lib/workbook-v2/shapes";
import { approvalProblems, reviewItem } from "./reviews";
import { freezeLevel } from "./freeze-level";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { sheetInputsOf } from "./sheet-inputs";
import { synthDraft } from "./store.fixtures";
import { frozenSnapshot, snapshotItems } from "./snapshot-items";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const facts = contentOf(synthDraft("supplemental-example"));
const front = recs(facts.sheets)[0].front as Rec;
const example = { ...front, rows: (front.rows as (Rec & { items: number })[]).map((row) => ({ ...row, id: `extra-${row.id}` })) };
const lowCapacity = { id: "extra-one-fact", shape: "fact.add", items: 1,
  limits: { tables: [2], second: { min: 3, max: 3 }, result: { min: 5, max: 5 }, order: "mixed" } };

function withFace<T extends Rec>(source: T, face: Rec = { ...example, id: "extra-practice" }): T {
  const draft = structuredClone(source);
  const first = recs(draft.sheets)[0];
  const front = first.front as Rec;
  front.supplementalFaces = [structuredClone(face)];
  return draft;
}

describe("supplemental faces of a workbook release", () => {
  it("keeps the authored face through import, export and the frozen owner item", async () => {
    const store = memoryBankStore();
    const original = fullLevelDraft("supplemental");
    const levelId = String((original.level as Rec).id);
    const owner = String(recs(original.sheets)[0].id);
    await expect(importDraft(original, store)).resolves.toMatchObject({ ok: true });
    const old = await store.readLevel(levelId);
    await approveAll(store, levelId);
    const draft = withFace(original);
    await expect(importDraft(draft, store)).resolves.toMatchObject({ ok: true, counts: { changed: 1 } });
    expect(await store.exportLevelDraft(levelId)).toEqual(draft);
    const rows = await store.readLevel(levelId);
    expect(rows.sheets).toHaveLength(200);
    expect(sheetInputsOf(rows)(owner)).not.toBe(sheetInputsOf(old)(owner));
    const other = String(recs(original.sheets)[1].id);
    expect(sheetInputsOf(rows)(other)).toBe(sheetInputsOf(old)(other));
    expect(sheetInputsOf(rows)(other)).toBe("2da7d909578604da59e964f7180c23f2fdf661e0971ebad76cf5b367dae5bdcf");
    const approvals = approvalProblems(rows, await store.readReviews(levelId));
    expect(approvals).toEqual([expect.stringContaining(owner)]);
    const freeze = () => freezeLevel(store, levelId, { renderer: fakeRenderer(), frozenBy: "Test admin", checks: { seeds: 0, figureSamples: 0 } });
    expect(await freeze()).toMatchObject({ ok: false, problems: approvals });
    const current = rows.sheets.find((sheet) => sheet.sheet_id === owner)!;
    await expect(reviewItem(store, {
      level_id: levelId, item_kind: "sheet", item_key: owner, revision: current.revision, reviewer: "Test admin",
      inputs_hash: sheetInputsOf(rows)(owner), request_key: "11111111-1111-4111-8111-111111111111", decision: "approved", comment: null,
    })).resolves.toMatchObject({ ok: true });
    await expect(freeze()).resolves.toMatchObject({ ok: true });

    const snapshot = frozenSnapshot(rows, "supplemental-freeze");
    expect(snapshot).toBeTruthy();
    if (!snapshot) throw new Error("no snapshot");
    const checked = freezeContent(draft, { requireFullLevel: true });
    expect(checked.problems).toEqual([]);
    expect(checked.bank?.snapshot.sheets.size).toBe(200);
    expect(checked.bank?.snapshot.sheets.get(owner)?.supplementalFaces?.map(({ id }) => id)).toEqual(["extra-practice"]);
    expect(snapshotItems(snapshot).find(({ key }) => key === owner)?.content).toMatchObject({
      front: { supplementalFaces: [{ id: "extra-practice", rows: example.rows }] },
    });
  });

  it("uses both physical sides for bank checks while counting only regular sheets", async () => {
    const renderer = fakeRenderer();
    const options = { seeds: 1, figureSamples: 0 };
    const old = await checkBank(facts, renderer, options);
    const next = await checkBank(withFace(facts), renderer, options);
    expect(old.problems).toEqual([]);
    expect(next.problems).toEqual([]);
    expect(next.checked.sheets).toBe(old.checked.sheets);
    expect(next.checked.questions - old.checked.questions).toBe(2 * example.rows.reduce((n, row) => n + row.items, 0));
  });

  it("refuses a reserved or duplicate name and an invalid native row on a supplemental face", () => {
    const reserved = withFace(facts, { ...example, id: "back" });
    expect(validateSnapshot(reserved)).toMatchObject({ ok: false, problems: [expect.stringContaining("front and back name the regular faces")] });
    const duplicate = withFace(facts);
    const front = recs(duplicate.sheets)[0].front as Rec;
    recs(front.supplementalFaces).push(recs(front.supplementalFaces)[0]);
    expect(validateSnapshot(duplicate)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("is used more than once")]) });
    const over = withFace(facts, { ...example, id: "too-many", rows: example.rows.map((row) => ({ ...row, items: 99 })) });
    expect(validateSnapshot(over)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("do not fit the template")]) });
  });
  it("refuses duplicates across the owner and two differently named faces", () => {
    const draft = withFace(facts, { ...example, id: "extra-practice", rows: recs(front.rows) });
    const source = recs(draft.sheets)[0].front as Rec;
    recs(source.supplementalFaces).push({ ...example, id: "extra-other", rows: recs(front.rows) });
    expect(validateSnapshot(draft)).toMatchObject({ ok: false, problems: expect.arrayContaining([
      expect.stringContaining(`the row id "${recs(front.rows)[0].id}" is used more than once`),
    ]) });
  });

  it("includes supplemental rows in marking and repeat-capacity checks", () => {
    const draft = withFace(facts, { id: "extra-facts", instruction: "Add.", template: "facts-2x8", rows: [lowCapacity] });
    const bank = validateSnapshot(draft);
    if (!bank.ok) throw new Error(bank.problems.join("\n"));
    expect(capacityOf(bank.snapshot.sheets)[0].rows).toContainEqual(expect.objectContaining({
      row: "extra-one-fact", faceId: "extra-facts", attemptsWithoutRepeat: 1,
      warnings: [expect.stringContaining('supplemental face "extra-facts"')],
    }));
    const shapes = shapeLibrary([...SHAPES.values()].map((shape) => shape.id === "fact.add" ? { ...shape, answerKind: "time" as "whole-number" } : shape));
    expect(freezeContent(draft, { shapes }).problems).toContainEqual(expect.stringContaining('supplemental face "extra-facts", row "extra-one-fact": the shape "fact.add" has the answer kind "time"'));
  });

  it.each([
    ["an empty list", (sheet: Rec) => { (sheet.front as Rec).supplementalFaces = []; }, "must have at least 1 entry"],
    ["a non-object", (sheet: Rec) => { (sheet.front as Rec).supplementalFaces = ["bad"]; }, "this must be an object"],
    ["a back-only field", (sheet: Rec) => { (sheet.back as Rec).supplementalFaces = [example]; }, 'back side: unknown field "supplementalFaces"'],
    ["five faces", (sheet: Rec) => { (sheet.front as Rec).supplementalFaces = Array(5).fill(example); }, "up to 4 supplemental faces"],
  ] as const)("refuses %s", (_name, edit, problem) => {
    const draft = withFace(facts);
    edit(recs(draft.sheets)[0]);
    expect(validateSnapshot(draft)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining(problem)]) });
  });

  it("rejects a face with a story or a misplaced basis note and reports common errors only once", () => {
    const story = recs(facts.sheets).find((sheet) => recs((sheet.front as Rec).rows).some((row) => row.shape === "story"))!.front as Rec;
    const storyDraft = withFace(facts, { ...story, id: "extra-story" });
    expect(validateSnapshot(storyDraft)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("Word problems belong on regular faces")]) });
    expect(freezeContent(withFace(facts, { ...example, id: "extra-basis", basis: "test" })).problems).toContainEqual(expect.stringContaining("where a draft may not have one"));
    const invalid = validateSnapshot(withFace(facts, { ...example, id: "extra-long", instruction: "W".repeat(500) }));
    if (invalid.ok) throw new Error("long instruction passed");
    expect(invalid.problems).toEqual([expect.stringMatching(/supplemental face "extra-long": instruction has 500 characters/)]);
  });

  it("renders both margins per seed and refuses owner approval if any supplemental preview is missing", async () => {
    const bank = memoryBankStore();
    const draft = withFace(synthDraft("face-review"));
    const owner = String(recs(draft.sheets)[0].id);
    const levelId = String((draft.level as Rec).id);
    await expect(importDraft(draft, bank)).resolves.toMatchObject({ ok: true });
    const rows = await bank.readLevel(levelId);
    const plan = planReview(rows, owner);
    if (!plan) throw new Error("owner did not plan");
    const cache = memoryRenderCache();
    const draw = await drawReview(plan, cache, async () => fakeRenderer(), () => 0);
    expect(allPagesShown(draw)).toBe(true);
    expect(draw.pages.filter((page) => page.faceId === "extra-practice")).toHaveLength(6);
    expect(allPagesShown({ ...draw, pages: draw.pages.slice(0, -1) })).toBe(false);
    const revision = rows.sheets.find((sheet) => sheet.sheet_id === owner)!.revision;
    const input = sheetInputsOf(rows)(owner)!;
    const approval = () => approvePagesProblem({ bank, comments: memoryCommentStore(() => null, () => "test time"), cache }, levelId, rows, owner, revision, input);
    expect(await approval()).toBeNull();
    const extra = [...cache.files.keys()].find((key) => key.endsWith("/seed-1-face-extra-practice-back.png"));
    expect(extra).toBeDefined();
    cache.files.delete(extra!);
    expect(await approval()).toContain("Not every page");
  });

});
