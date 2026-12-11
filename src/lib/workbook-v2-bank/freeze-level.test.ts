// The freeze of a level from the working copy (UNI-242): approvals bound to one revision, display codes from positions,
// the checks of a full level, insert-only items with content only, and a book built from the stored snapshot that is
// byte for byte the book of the frozen file. One contract runs on the memory store and on the Supabase store over a fake
// PostgREST (with its 1,000-row cap). The live tables are probed in a rolled-back transaction (docs/workbook-v2-bank.md).
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildBook, PART_OF_BOOK, planBook, type BuildResult } from "@/lib/workbook-v2/build/build-book";
import { canonicalJson } from "@/lib/workbook-v2/hash";
import { openRenderer } from "@/lib/workbook-v2/render/typst";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { testAssets } from "@/lib/workbook-v2/testing/typst";
import { copyToken } from "./bank-check";
import { freezeLevel, snapshotName } from "./freeze-level";
import { approveAll, editSheet, fullLevelDraft, groupsFor, LINKS, LOW_CAPACITY_AT, QUICK_FREEZE, SENTINEL, sheetIdOf, STORY_AT, TEST_ROWS, withOwnPrompts, withSentinelNotes } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { approvalProblems, reviewItem } from "./reviews";
import type { MemoryBankTables } from "./memory-store";
import { displayCode, frontPage, frozenItems, frozenSnapshot, hashOf, manifestHash, snapshotItems, withDisplayCodes } from "./snapshot-items";
import { readBookSnapshot, readSnapshot, readSnapshotGroup } from "./snapshot-read";
import { testReport, withTestedFlags } from "./test-topics";
import { fakeBankSupabase, named as renamed, withExtraQuestions } from "./store.fixtures";
import { supabaseBankStore } from "./supabase-store";
import type { BankStore, LevelRows, ReviewDecision, SnapshotItemKind, SnapshotItemRow, SnapshotWrite } from "./types";

/**
 * freezeBank gives the same result for the same draft and options (freeze-bank.ts), and its drawings take seconds for a
 * full level. Each draft is drawn and checked in full the first time; the same draft again (the memory and the Supabase
 * store run one contract, and tests freeze the same levels) gets a copy of that result. Only the renderers of
 * quickRenderer share results: a test that reads what a renderer drew makes its own.
 */
const { quick } = vi.hoisted(() => ({ quick: new WeakSet<object>() }));
vi.mock("@/lib/workbook-v2/build/freeze-bank", async (original) => {
  const real = await original<typeof import("@/lib/workbook-v2/build/freeze-bank")>();
  const { canonicalJson, sha256 } = await import("@/lib/workbook-v2/hash");
  /** Whether JSON keeps all of a value: canonical JSON would lose undefined, NaN, -0, a Map or a class. */
  const isJson = (one: unknown): boolean => typeof one === "string" || typeof one === "boolean" || one === null
    || (typeof one === "number" && Number.isFinite(one) && !Object.is(one, -0))
    || (Array.isArray(one) && Object.keys(one).length === one.length && one.every(isJson))
    || (typeof one === "object" && !Array.isArray(one) && [Object.prototype, null].includes(Object.getPrototypeOf(one)) && Object.values(one as object).every(isJson));
  const ids = new WeakMap<object, number>();
  let lastId = 0;
  const idOf = (one: unknown) => (one !== null && typeof one === "object" ? (ids.get(one) ?? ids.set(one, ++lastId).get(one)) : one);
  const results = new Map<string, Awaited<ReturnType<typeof real.freezeBank>>>();
  const freezeBank: typeof real.freezeBank = async (draft, renderer, options = {}) => {
    const { shapes, templates, ...rest } = options;
    if (!quick.has(renderer) || !isJson(draft) || !isJson(rest)) return real.freezeBank(draft, renderer, options);
    // The order of keys differs between the stores and changes nothing; the shapes and templates are known by identity.
    const key = sha256(canonicalJson({ draft, rest, shapes: idOf(shapes) ?? null, templates: idOf(templates) ?? null }));
    const known = results.get(key);
    if (known) return structuredClone(known);
    const result = await real.freezeBank(draft, renderer, options);
    results.set(key, structuredClone(result));
    return result;
  };
  return { ...real, freezeBank };
});

/** A fake renderer whose drawings no test reads, so a freeze with it may reuse the result of the same draft. */
function quickRenderer(): Renderer {
  const renderer = fakeRenderer();
  quick.add(renderer);
  return renderer;
}

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
// Each test has stores of its own, so a tag is unique within its test, and a test makes the same drafts every time.
let tags = 0;
const freshTag = () => `fz${++tags}`;
beforeEach(() => {
  tags = 0;
});
const levelOf = (draft: Rec) => String((draft.level as Rec).id);

/** The pinned Typst when it is installed (always in the engine CI job), else the fake renderer that draws the model. */
let typst: Promise<Renderer> | null = null;
function bookRenderer(): Promise<Renderer> {
  const required = process.env.WORKBOOK_V2_REQUIRE_TYPST === "1";
  if (!existsSync(testAssets().program)) {
    if (required) throw new Error("Pinned Typst is required (run npm run typst:install).");
    console.warn('Built with the fake renderer: run "npm run typst:install" to compare the Typst PDF and page images.');
    return Promise.resolve(fakeRenderer());
  }
  return (typst ??= openRenderer(testAssets()));
}

const bookRequest = (tag: string) => ({
  bookId: `book-${tag}`, childId: "invented-child",
  sheets: [[1, 1], [STORY_AT.topic, STORY_AT.sheet]].map(([t, s]) => ({
    sheetId: sheetIdOf(tag, t, s), attempt: 1, startsDay: true, qr: { front: `invented-${t}-${s}-front`, back: `invented-${t}-${s}-back` },
  })),
});

function built(result: BuildResult) {
  if (result.status !== "built") throw new Error(result.problems.join("\n"));
  return result;
}

/** Imports a full level with notes everywhere, and approves every item. */
async function importedLevel(store: BankStore, tag: string, options?: { topics?: number }): Promise<Rec> {
  const draft = withSentinelNotes(fullLevelDraft(tag, options));
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  await approveAll(store, levelOf(draft));
  return draft;
}

/** A snapshot write of exactly the items that the rows give, with true hashes. */
function writeOf(rows: LevelRows, version: number, name = snapshotName(String(rows.level?.id), version)): SnapshotWrite {
  const snapshot = frozenSnapshot(rows, name);
  const items = frozenItems(rows, name);
  if (!snapshot || !items || !rows.level) throw new Error("no level");
  return {
    levelId: rows.level.id, expected: String(rows.version), version, name, frozenBy: "Test admin", minEngineVersion: "test",
    contentHash: hashOf(snapshot), manifestHash: manifestHash(items), items,
  };
}

/** A snapshot write of the items that the rows give, with the tested flags that the freeze report gives them. */
function flaggedWriteOf(rows: LevelRows, version: number): SnapshotWrite {
  const write = writeOf(rows, version);
  const snapshot = frozenSnapshot(rows, write.name);
  if (!snapshot) throw new Error("no level");
  const flagged = withTestedFlags(snapshot, testReport(snapshot));
  const items = snapshotItems(flagged);
  return { ...write, contentHash: hashOf(flagged), manifestHash: manifestHash(items), items };
}

/** The write with one item changed (and its hash made true again, so only the content check can refuse it). */
function tampered(write: SnapshotWrite, kind: SnapshotItemKind, change: (item: SnapshotItemRow) => SnapshotItemRow): SnapshotWrite {
  let done = false;
  const items = write.items.map((item) => {
    if (done || item.kind !== kind) return item;
    done = true;
    const changed = change(structuredClone(item));
    return { ...changed, hash: hashOf(changed.content) };
  });
  return { ...write, items };
}

/** Sets the test rows of some topics in the working copy (`undefined` takes a topic's rows away), the rest as the fixture has them. */
async function withTestRows(store: BankStore, levelId: string, change: Record<number, readonly Rec[] | undefined>): Promise<void> {
  const rows = await store.readLevel(levelId);
  if (!rows.level) throw new Error("no level");
  const all: Record<number, readonly Rec[] | undefined> = { ...TEST_ROWS, ...change };
  const test = Object.fromEntries(Object.entries(all).filter(([, one]) => one !== undefined).map(([t, one]) => [`topic-${t}`, one]));
  const ladder = { ...(rows.level.config.ladder as Rec), test };
  const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, config: { ...rows.level.config, ladder } as typeof rows.level.config }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
  if (!written.ok) throw new Error(written.problem);
}

/** Imports and approves a full level named `name` with the builds-on links `links` (topic number to codes) and no other. */
async function namedLevel(store: BankStore, name: string, links: Record<number, string[]>, change: (draft: Rec) => Rec = (draft) => draft): Promise<string> {
  const draft = change(renamed(fullLevelDraft(freshTag()), name));
  recs(draft.topics).forEach((topic, i) => {
    delete topic.buildsOn;
    if (links[i + 1]) topic.buildsOn = links[i + 1];
  });
  expect(await importDraft(draft, store)).toMatchObject({ ok: true });
  await approveAll(store, levelOf(draft));
  return levelOf(draft);
}

/** Moves a level to another place on the ladder. */
async function moveLevel(store: BankStore, levelId: string, position: number): Promise<void> {
  const rows = await store.readLevel(levelId);
  expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, position }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
}

/** Writes a level's row with a new place or state (or name), and nothing else. */
async function editLevel(store: BankStore, levelId: string, change: { position?: number; status?: "draft" | "retired"; display_name?: string }) {
  const rows = await store.readLevel(levelId);
  return store.writeLevel({ expected: rows.version, level: { ...rows.level!, ...change }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
}

/** Without test rows on topic 10, so that topic is untested. */
const untestedTen = (draft: Rec): Rec => {
  delete recs(draft.topics)[9].test;
  return draft;
};

interface ContractStore { store: BankStore; tables: MemoryBankTables; calls?: string[] }

function runFreezeContract(name: string, makeStore: () => ContractStore) {
  describe(`a freeze on the ${name} store`, () => {
    it("refuses until each edited item is approved at its new revision, then freezes content only and builds the same book from the stored snapshot", async () => {
      const { store } = makeStore();
      const tag = freshTag();
      const draft = await importedLevel(store, tag);
      const levelId = levelOf(draft);

      // An edit makes revision 2 of a sheet and a question; the approvals of revision 1 do not count for them.
      const edited = structuredClone(draft);
      const sheet = recs(edited.sheets)[0];
      (sheet.front as Rec).instruction = "Multiply. Begin with the ones.";
      recs(edited.questions)[0].difficulty = 2;
      expect(await importDraft(edited, store)).toMatchObject({ ok: true, counts: { changed: 2 } });
      const renderer = fakeRenderer();
      const refused = await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE });
      const question = String(recs(edited.questions)[0].id);
      expect(refused).toEqual({ ok: false, problems: [
        `Sheet "${String(sheet.id)}" was approved at revision 1 and changed to revision 2 since: approve revision 2.`,
        `Question "${question}" was approved at revision 1 and changed to revision 2 since: approve revision 2.`,
      ] });
      expect(renderer.drawn.render).toEqual([]);
      expect(await store.readSnapshots(levelId)).toEqual([]);

      const review = (kind: "sheet" | "question", key: string) => reviewItem(store, { level_id: levelId, item_kind: kind, item_key: key, revision: 2, reviewer: "Test reviewer", decision: "approved", comment: "Checked again." });
      expect(await review("sheet", String(sheet.id))).toMatchObject({ ok: true });
      expect(await review("question", question)).toMatchObject({ ok: true });
      const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
      expect(frozen).toMatchObject({ version: 1, name: snapshotName(levelId, 1) });

      // Display codes from positions: the 11th topic is "3-11", and its 3rd sheet starts on page 205.
      const topics = recs(frozen.snapshot.topics);
      expect(topics.map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `3-${i + 1}`));
      expect(recs(frozen.snapshot.sheets).find((s) => s.id === sheetIdOf(tag, 11, 3))?.firstPage).toBe(205);
      expect(recs(frozen.snapshot.sheets).map((s) => s.firstPage)).toEqual(Array.from({ length: 200 }, (_, i) => 2 * i + 1));
      // The capacity report warns of the row with less than one full unseen repeat.
      expect(frozen.warnings).toContain(`Sheet "${sheetIdOf(tag, LOW_CAPACITY_AT.topic, LOW_CAPACITY_AT.sheet)}", back side, row "few-questions": its limits allow 3 questions for 2 places, so the next attempt of the sheet repeats questions of this row.`);
      expect(frozen.capacity).toHaveLength(200);

      // No note and no word of a note in any stored item, nor in the snapshot.
      const items = await store.readSnapshotItems(frozen.snapshotId);
      expect(frozen.snapshot.regionPacks).toEqual(recs(draft.regionPacks).map(({ id, units, coins, spelling }) => ({ id, units, coins, spelling })));
      expect(items).toHaveLength(1 + 20 + 200 + recs(draft.questions).length + recs(draft.scenarios).length + recs(draft.regionPacks).length);
      for (const item of items) {
        expect(JSON.stringify(item)).not.toContain('"basis"');
        expect(JSON.stringify(item)).not.toContain(SENTINEL);
      }
      expect(JSON.stringify(frozen.snapshot)).not.toContain('"basis"');
      expect(JSON.stringify(frozen.snapshot)).not.toContain(SENTINEL);

      // The whole snapshot and one book's part come back from the store, with the groups and the builds-on links.
      const whole = await readSnapshot(store, frozen.snapshotId);
      if (!whole.ok) throw new Error(whole.problem);
      expect(canonicalJson(whole.snapshot)).toBe(canonicalJson(frozen.snapshot));
      expect((whole.snapshot.level as Rec).groups).toEqual([{ keyTopic: 7 }, { keyTopic: 13 }, { keyTopic: 20 }]);
      expect(recs(whole.snapshot.topics).filter((t) => t.buildsOn).map((t) => [t.code, t.buildsOn])).toEqual([["3-2", ["3-1"]], ["3-8", ["3-7", "2-20"]]]);
      expect(whole.hash).toBe(frozen.hash);
      const request = bookRequest(tag);
      const part = await readBookSnapshot(store, frozen.snapshotId, request.sheets.map((s) => s.sheetId));
      if (!part.ok) throw new Error(part.problem);
      expect(recs(part.snapshot.sheets).map((s) => s.id)).toEqual(request.sheets.map((s) => s.sheetId));

      const drawer = await bookRenderer();
      const fromFile = built(await buildBook({ snapshot: structuredClone(frozen.snapshot), book: request }, drawer, PART_OF_BOOK));
      const fromStore = built(await buildBook({ snapshot: whole.snapshot, book: request }, drawer, PART_OF_BOOK));
      const fromBookRows = built(await buildBook({ snapshot: part.snapshot, book: request, whole: part.whole }, drawer, PART_OF_BOOK));
      expect(fromStore.record).toEqual(fromFile.record);
      // The book built from one book's rows records the whole snapshot: the same snapshot hash and input hash.
      expect(fromBookRows.record).toEqual(fromFile.record);
      expect(fromFile.record.snapshot.hash).toBe(frozen.hash);
      expect(part.hash).toBe(fromFile.record.snapshot.hash);
      for (const other of [fromStore, fromBookRows]) {
        expect(Buffer.from(other.pdf).equals(Buffer.from(fromFile.pdf))).toBe(true);
        expect(other.pages).toHaveLength(fromFile.pages.length);
        other.pages.forEach((page, i) => expect(Buffer.from(page.image).equals(Buffer.from(fromFile.pages[i].image))).toBe(true));
      }

      // A second write of the same version, or one made from a stale read, is refused and writes nothing.
      const write = { levelId, version: 1, name: "other-name-v1", frozenBy: "Test admin", minEngineVersion: "x", contentHash: frozen.hash, manifestHash: frozen.manifestHash, items };
      const rows = await store.readLevel(levelId);
      expect(await store.writeSnapshot({ ...write, expected: String(rows.version) })).toMatchObject({ ok: false, problem: expect.stringContaining("version 1 is taken") });
      expect(await store.writeSnapshot({ ...write, version: 2, expected: "2000-01-01T00:00:00+00:00" })).toMatchObject({ ok: false, problem: expect.stringContaining("changed since it was read") });
      expect(await store.readSnapshots(levelId)).toHaveLength(1);
    }, 120_000);

    it("refuses a level whose groups or builds-on links break a rule, with a sentence for each problem, and the write refuses it too", async () => {
      const { store } = makeStore();
      const draft = await importedLevel(store, freshTag());
      const levelId = levelOf(draft);
      const withLadder = async (groups: unknown, links: Record<number, unknown>) => {
        const rows = await store.readLevel(levelId);
        if (!rows.level) throw new Error("no level");
        const buildsOn = Object.fromEntries(Object.entries({ ...LINKS, ...links }).map(([t, one]) => [`topic-${t}`, one]));
        const ladder = { ...(groups === undefined ? {} : { groups }), buildsOn };
        const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, config: { ...rows.level.config, ladder } as typeof rows.level.config }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
        if (!written.ok) throw new Error(written.problem);
      };
      const keys = (...topics: number[]) => topics.map((keyTopic) => ({ keyTopic }));
      const cases: [string, unknown, Record<number, unknown>, string[], string | null][] = [
        ["no groups", undefined, {}, ["The level has no groups: give it 3 groups of 6 to 8 topics in a row, each ending at its key topic."], null],
        ["2 groups", keys(10, 20), {}, ["The level has 2 groups, and a level has exactly 3 groups of 6 to 8 topics in a row."], "it must have exactly 3 groups"],
        ["a group of 5 topics", keys(5, 13, 20), {}, ["Group 1 ends at topic 5 and holds 5 topics, and a group holds 6 to 8 topics in a row."], "each group must hold 6 to 8 topics in a row"],
        ["a group of 9 topics", keys(6, 15, 20), {}, ["Group 2 ends at topic 15 and holds 9 topics, and a group holds 6 to 8 topics in a row.", "Group 3 ends at topic 20 and holds 5 topics, and a group holds 6 to 8 topics in a row."], "each group must hold 6 to 8 topics in a row"],
        ["a group with no key topic", [{ keyTopic: 7 }, {}, { keyTopic: 20 }], {}, ['Group 2 has no key topic: give it the number of its last topic, such as { "keyTopic": 7 }.'], "each group must hold 6 to 8 topics in a row"],
        ["a last group that stops short", keys(6, 12, 18), {}, ["The last group ends at topic 18, and it must end at topic 20, the last topic of the level."], "the last group must end at the last topic"],
        ["a link to the topic itself", groupsFor(20), { 8: ["3-8"] }, ['Topic 3-8 builds on "3-8", which is the topic itself.'], "do not point to an earlier topic: 3-8 -> 3-8"],
        ["links up the ladder", groupsFor(20), { 8: ["3-9", "4-1"] }, [
          'Topic 3-8 builds on "3-9", which comes later in the ladder: a topic builds only on topics before it.',
          'Topic 3-8 builds on "4-1", which comes later in the ladder: a topic builds only on topics before it.',
        ], "do not point to an earlier topic: 3-8 -> 3-9, 3-8 -> 4-1"],
        ["3 links", groupsFor(20), { 8: ["3-1", "3-2", "2-5"] }, ["Topic 3-8 has 3 builds-on links, and a topic has at most 2."], "these topics have more than 2 builds-on links: 3-8"],
      ];
      for (const [name, groups, links, problems, refusal] of cases) {
        await withLadder(groups, links);
        const renderer = fakeRenderer();
        expect(await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE }), name).toEqual({ ok: false, problems });
        expect(renderer.drawn.render, name).toEqual([]);
        if (refusal) expect(await store.writeSnapshot(writeOf(await store.readLevel(levelId), 1)), name).toMatchObject({ ok: false, problem: expect.stringContaining(refusal) });
      }
      expect(await store.readSnapshots(levelId)).toEqual([]);
    });

    it("counts each topic's distinct checked test questions, leaves out the questions two topics share, and freezes the test rows with the tested flags", async () => {
      const { store } = makeStore();
      const draft = await importedLevel(store, freshTag());
      const levelId = levelOf(draft);
      // Topic 9 takes topic 8's row as well: those 15 questions are shared, so topic 8 has none left and is not tested.
      await withTestRows(store, levelId, { 9: [...TEST_ROWS[9], { ...TEST_ROWS[8][0], id: "borrowed" }] });
      const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
      // fact.add of table k has 21 - k questions, fact.sub of table k has k + 1, fact.mul of one table 11.
      const counts = [21, 20, 19, 18, 17, 16, 15, 0, 16, 17, 18, 19, 20, 21, 22, 22, 22, 22, 22, 25];
      expect(frozen.test.map((t) => t.questions)).toEqual(counts);
      expect(frozen.test.filter((t) => t.key).map((t) => t.code)).toEqual(["3-7", "3-13", "3-20"]);
      expect(frozen.test.filter((t) => !t.tested).map((t) => t.code)).toEqual(["3-8"]);

      const whole = await readSnapshot(store, frozen.snapshotId);
      if (!whole.ok) throw new Error(whole.problem);
      const topics = recs(whole.snapshot.topics);
      expect(topics.map((t) => t.tested)).toEqual(counts.map((n) => n > 0));
      expect(topics[0].test).toEqual(TEST_ROWS[1]);
      expect(recs(topics[8].test).map((row) => row.id)).toEqual(["test-9-1", "borrowed"]);
      const part = await readBookSnapshot(store, frozen.snapshotId, [sheetIdOf(levelId.replace("synth-test-", ""), 1, 1)]);
      if (!part.ok) throw new Error(part.problem);
      expect(recs(part.snapshot.topics)[0]).toMatchObject({ tested: true, test: TEST_ROWS[1] });
    }, 60_000);

    it("refuses a level that the placement test cannot use, with a sentence for each problem, and the write refuses it too", async () => {
      const { store } = makeStore();
      const tag = freshTag();
      const draft = await importedLevel(store, tag);
      const levelId = levelOf(draft);
      const storySheet = sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet);
      const typed = (entries: { by: string; answer: string[] }[]) => ({ id: "typed", prompt: "3/4 - 1/4 =", entries, form: "fraction" });
      const cases: [string, Record<number, readonly Rec[] | undefined>, (string | RegExp)[], string | null][] = [
        ["an answer entered by one person", { 5: [...TEST_ROWS[5], typed([{ by: "Ana", answer: ["1", "2"] }])] },
          ['Topic 3-5, test row "typed": its answer was entered by 1 person, and an answer with no shape is entered by two people with the same result.'],
          "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["two answers that differ", { 5: [...TEST_ROWS[5], typed([{ by: "Ana", answer: ["2", "4"] }, { by: "Ben", answer: ["1", "2"] }])] },
          ['Topic 3-5, test row "typed": Ana entered "2, 4" and Ben entered "1, 2", so its answer is not checked.'],
          "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["an entry with no answer", { 5: [...TEST_ROWS[5], { ...typed([{ by: "Ana", answer: ["1", "2"] }]), entries: [{ by: "Ana", answer: ["1", "2"] }, { by: "Ben" }] }] },
          ["Topic 3-5, test row \"typed\", entry 2: answer is missing."], "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["two entries with no answer", { 5: [...TEST_ROWS[5], { ...typed([]), entries: [{ by: "Ana" }, { by: "Ben" }] }] },
          ["Topic 3-5, test row \"typed\", entry 1: answer is missing.", "Topic 3-5, test row \"typed\", entry 2: answer is missing."], "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["an answer with no boxes", { 5: [...TEST_ROWS[5], typed([{ by: "Ana", answer: [] }, { by: "Ben", answer: [] }])] },
          ["Topic 3-5, test row \"typed\", entry 1: answer must be a list of the texts of its boxes.", "Topic 3-5, test row \"typed\", entry 2: answer must be a list of the texts of its boxes."], "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["an entry that is not an object", { 5: [...TEST_ROWS[5], { ...typed([]), entries: [{ by: "Ana", answer: ["1", "2"] }, { by: "Ben", answer: ["1", "2"] }, null] }] },
          ["Topic 3-5, test row \"typed\", entry 3: this must be an object."], "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["an entry that names no person", { 5: [...TEST_ROWS[5], typed([{ by: " ", answer: ["1", "2"] }, { by: "Ben", answer: ["1", "2"] }])] },
          ["Topic 3-5, test row \"typed\", entry 1: by must be text with no space at its ends."], "these test rows have no answer that two people entered alike: 3-5/typed"],
        ["an answer in another form", { 5: [{ ...TEST_ROWS[5][0], form: "fraction" }] },
          [/^Topic 3-5, test row "test-5-1": the question ".+" has the answer "\d+", which is not a fraction in two boxes\.$/], null],
        ["a row taken from a word sheet", { 2: [{ ...TEST_ROWS[2][0], fromSheet: storySheet }] },
          [`Topic 3-2, test row "test-2-1": it is taken from the word sheet "${storySheet}", and test rows are never taken from word sheets.`],
          "these test rows are word problems or come from word sheets: 3-2/test-2-1"],
        ["a key topic with too few questions", { 7: [{ ...TEST_ROWS[7][0], limits: { tables: [10], second: { min: 0, max: 10 }, result: { min: 0, max: 20 }, order: "mixed" } }] },
          ["Topic 3-7 is a key topic and has 11 distinct checked test questions, and a key topic needs at least 15.", "Topic 3-8 builds on 3-7, which is not tested: a topic builds only on tested topics."],
          "these key topics are not tested: 3-7"],
        ["17 tested topics", { 3: undefined, 9: undefined, 15: undefined },
          ["The level has 17 tested topics, and a level needs at least 18: give more topics 8 distinct checked test questions (15 for a key topic)."],
          "it has 17 tested topics, and a level needs at least 18"],
        ["2 untested topics in a group", { 3: undefined, 4: undefined },
          ["Group 1 has 2 untested topics (3-3, 3-4), and a group may have at most 1."], "these groups have more than 1 untested topic: 1"],
        ["a link to an untested topic", { 1: undefined },
          ["Topic 3-2 builds on 3-1, which is not tested: a topic builds only on tested topics."], "these builds-on links point to an untested topic: 3-2 -> 3-1"],
      ];
      for (const [name, change, problems, refusal] of cases) {
        await withTestRows(store, levelId, change);
        const renderer = fakeRenderer();
        const result = await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE });
        expect(result.ok ? [] : result.problems, name).toEqual(problems.map((one) => (typeof one === "string" ? one : expect.stringMatching(one))));
        expect(renderer.drawn.render, name).toEqual([]);
        if (refusal) expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(levelId), 1)), name).toMatchObject({ ok: false, problem: expect.stringContaining(refusal) });
      }
      // A link to a topic of a lower level that its frozen snapshot calls untested.
      await withTestRows(store, levelId, {});
      const elsewhere = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, testedElsewhere: new Map([["2-20", false]]) });
      expect(elsewhere).toMatchObject({ ok: false, problems: ["Topic 3-8 builds on 2-20, which is not tested: a topic builds only on tested topics."] });
      // A write whose flags are not true or false, or that calls a topic tested with no test rows.
      const rows = await store.readLevel(levelId);
      const flagged = flaggedWriteOf(rows, 1);
      expect(await store.writeSnapshot(tampered(flagged, "topic", (item) => ({ ...item, content: { ...item.content, tested: "yes" } }))))
        .toMatchObject({ ok: false, problem: expect.stringContaining("every topic must say whether it is tested") });
      await withTestRows(store, levelId, { 3: undefined });
      const third = flaggedWriteOf(await store.readLevel(levelId), 1);
      const claimed = third.items.map((item) => (item.key === "topic-3" ? { ...item, content: { ...item.content, tested: true }, hash: hashOf({ ...item.content, tested: true }) } : item));
      expect(await store.writeSnapshot({ ...third, items: claimed })).toMatchObject({ ok: false, problem: expect.stringContaining("these topics are tested and have no test rows: 3-3") });
      expect(await store.readSnapshots(levelId)).toEqual([]);
      // With its true flags (3-3 untested, alone in its group) the same write is taken.
      expect(await store.writeSnapshot(third)).toMatchObject({ ok: true });
    }, 60_000);

    it("freezes Calc 1 and Calc 2 above Level 12, with codes such as Calc 1-20 and links down the ladder, and refuses links up it", async () => {
      const { store } = makeStore();
      /** A full level named `name`, whose topic 2 builds on `links` and no other topic builds on any. */
      const named = async (name: string, links: readonly string[]) => {
        const draft = withOwnPrompts(fullLevelDraft(freshTag()), name);
        (draft.level as Rec).name = name;
        recs(draft.topics).forEach((topic, i) => {
          topic.code = `${name}-${i + 1}`;
          delete topic.buildsOn;
          if (i === 1) topic.buildsOn = [...links];
        });
        expect(await importDraft(draft, store)).toMatchObject({ ok: true });
        await approveAll(store, levelOf(draft));
        return levelOf(draft);
      };
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });

      const calc1 = await named("Calc 1", ["12-20"]);
      expect((await store.readLevel(calc1)).level).toMatchObject({ display_name: "Calc 1", position: 13 });
      const frozen1 = await freeze(calc1);
      if (!frozen1.ok) throw new Error(frozen1.problems.join("\n"));
      expect(recs(frozen1.snapshot.topics).map((t) => t.code)).toEqual(Array.from({ length: 20 }, (_, i) => `Calc 1-${i + 1}`));
      expect(recs(frozen1.snapshot.topics)[1].buildsOn).toEqual(["12-20"]);

      const calc2 = await named("Calc 2", ["Calc 1-20", "11-4"]);
      expect((await store.readLevel(calc2)).level?.position).toBe(14);
      const frozen2 = await freeze(calc2);
      if (!frozen2.ok) throw new Error(frozen2.problems.join("\n"));
      expect(frozen2.snapshot.level).toMatchObject({ name: "Calc 2" });

      // A link into a frozen level goes by the places on the ladder; a link into a level with no snapshot, by the names.
      const notBelow = (target: string) => `and the frozen ${target} is not below this level on the ladder: a topic builds only on topics of the levels below.`;
      const cases = [
        ["12", "Calc 1-1", `Topic 12-2 builds on Calc 1-1, ${notBelow("Calc 1")}`, "do not point to a tested topic of a frozen level below this level on the ladder"],
        ["Calc 1", "Calc 2-1", `Topic Calc 1-2 builds on Calc 2-1, ${notBelow("Calc 2")}`, "do not point to a tested topic of a frozen level below this level on the ladder"],
        ["Calc 1", "13-1", 'Topic Calc 1-2 builds on "13-1", which comes later in the ladder: a topic builds only on topics before it.', "do not point to an earlier topic"],
      ] as const;
      for (const [name, link, problem, refusal] of cases) {
        const levelId = await named(name, [link]);
        expect(await freeze(levelId), `${name} -> ${link}`).toEqual({ ok: false, problems: [problem] });
        expect(await store.writeSnapshot(writeOf(await store.readLevel(levelId), 1)), `${name} -> ${link}`)
          .toMatchObject({ ok: false, problem: expect.stringContaining(`${refusal}: ${name}-2 -> ${link}`) });
      }
    }, 120_000);

    it("checks a level against the frozen levels in the store: its links into them, and questions no two levels share", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const level = (name: string, links: Record<number, string[]>, change?: (draft: Rec) => Rec) => namedLevel(store, name, links, change);
      // Level 2 is frozen with topic 2-10 untested: it has no test rows.
      const two = await level("2", {}, untestedTen);
      const frozenTwo = await freeze(two);
      expect(frozenTwo.ok && frozenTwo.test.filter((t) => !t.tested).map((t) => t.code)).toEqual(["2-10"]);

      // No testedElsewhere is given: the frozen Level 2 in the store says what is tested.
      const three = await level("3", { 5: ["2-10"], 6: ["2-25"], 8: ["2-9", "1-20"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toEqual({ ok: false, test: expect.any(Array), problems: [
        "Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics.",
        "Topic 3-6 builds on 2-25, and the frozen Level 2 has no such topic: a topic builds only on tested topics.",
      ] });
      // testedElsewhere never speaks for a level that has a frozen snapshot: the snapshot decides.
      const claimed = await freezeLevel(store, three, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, testedElsewhere: new Map([["2-25", true], ["2-10", true]]) });
      expect(claimed).toEqual({ ok: false, test: expect.any(Array), problems: [
        "Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics.",
        "Topic 3-6 builds on 2-25, and the frozen Level 2 has no such topic: a topic builds only on tested topics.",
      ] });

      // Level 4 has the very test questions of Level 2, so none counts for any of its topics.
      const copied = await freeze(await level("4", {}));
      expect(copied.ok ? [] : copied.problems).toEqual(expect.arrayContaining([
        "Topic 4-7 is a key topic and has 0 distinct checked test questions, and a key topic needs at least 15.",
        expect.stringMatching(/^Topics 4-1, 4-2, .*, 4-20 give test questions that another frozen level already gives, and such a question counts for no topic\.$/),
      ]));

      // Level 5 has questions of its own, and topic 5-1 also gives the questions of the key topic 2-7, which would leave
      // 2-7 none of its own on the ladder.
      const crowding = await level("5", {}, (draft) => {
        const own = withOwnPrompts(draft, "L5");
        recs(own.topics)[0].test = [...recs(recs(own.topics)[0].test), { ...structuredClone(TEST_ROWS[7][0]), id: "borrowed" }];
        return own;
      });
      expect(await freeze(crowding)).toEqual({ ok: false, test: expect.any(Array), problems: [
        expect.stringMatching(/^Level 2 \(snapshot .+\), topic 2-7 is tested and has 0 test questions that no other topic of the ladder gives, and it needs at least 15\. This level gives the same questions\.$/),
      ] });

      // A level frozen again is not checked against its own earlier snapshot, and a level with questions of its own and
      // links to tested topics freezes, with a link to a level that is not frozen yet.
      expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
      expect(await freeze(await level("3", { 5: ["2-9"], 8: ["2-11", "1-20"] }, (draft) => withOwnPrompts(draft, "L3b")))).toMatchObject({ ok: true });
    }, 180_000);

    it("refuses a write when another level was frozen while the level was checked, and the freeze run again sees that level", async () => {
      const { store } = makeStore();
      const freeze = (target: BankStore, levelId: string) => freezeLevel(target, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      // Level 3 builds on 2-10 while Level 2 is not frozen yet; Level 2 is frozen with 2-10 untested between the checks
      // of Level 3 and its write.
      const two = await namedLevel(store, "2", {}, untestedTen);
      const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
      let raced = false;
      const racing: BankStore = { ...store, writeSnapshot: async (write) => {
        if (!raced) {
          raced = true;
          expect(await freeze(store, two)).toMatchObject({ ok: true });
        }
        return store.writeSnapshot(write);
      } };
      const conflict = `bank level ${three}: another level was frozen while this level was being checked; retry the freeze`;
      expect(await freeze(racing, three)).toEqual({ ok: false, problems: [conflict] });
      expect(await store.readSnapshots(three)).toEqual([]);
      // A write that names no other frozen level is refused the same way; one with no list is not checked against them.
      expect(await store.writeSnapshot({ ...flaggedWriteOf(await store.readLevel(three), 1), expectedOtherSnapshots: [] })).toEqual({ ok: false, problem: conflict });
      // Run again, the freeze reads the frozen Level 2 and refuses the link to its untested topic.
      expect(await freeze(store, three)).toEqual({ ok: false, test: expect.any(Array), problems: ["Topic 3-5 builds on 2-10, which is not tested: a topic builds only on tested topics."] });
    }, 120_000);

    it("refuses a write when another frozen level moved to another place on the ladder while the level was checked", async () => {
      const { store } = makeStore();
      const freeze = (target: BankStore, levelId: string) => freezeLevel(target, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(store, two)).toMatchObject({ ok: true });
      const three = await namedLevel(store, "3", {}, (draft) => withOwnPrompts(draft, "L3"));
      let moved = false;
      const moving: BankStore = { ...store, writeSnapshot: async (write) => {
        if (!moved) {
          moved = true;
          const rows = await store.readLevel(two);
          expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, position: 40 }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
        }
        return store.writeSnapshot(write);
      } };
      expect(await freeze(moving, three)).toEqual({ ok: false, problems: [`bank level ${three}: another level was frozen while this level was being checked; retry the freeze`] });
      expect(await store.readSnapshots(three)).toEqual([]);
      // Run again, the freeze reads Level 2 at its new place and writes.
      expect(await freeze(store, three)).toMatchObject({ ok: true });
    }, 120_000);

    it("refuses to freeze a renamed level again when a frozen level above builds on a topic of its old name", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
      const three = await namedLevel(store, "3", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toMatchObject({ ok: true });

      const rows = await store.readLevel(two);
      expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, display_name: "1" }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
      expect(await freeze(two)).toEqual({ ok: false, test: expect.any(Array), problems: [
        "Topic 3-5 of the frozen Level 3 builds on 2-7, which this level would no longer have: a topic builds only on tested topics.",
      ] });
      expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(two), 2))).toEqual({ ok: false, problem:
        `bank level ${two}: these builds-on links of other frozen levels point to a topic that this snapshot leaves untested or does not have: 3-5 -> 2-7` });
      expect((await store.readSnapshots(two)).map((s) => s.version)).toEqual([1]);
    }, 120_000);

    it("refuses to freeze a level again when a frozen level above builds on a topic it would leave untested, and the write refuses it too", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
      const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toMatchObject({ ok: true });

      await withTestRows(store, two, { 10: undefined });
      expect(await freeze(two)).toEqual({ ok: false, test: expect.any(Array), problems: [
        "Topic 3-5 of the frozen Level 3 builds on 2-10, which this level would leave untested: a topic builds only on tested topics.",
      ] });
      expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(two), 2))).toEqual({ ok: false, problem:
        `bank level ${two}: these builds-on links of other frozen levels point to a topic that this snapshot leaves untested or does not have: 3-5 -> 2-10` });
      expect((await store.readSnapshots(two)).map((s) => s.version)).toEqual([1]);
      // With 2-10 tested again, Level 2 freezes again.
      await withTestRows(store, two, {});
      expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
    }, 120_000);

    it("refuses a link into a frozen level that was moved to this level's place on the ladder or above it", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {}, untestedTen);
      expect(await freeze(two)).toMatchObject({ ok: true });
      await moveLevel(store, two, 40);
      const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toEqual({ ok: false, problems: [
        "Topic 3-5 builds on 2-10, and the frozen Level 2 is not below this level on the ladder: a topic builds only on topics of the levels below.",
      ] });
      expect(await store.readSnapshots(three)).toEqual([]);
    }, 120_000);

    it("refuses to freeze a level moved above a frozen level that builds on it, even with the linked topic tested, and the write refuses it too", async () => {
      const { store, tables } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
      const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toMatchObject({ ok: true });

      // Level 3 at position 3 builds on 2-10, so Level 2 at position 40 would sit above a level that builds on it: the
      // write of the move is refused, and a row moved there before that check (put in the table) is refused at the freeze.
      expect(await editLevel(store, two, { position: 40 })).toMatchObject({ ok: false, problem: expect.stringContaining("3-5 -> 2-10") });
      const moved = tables.levels.get(two)!;
      moved.row = { ...moved.row, position: 40 };
      expect(await freeze(two)).toEqual({ ok: false, test: expect.any(Array), problems: [
        "Topic 3-5 of the frozen Level 3 builds on 2-10, and the frozen Level 3 is not above this level on the ladder: a topic builds only on topics of the levels below.",
      ] });
      expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(two), 2))).toEqual({ ok: false, problem:
        `bank level ${two}: these builds-on links of other frozen levels come from a level that is not above this level on the ladder: 3-5 -> 2-10` });
      expect((await store.readSnapshots(two)).map((s) => s.version)).toEqual([1]);
      // Back at position 2, below Level 3, with 2-10 tested, Level 2 freezes again.
      await moveLevel(store, two, 2);
      expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
    }, 120_000);

    it("refuses at the write a link into a frozen level moved above this level, even to a tested topic, and keeps a link into a frozen level below by place even when its name is higher", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true });
      await moveLevel(store, two, 40);
      const three = await namedLevel(store, "3", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await store.writeSnapshot(flaggedWriteOf(await store.readLevel(three), 1))).toEqual({ ok: false, problem:
        `bank level ${three}: these builds-on links do not point to a tested topic of a frozen level below this level on the ladder: 3-5 -> 2-10` });
      expect(await store.readSnapshots(three)).toEqual([]);

      // Level 4 at position 50 sits above Level 2 at position 40, so a link of it to 2-10 holds, though 2 < 4 by name too;
      // and Level 1 frozen at position 60 may build on Level 4 below it, though 4 is a higher name than 1.
      const four = await namedLevel(store, "4", { 5: ["2-10"] }, (draft) => withOwnPrompts(draft, "L4"));
      await moveLevel(store, four, 50);
      expect(await freeze(four)).toMatchObject({ ok: true });
      const one = await namedLevel(store, "1", { 5: ["4-3"] }, (draft) => withOwnPrompts(draft, "L1"));
      await moveLevel(store, one, 60);
      expect(await freeze(one)).toMatchObject({ ok: true });
    }, 120_000);

    it("refuses a move or retirement of a frozen level that would break a frozen builds-on link, and allows one that keeps every link pointing down", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true });
      const three = await namedLevel(store, "3", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toMatchObject({ ok: true });
      const fromAbove = `bank level ${two}: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: 3-5 -> 2-7`;
      const pointsDown = `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-5 -> 2-7`;

      // The target Level 2 moved to the place of Level 3 or above it, and Level 3 moved to the place of Level 2 or below.
      for (const position of [3, 40]) expect(await editLevel(store, two, { position })).toEqual({ ok: false, problem: fromAbove });
      for (const position of [2, 1]) expect(await editLevel(store, three, { position })).toEqual({ ok: false, problem: pointsDown });
      expect((await store.readLevels()).map((level) => [level.display_name, level.position])).toEqual([["2", 2], ["3", 3]]);
      // Moves that keep Level 2 below Level 3 are written.
      expect(await editLevel(store, two, { position: 1 })).toMatchObject({ ok: true });
      expect(await editLevel(store, three, { position: 30 })).toMatchObject({ ok: true });
      expect(await editLevel(store, two, { position: 29 })).toMatchObject({ ok: true });

      // Level 2 cannot be retired while Level 3 builds on it, by its name now or, renamed, by the name of its snapshot.
      const retiring = `bank level ${two}: it cannot be retired while frozen levels build on it: 3-5 -> 2-7`;
      expect(await editLevel(store, two, { status: "retired" })).toEqual({ ok: false, problem: retiring });
      expect(await editLevel(store, two, { display_name: "1" })).toMatchObject({ ok: true });
      expect(await editLevel(store, two, { status: "retired" })).toEqual({ ok: false, problem: retiring });
      // Nothing builds on Level 3, so it retires; then nothing frozen builds on Level 2, so it retires too.
      expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });
      expect(await editLevel(store, two, { status: "retired" })).toMatchObject({ ok: true });

      // A level with no snapshot moves and retires freely, even where it would break the order of a frozen level's links.
      const four = await namedLevel(store, "4", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L4"));
      expect(await editLevel(store, four, { position: 0 })).toMatchObject({ ok: true });
      expect(await editLevel(store, four, { status: "retired" })).toMatchObject({ ok: true });
    }, 120_000);

    it("treats a link of a level's snapshot as its own only by the name it was frozen under, even after renames swap the names", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true });
      const three = await namedLevel(store, "3", { 5: ["2-7"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toMatchObject({ ok: true });
      // Level 2 is renamed "1" and Level 3 is renamed "2": 2-7 still names Level 2 by the name of its snapshot.
      expect(await editLevel(store, two, { display_name: "1" })).toMatchObject({ ok: true });
      expect(await editLevel(store, three, { display_name: "2" })).toMatchObject({ ok: true });
      const pointsDown = `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-5 -> 2-7`;
      expect(await editLevel(store, three, { position: 1 })).toEqual({ ok: false, problem: pointsDown });
      expect((await store.readLevels()).map((level) => [level.display_name, level.position])).toEqual([["1", 2], ["2", 3]]);
      expect(await editLevel(store, three, { position: 4 })).toMatchObject({ ok: true });
    }, 120_000);

    it("brings a frozen level back from retired only at a place, and with tested topics, that keep every frozen builds-on link", async () => {
      const { store } = makeStore();
      const freeze = (levelId: string) => freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      const two = await namedLevel(store, "2", {});
      expect(await freeze(two)).toMatchObject({ ok: true, version: 1 });
      const three = await namedLevel(store, "3", { 5: ["2-7"], 6: ["2-10"] }, (draft) => withOwnPrompts(draft, "L3"));
      expect(await freeze(three)).toMatchObject({ ok: true });
      expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });

      // With Level 3 retired, Level 2 freezes again with 2-10 untested, and retires.
      await withTestRows(store, two, { 10: undefined });
      expect(await freeze(two)).toMatchObject({ ok: true, version: 2 });
      expect(await editLevel(store, two, { status: "retired" })).toMatchObject({ ok: true });
      // Level 3 comes back while nothing it builds on is frozen and not retired.
      expect(await editLevel(store, three, { status: "draft" })).toMatchObject({ ok: true });

      // Level 2 back above Level 3 breaks the order; back below it, its latest snapshot leaves 2-10 untested.
      expect(await editLevel(store, two, { status: "draft", position: 50 })).toEqual({ ok: false, problem:
        `bank level ${two}: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: 3-5 -> 2-7, 3-6 -> 2-10` });
      expect(await editLevel(store, two, { status: "draft" })).toEqual({ ok: false, problem:
        `bank level ${two}: at this place on the ladder, these builds-on links of other frozen levels do not come from above it to a tested topic: 3-6 -> 2-10` });

      // Frozen again with 2-10 tested while retired, Level 2 comes back below Level 3.
      await withTestRows(store, two, {});
      expect(await freeze(two)).toMatchObject({ ok: true, version: 3 });
      expect(await editLevel(store, two, { status: "draft" })).toMatchObject({ ok: true });

      // Level 3 retired again, then back: below Level 2 its own links break the order; at its place they hold.
      expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });
      expect(await editLevel(store, three, { status: "draft", position: 1 })).toEqual({ ok: false, problem:
        `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-5 -> 2-7, 3-6 -> 2-10` });
      expect(await editLevel(store, three, { status: "draft" })).toMatchObject({ ok: true });

      // Level 3 retired once more, Level 2 freezes with 2-10 untested; Level 3 back points to a topic left untested.
      expect(await editLevel(store, three, { status: "retired" })).toMatchObject({ ok: true });
      await withTestRows(store, two, { 10: undefined });
      expect(await freeze(two)).toMatchObject({ ok: true, version: 4 });
      expect(await editLevel(store, three, { status: "draft" })).toEqual({ ok: false, problem:
        `bank level ${three}: at this place on the ladder, these builds-on links do not point to a tested topic of a frozen level below it: 3-6 -> 2-10` });
    }, 120_000);

    it("freezes a level with a maximum-length id and keeps the original level and sheet keys", async () => {
      const { store } = makeStore();
      const tag = freshTag();
      const draft = fullLevelDraft(tag);
      const longId = "long-level-".padEnd(64, "a");
      (draft.level as Rec).id = longId;
      expect(await importDraft(draft, store)).toMatchObject({ ok: true });
      await approveAll(store, longId);
      const result = await freezeLevel(store, longId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
      expect(result).toMatchObject({ ok: true, name: expect.stringMatching(/^[a-z0-9][a-z0-9-]{0,63}$/), snapshot: { level: { id: longId } } });
      if (!result.ok) throw new Error(result.problems.join("\n"));
      expect(recs(result.snapshot.sheets).map((s) => s.id)).toEqual(recs(draft.sheets).map((s) => s.id));
      expect(result.name).not.toBe(snapshotName(longId.slice(0, -1) + "b", 1));
      expect(result.name).not.toBe(snapshotName(longId, 2));
      expect(snapshotName("level-3", 1)).toBe("level-3-v1");
    });

    it("requires a default region while live story content remains in the working copy", async () => {
      const { store } = makeStore();
      const draft = await importedLevel(store, freshTag());
      const levelId = levelOf(draft);
      const rows = await store.readLevel(levelId);
      if (!rows.level) throw new Error("no level");
      expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level, default_region: null },
        topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
      const problem = "set a default region or retire its questions, scenarios and region packs";
      const renderer = fakeRenderer();
      expect(await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE })).toMatchObject({
        ok: false, problems: [expect.stringContaining(problem)],
      });
      expect(renderer.drawn.render).toEqual([]);
      expect(await store.writeSnapshot(writeOf(await store.readLevel(levelId), 1))).toMatchObject({
        ok: false, problem: expect.stringContaining(problem),
      });
      expect(await store.readSnapshots(levelId)).toEqual([]);
    });

    it("never lets an approval or a snapshot cover content that was not reviewed", async () => {
      const { store, tables } = makeStore();
      const tag = freshTag();
      const draft = await importedLevel(store, tag, { topics: 1 });
      const levelId = levelOf(draft);
      let rows = await store.readLevel(levelId);
      if (!rows.level) throw new Error("no level");
      const [sheet] = [...rows.sheets].sort((a, b) => a.position - b.position);
      const changed = structuredClone(sheet.content) as Rec;
      (changed.front as Rec).instruction = "Changed after the approval.";
      const edit = (sheets: typeof rows.sheets) => store.writeLevel({ expected: rows.version, level: rows.level!, topics: [], questions: [], scenarios: [], regionPacks: [], sheets });

      // An edit that keeps its revision, or takes a lower one, is refused; a change of state alone is not.
      expect(await edit([{ ...sheet, content: changed as typeof sheet.content }])).toMatchObject({ ok: false, problem: expect.stringContaining("an edit needs a new revision") });
      expect(await edit([{ ...sheet, revision: 0 }])).toMatchObject({ ok: false, problem: expect.stringContaining("would go back from revision 1 to 0") });
      // A review of a revision the item is not at is refused by the store too, not only by reviewItem.
      const future = { level_id: levelId, item_kind: "sheet" as const, item_key: sheet.sheet_id, revision: 2, reviewer: "Test reviewer", decision: "approved" as const, comment: null };
      expect(await store.addReview(future)).toMatchObject({ ok: false, problem: expect.stringContaining("is not a live item at revision 2") });
      expect((await store.readReviews(levelId)).some((r) => r.revision === 2)).toBe(false);

      // A snapshot write must be the approved working copy, item for item: sheets, word problems, topics and the header.
      rows = await store.readLevel(levelId);
      const write = writeOf(rows, 1);
      const other = write.items.filter((item) => item.kind === "sheet")[1];
      const swapped: [SnapshotItemKind, (item: SnapshotItemRow) => SnapshotItemRow][] = [
        ["sheet", (item) => ({ ...item, content: { ...other.content, id: item.key } })],
        ["question", (item) => ({ ...item, content: { ...item.content, difficulty: 9 } })],
        ["scenario", (item) => ({ ...item, content: { ...item.content, place: "a changed place" } })],
        ["region_pack", (item) => ({ ...item, content: { ...item.content, spelling: {} } })],
        ["topic", (item) => ({ ...item, content: { ...item.content, title: "A changed title" } })],
        ["level", (item) => ({ ...item, content: { ...item.content, level: { id: levelId, name: "4" } } })],
        ["sheet", (item) => ({ ...item, position: item.position + 1 })],
      ];
      for (const [kind, change] of swapped) {
        expect(await store.writeSnapshot(tampered(write, kind, change))).toMatchObject({ ok: false, problem: expect.stringContaining("is not the approved working copy") });
      }
      // The exact items with a false hash are refused: an item hash, the manifest hash and the content hash.
      const falseItem = { ...write, items: write.items.map((item, i) => (i === 1 ? { ...item, hash: "b".repeat(64) } : item)) };
      expect(await store.writeSnapshot(falseItem)).toMatchObject({ ok: false, problem: expect.stringContaining(`the hash of these snapshot items is not the hash of their content: ${write.items[1].kind} "${write.items[1].key}"`) });
      expect(await store.writeSnapshot({ ...write, manifestHash: "c".repeat(64) })).toMatchObject({ ok: false, problem: expect.stringContaining("the manifest hash is not the hash of the snapshot items") });
      expect(await store.writeSnapshot({ ...write, contentHash: "a".repeat(64) })).toMatchObject({ ok: false, problem: expect.stringContaining("the content hash is not the hash of the snapshot") });
      expect(await store.readSnapshots(levelId)).toEqual([]);
      const first = await store.writeSnapshot(write);
      if (!first.ok) throw new Error(first.problem);

      // Two concurrent writes of the next version: one is written, the other is refused.
      const both = await Promise.all([store.writeSnapshot(writeOf(rows, 2)), store.writeSnapshot(writeOf(rows, 2, `${levelId}-v2b`))]);
      expect(both.filter((one) => one.ok)).toHaveLength(1);
      expect(both.find((one) => !one.ok)).toMatchObject({ problem: expect.stringContaining("version 2 is taken") });
      expect((await store.readSnapshots(levelId)).map((s) => s.version)).toEqual([1, 2]);

      // A book read refuses items added to a snapshot after its freeze (the database refuses the insert itself).
      const sheetIds = [sheet.sheet_id];
      const part = await readBookSnapshot(store, first.snapshotId, sheetIds);
      if (!part.ok) throw new Error(part.problem);
      expect(part.whole).toEqual({ id: write.name, hash: write.contentHash, partHash: hashOf(part.snapshot) });

      // The book of that part records the whole snapshot; a part changed after the read is refused, though it names it.
      const book = { bookId: `book-${tag}`, childId: "invented-child", sheets: [{ sheetId: sheet.sheet_id, attempt: 1, startsDay: true, qr: { front: "invented-front", back: "invented-back" } }] };
      expect(planBook({ snapshot: part.snapshot, book, whole: part.whole })).toMatchObject({ ok: true, snapshot: { id: write.name, hash: write.contentHash } });
      const changedPart = structuredClone(part.snapshot);
      (recs(changedPart.sheets)[0].front as Rec).instruction = "Changed after the read.";
      expect(planBook({ snapshot: changedPart, book, whole: part.whole })).toEqual({ ok: false, problems: [`The part of snapshot "${write.name}" is not the part that was read and checked against it.`] });

      const frozenRows = tables.snapshotItems.get(first.snapshotId) ?? [];
      // A changed item with a true hash of its own is not the item that the manifest lists.
      const question = frozenRows.find((item) => item.kind === "question")!;
      const changedQuestion = { ...question, content: { ...question.content, difficulty: 9 }, hash: hashOf({ ...question.content, difficulty: 9 }) };
      tables.snapshotItems.set(first.snapshotId, frozenRows.map((item) => (item === question ? changedQuestion : item)));
      expect(await readBookSnapshot(store, first.snapshotId, sheetIds)).toMatchObject({ ok: false, problem: expect.stringContaining("do not match its manifest") });
      const pack = frozenRows.find((item) => item.kind === "region_pack");
      if (!pack) throw new Error("no region pack");
      const extraPack = { ...pack, key: "XX", position: 9, content: { ...pack.content, id: "XX" }, hash: hashOf({ ...pack.content, id: "XX" }) };
      tables.snapshotItems.set(first.snapshotId, [...frozenRows, extraPack]);
      expect(await readBookSnapshot(store, first.snapshotId, sheetIds)).toMatchObject({ ok: false, problem: expect.stringContaining("do not match its manifest") });
      const extraSheet = { ...frozenRows.find((item) => item.kind === "sheet")!, key: "added-later", position: 99 };
      extraSheet.content = { ...extraSheet.content, id: "added-later" };
      extraSheet.hash = hashOf(extraSheet.content);
      tables.snapshotItems.set(first.snapshotId, [...frozenRows, extraSheet]);
      expect(await readBookSnapshot(store, first.snapshotId, ["added-later"])).toMatchObject({ ok: false, problem: expect.stringContaining("do not match its manifest") });
      tables.snapshotItems.set(first.snapshotId, frozenRows);
      expect(await readBookSnapshot(store, first.snapshotId, ["no-such-sheet"])).toMatchObject({ ok: false, problem: expect.stringContaining('has no sheet "no-such-sheet"') });

      // A deleted row that comes back must take a revision above every review of its key.
      const levelNow = await store.readLevel(levelId);
      tables.sheets.delete(sheet.sheet_id);
      const back = await store.writeLevel({ expected: levelNow.version, level: levelNow.level!, topics: [], questions: [], scenarios: [], regionPacks: [], sheets: [{ ...sheet, content: changed as typeof sheet.content }] });
      expect(back).toMatchObject({ ok: false, problem: expect.stringContaining("comes back at revision 1") });
    }, 60_000);
  });
}

runFreezeContract("memory", () => { const store = memoryBankStore(); return { store, tables: store.tables }; });
runFreezeContract("Supabase (fake PostgREST)", () => { const fake = fakeBankSupabase(); return { store: supabaseBankStore(fake.db), tables: fake.memory.tables, calls: fake.calls }; });

describe("snapshot reads past the PostgREST row cap", () => {
  it("keeps snapshots in request order across an item page and a second ID batch", async () => {
    const fake = fakeBankSupabase();
    const draft = withExtraQuestions(fullLevelDraft(freshTag(), { topics: 1 }), 70);
    const imported = await importDraft(draft, fake.memory);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    await approveAll(fake.memory, levelOf(draft));
    const rows = await fake.memory.readLevel(levelOf(draft));
    const ids: string[] = [];
    for (let version = 1; version <= 17; version++) {
      const written = await fake.memory.writeSnapshot(writeOf(rows, version));
      if (!written.ok) throw new Error(written.problem);
      ids.push(written.snapshotId);
    }
    ids.reverse();
    const group = await readSnapshotGroup(supabaseBankStore(fake.db), ids);
    expect(fake.calls.filter(call => call === "GET /rest/v1/bank_snapshot_items?0")).toHaveLength(2);
    expect(fake.calls).toContain("GET /rest/v1/bank_snapshot_items?1000");
    expect(group).toEqual(await Promise.all(ids.map(id => readSnapshot(fake.memory, id))));
  });

  it("reads a snapshot of more than 1,000 items whole and for one book, with a question from the second page", async () => {
    const fake = fakeBankSupabase();
    const store = supabaseBankStore(fake.db);
    const draft = withExtraQuestions(fullLevelDraft(freshTag(), { topics: 1 }), 1000);
    const imported = await importDraft(draft, store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const levelId = levelOf(draft);
    await approveAll(store, levelId);
    const write = writeOf(await store.readLevel(levelId), 1);
    expect(write.items.length).toBeGreaterThan(1000);
    const written = await store.writeSnapshot(write);
    if (!written.ok) throw new Error(written.problem);
    fake.calls.length = 0;
    const whole = await readSnapshot(store, written.snapshotId);
    if (!whole.ok) throw new Error(whole.problem);
    expect(recs(whole.snapshot.questions).map((q) => q.id)).toContain("extra-1000");
    const sheetId = String(recs(draft.sheets)[0].id);
    const part = await readBookSnapshot(store, written.snapshotId, [sheetId]);
    if (!part.ok) throw new Error(part.problem);
    expect(recs(part.snapshot.questions)).toHaveLength(recs(whole.snapshot.questions).length);
    expect(recs(part.snapshot.questions).map((q) => q.id)).toContain("extra-1000");
    expect(part.whole).toEqual({ id: write.name, hash: write.contentHash, partHash: hashOf(part.snapshot) });
    // The second page of the whole read, of the book's items that are not sheets, and of the manifest.
    expect(fake.calls.filter((call) => call.startsWith("GET /rest/v1/bank_snapshot_items?1000"))).toHaveLength(3);

    expect(await readSnapshotGroup(store, [written.snapshotId])).toEqual([whole]);

    // An aborted read stops before its next page.
    fake.calls.length = 0;
    const stop = new AbortController();
    fake.onRequest = (call) => { if (call.startsWith("GET /rest/v1/bank_snapshot_items")) stop.abort(); };
    await expect(store.readSnapshotItems(written.snapshotId, undefined, stop.signal)).rejects.toThrow();
    expect(fake.calls.filter((call) => call.startsWith("GET /rest/v1/bank_snapshot_items"))).toHaveLength(1);
  }, 120_000);
});

describe("the checks of a freeze", () => {
  it("refuses a level of 19 topics in plain words, before anything is drawn", async () => {
    const store = memoryBankStore();
    const draft = await importedLevel(store, freshTag(), { topics: 19 });
    const renderer = fakeRenderer();
    expect(await freezeLevel(store, levelOf(draft), { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE })).toEqual({ ok: false, problems: ["The level has 19 topics and a full level has 20."] });
    expect(renderer.drawn.render).toEqual([]);
  });

  it("refuses, before it draws, a working copy other than the one the caller checked, and freezes the checked one", async () => {
    const store = memoryBankStore();
    const levelId = levelOf(await importedLevel(store, freshTag()));
    const checked = copyToken(await store.readLevel(levelId));
    if (!checked) throw new Error("no level");
    const rows = await store.readLevel(levelId);
    const written = await store.writeLevel({ expected: rows.version, level: rows.level!, topics: [{ ...rows.topics[0], title: "A new title" }], sheets: [], questions: [], scenarios: [], regionPacks: [] });
    expect(written.ok).toBe(true);
    const renderer = fakeRenderer();
    expect(await freezeLevel(store, levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE, expectedCopy: checked })).toEqual({
      ok: false, problems: ["The level changed since the page read it, so this freeze would save content that was not checked. Reload the page, run the check again, and then freeze."],
    });
    expect(renderer.drawn.render).toEqual([]);
    expect(await store.readSnapshots(levelId)).toEqual([]);

    const sent: string[] = [];
    const frozen = await freezeLevel(store, levelId, { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE, expectedCopy: copyToken(await store.readLevel(levelId))!, onWrite: (hash) => sent.push(hash) });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(sent).toEqual([frozen.hash]);
    expect((await store.readSnapshots(levelId)).map((s) => s.content_hash)).toEqual([frozen.hash]);
  }, 60_000);

  it("refuses a reference to a question that the level does not have", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag);
    await editSheet(store, levelOf(draft), sheetIdOf(tag, STORY_AT.topic, STORY_AT.sheet), (content) => {
      ((content.front as Rec).rows as Rec[])[0].limits = { questions: ["no-such-question"] };
    });
    await approveAll(store, levelOf(draft));
    const result = await freezeLevel(store, levelOf(draft), { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    expect(result.ok ? "" : result.problems.join("\n")).toMatch(/no-such-question/);
  });

  it("refuses a row that is easier than the row above it", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = await importedLevel(store, tag);
    const id = sheetIdOf(tag, 5, 5);
    const mul = recs(draft.sheets)[0].front as Rec;
    await editSheet(store, levelOf(draft), id, (content) => {
      const [noCarry] = recs(mul.rows);
      const oneCarry = recs(((recs(fullLevelDraft(tag).sheets)[0].back as Rec).rows))[0];
      (content.front as Rec).rows = [{ ...oneCarry, id: "harder", items: 1 }, { ...noCarry, id: "easier", items: 1 }].map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "basis")));
    });
    await approveAll(store, levelOf(draft));
    const result = await freezeLevel(store, levelOf(draft), { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    expect(result.ok ? [] : result.problems).toContain(`Sheet "${id}", front side, row "easier": this row is easier than the row above it.`);
  });

  it("refuses a level name that is not a level, a missing level and a freeze with no person", async () => {
    const store = memoryBankStore();
    const draft = await importedLevel(store, freshTag());
    const options = { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE };
    expect(await freezeLevel(store, "synth-test-none", options)).toEqual({ ok: false, problems: ['There is no bank level "synth-test-none".'] });
    expect(await freezeLevel(store, levelOf(draft), { ...options, frozenBy: " " })).toMatchObject({ ok: false });
    const level = store.tables.levels.get(levelOf(draft));
    if (!level) throw new Error("no level");
    level.row.display_name = "Calc 3";
    expect(await freezeLevel(store, levelOf(draft), options)).toEqual({ ok: false, problems: [`Level "${levelOf(draft)}" is named "Calc 3", and a level name must be a number from 1 to 99, Calc 1 or Calc 2.`] });
  });

  it("freezes a topic whose title is the word basis: only a property named basis is a note", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = withSentinelNotes(fullLevelDraft(tag));
    recs(draft.topics)[0].title = "basis";
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    await approveAll(store, levelOf(draft));
    const frozen = await freezeLevel(store, levelOf(draft), { renderer: quickRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    expect(recs(frozen.snapshot.topics)[0].title).toBe("basis");
    expect(JSON.stringify(frozen.snapshot)).not.toContain(SENTINEL);
  }, 60_000);

  it("asks a test row of an expression topic for the workbook skill it stands for, and a source sheet of its own topic", () => {
    const tag = "expr";
    const draft = withDisplayCodes(fullLevelDraft(tag), "3");
    const row = recs((recs(draft.sheets)[0].front as Rec).rows)[0];
    Object.assign(row, { shape: "alg.polynomial", limits: { first: { min: 2, max: 4 }, second: { min: 2, max: 4 }, operation: "any" } });
    const problemsWith = (rows: Rec[]) => { recs(draft.topics)[0].test = rows; return testReport(draft).problems; };
    const [facts] = TEST_ROWS[1];
    expect(problemsWith([facts])).toEqual(['Topic 3-1, test row "test-1-1": the topic teaches an expression skill (alg.polynomial), so the row names the skill it stands for in standsFor.']);
    expect(problemsWith([{ ...facts, standsFor: "alg.polynomial" }])).toEqual([]);
    expect(problemsWith([{ ...facts, standsFor: "fact.sub" }])).toEqual(['Topic 3-1, test row "test-1-1": it stands for "fact.sub", which no sheet of the topic teaches.']);
    const other = sheetIdOf(tag, 2, 2);
    expect(problemsWith([{ ...facts, standsFor: "alg.polynomial", fromSheet: other }])).toEqual([`Topic 3-1, test row "test-1-1": it is taken from the sheet "${other}", which is not a sheet of the topic.`]);
    expect(problemsWith([{ ...facts, standsFor: "alg.polynomial", fromSheet: sheetIdOf(tag, 1, 2) }])).toEqual([]);
  });

  it("computes display codes from positions: topic 11, sheet 3 is \"3-11\" on page 205", () => {
    expect(displayCode("3", 11)).toBe("3-11");
    expect(frontPage(10 * 10 + 2)).toBe(205);
    expect([frontPage(0), frontPage(199)]).toEqual([1, 399]);
    const coded = withDisplayCodes(fullLevelDraft("dc"), "7");
    expect(recs(coded.topics)[10].code).toBe("7-11");
    expect(recs(coded.sheets).find((s) => s.id === sheetIdOf("dc", 11, 3))?.firstPage).toBe(205);
  });
});

describe("reviews", () => {
  it("names a missing approval, a rejection, a request for changes and a stale approval in plain words", async () => {
    const store = memoryBankStore();
    const tag = freshTag();
    const draft = withSentinelNotes(fullLevelDraft(tag, { topics: 1 }));
    await importDraft(draft, store);
    const levelId = levelOf(draft);
    const rows = await store.readLevel(levelId);
    const [first, second, third] = rows.sheets.map((s) => s.sheet_id).sort();
    const review = (key: string, revision: number, decision: ReviewDecision) => reviewItem(store, { level_id: levelId, item_kind: "sheet", item_key: key, revision, reviewer: "Ana", decision, comment: null });
    expect(await review(first, 1, "approved")).toMatchObject({ ok: true });
    expect(await review(second, 1, "approved")).toMatchObject({ ok: true });
    expect(await review(second, 1, "rejected")).toMatchObject({ ok: true });
    expect(await review(third, 1, "approved")).toMatchObject({ ok: true });
    expect(await review(third, 1, "changes_requested")).toMatchObject({ ok: true });
    const problems = approvalProblems(rows, await store.readReviews(levelId));
    expect(problems).toContain(`Sheet "${second}" (revision 1) was rejected by Ana: fix it, then approve revision 1.`);
    expect(problems).toContain(`Sheet "${third}" (revision 1) needs changes, asked by Ana: fix it, then approve revision 1.`);
    expect(problems.some((p) => p.includes(`"${first}"`))).toBe(false);
    expect(problems).toContain(`Region pack "CA" (revision 1) is not approved.`);
  });

  it("refuses a review of an old revision, of an unknown or retired item, and with no reviewer", async () => {
    const store = memoryBankStore();
    const draft = fullLevelDraft(freshTag(), { topics: 1 });
    await importDraft(withExtraQuestions(draft, 1, "dropped"), store);
    await importDraft(draft, store);
    const levelId = levelOf(draft);
    expect(await reviewItem(store, { level_id: levelId, item_kind: "question", item_key: "dropped-1", revision: 2, reviewer: "Ana", decision: "approved", comment: null }))
      .toMatchObject({ ok: false, problem: expect.stringContaining("is not an item of level") });
    const base = { level_id: levelId, item_kind: "question" as const, item_key: String(recs(draft.questions)[0].id), revision: 1, reviewer: "Ana", decision: "approved" as const, comment: null };
    expect(await reviewItem(store, { ...base, revision: 2 })).toEqual({ ok: false, problem: `Question "${base.item_key}" is at revision 1, not revision 2: review the current revision.` });
    expect(await reviewItem(store, { ...base, item_key: "no-such-question" })).toMatchObject({ ok: false, problem: expect.stringContaining("is not an item of level") });
    expect(await reviewItem(store, { ...base, reviewer: "  " })).toMatchObject({ ok: false });
    expect(await store.readReviews(levelId)).toEqual([]);
  });
});

describe("snapshot items", () => {
  it("keeps the content of each item with its hash, and refuses a snapshot that holds a note", () => {
    const snapshot = { format: 1, id: "x-v1", level: { id: "x", name: "3" }, topics: [{ id: "t", code: "3-1", title: "T", sheets: ["s"] }], sheets: [{ id: "s", firstPage: 1 }] };
    const items = snapshotItems(snapshot);
    expect(items.map((i) => [i.kind, i.key, i.position])).toEqual([["level", "x", 0], ["topic", "t", 0], ["sheet", "s", 0]]);
    expect(manifestHash([...items].reverse())).toBe(manifestHash(items));
    expect(() => snapshotItems({ ...snapshot, sheets: [{ id: "s", firstPage: 1, basis: { note: SENTINEL } }] })).toThrow(/may not hold "basis"/);
    expect(() => snapshotItems({ ...snapshot, sheets: [{ id: "s", firstPage: 1, front: { rows: [{ id: "r", limits: { basis: "x" } }] } }] })).toThrow(/may not hold "basis"/);
    expect(snapshotItems({ ...snapshot, topics: [{ id: "t", code: "3-1", title: "basis", sheets: ["s"] }] })).toHaveLength(3);
  });

  it("refuses an item with a note in the memory store, as the database check does", async () => {
    const store = memoryBankStore();
    const draft = await importedLevel(store, freshTag(), { topics: 1 });
    const rows = await store.readLevel(levelOf(draft));
    const write = {
      levelId: levelOf(draft), expected: String(rows.version), version: 1, name: "x-v1", frozenBy: "Test admin", minEngineVersion: "x", contentHash: "0".repeat(64), manifestHash: "0".repeat(64),
      items: [...rows.sheets.map((s, i) => ({ kind: "sheet" as const, key: s.sheet_id, position: i, content: { basis: { note: SENTINEL } }, hash: "0".repeat(64) }))],
    };
    const live = await store.readLevel(levelOf(draft));
    const more: [SnapshotItemKind, string][] = [...live.questions.map((q): [SnapshotItemKind, string] => ["question", q.id]), ...live.scenarios.map((s): [SnapshotItemKind, string] => ["scenario", s.id]), ...live.regionPacks.map((p): [SnapshotItemKind, string] => ["region_pack", p.id])];
    const items = [...write.items, ...more.map(([kind, key], i) => ({ kind, key, position: i, content: {}, hash: "0".repeat(64) }))];
    await expect(store.writeSnapshot({ ...write, items })).rejects.toThrow(/bank_snapshot_items_content_check/);
    expect(store.tables.snapshots.size).toBe(0);
  });
});

it("refuses an otherwise approved full story level if either launch pack or its school conventions are missing", async () => {
  const store = memoryBankStore();
  const tag = freshTag();
  const draft = fullLevelDraft(tag);
  const [canada] = recs(draft.regionPacks);
  Reflect.deleteProperty(canada, "clockFormat");
  Reflect.deleteProperty(canada.units as Rec, "mass");
  draft.regionPacks = [canada];
  // Remove the US-only question too, so an unresolved tag cannot mask the missing launch pack.
  draft.questions = recs(draft.questions).filter((q) => q.id !== "nickels-to-pennies");
  const result = await importDraft(draft, store);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  await approveAll(store, result.levelId);
  const renderer = fakeRenderer();

  expect(await freezeLevel(store, result.levelId, { renderer, frozenBy: "Test admin", checks: QUICK_FREEZE })).toEqual({
    ok: false,
    problems: [
      'Region pack "CA": a full level needs units.mass.',
      'Region pack "CA": a full level needs clockFormat.',
      'A full level with word problems needs region pack "US".',
    ],
  });
  expect(await store.readSnapshots(result.levelId)).toEqual([]);
  expect(renderer.drawn.render).toEqual([]);
});
