import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkDraft } from "./draft";
import { importDraft, planImport, runBankImport } from "./import-draft";
import { memoryBankStore } from "./memory-store";
import { fakeBankSupabase, named, synthDraft, withExtraQuestions } from "./store.fixtures";
import { BANK_PAGE_ROWS, supabaseBankStore } from "./supabase-store";
import type { BankStore, LevelRows } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];

let tagCount = 0;
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const freshTag = () => `${RUN}${++tagCount}`;

function revisions(rows: LevelRows): Record<string, number> {
  return Object.fromEntries([
    ...rows.sheets.map((r) => [`sheet:${r.sheet_id}`, r.revision]),
    ...rows.questions.map((r) => [`question:${r.id}`, r.revision]),
    ...rows.scenarios.map((r) => [`scenario:${r.id}`, r.revision]),
    ...rows.regionPacks.map((r) => [`pack:${r.id}`, r.revision]),
  ]);
}

const isEmpty = (rows: LevelRows) =>
  rows.level === null && [rows.topics, rows.sheets, rows.questions, rows.scenarios, rows.regionPacks].every((list) => list.length === 0);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const one of Object.values(value)) deepFreeze(one);
    Object.freeze(value);
  }
  return value;
}

const levelOf = (draft: Rec) => String((draft.level as Rec).id);

function runBankStoreContract(name: string, makeStore: () => BankStore, timeout = 30_000) {
  const draftFor = (make: (tag: string) => Rec = synthDraft) => make(freshTag());

  describe(`the ${name} bank store`, () => {
    it("imports a draft file kept outside git and reads it back field for field, with notes outside the content", async () => {
      const store = makeStore();
      const draft = draftFor();
      const folder = mkdtempSync(join(tmpdir(), "bank-draft-"));
      try {
        const file = join(folder, "draft.json");
        writeFileSync(file, JSON.stringify(draft));
        const result = await runBankImport(file, store);
        expect(result).toMatchObject({ ok: true, levelId: levelOf(draft), counts: { added: 20, changed: 0, unchanged: 0, retired: 0 } });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(draft);
      const rows = await store.readLevel(levelOf(draft));
      expect(Object.values(revisions(rows)).every((r) => r === 1)).toBe(true);
      expect(rows.sheets.map((s) => [s.position, s.kind, s.status]).sort()).toEqual([[0, "practice", "draft"], [1, "practice", "draft"], [2, "word", "draft"]]);
      for (const sheet of rows.sheets) expect(JSON.stringify(sheet.content)).not.toContain('"basis"');
      const story = rows.sheets.find((s) => s.kind === "word");
      expect(story?.basis).toEqual({ sheet: { note: "Invented sheet: word problems." }, rows: { "one-step": { note: "Invented row: one step, one of them a half." } } });
    }, timeout);

    it("lists every level with its name, place on the ladder and state, lowest place first", async () => {
      const store = makeStore();
      const [top, high, low] = [named(draftFor(), "12"), named(draftFor(), "9"), named(draftFor(), "2")];
      for (const draft of [top, high, low]) await importDraft(draft, store);
      const listed = async () => (await store.readLevels()).map((level) => level.display_name);
      expect(await listed()).toEqual(["2", "9", "12"]);
      const rows = await store.readLevel(levelOf(high));
      if (!rows.level) throw new Error("no level");
      expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level, display_name: "Calc 1", position: 13 }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
      expect(await store.readLevels()).toEqual([
        { id: levelOf(low), display_name: "2", position: 2, status: "draft" },
        { id: levelOf(top), display_name: "12", position: 12, status: "draft" },
        { id: levelOf(high), display_name: "Calc 1", position: 13, status: "draft" },
      ]);
    }, timeout);

    it("keeps every revision on a re-import with no change", async () => {
      const store = makeStore();
      const draft = draftFor();
      await importDraft(draft, store);
      const before = await store.readLevel(levelOf(draft));
      expect(await importDraft(draft, store)).toMatchObject({ ok: true, counts: { added: 0, changed: 0, unchanged: 20, retired: 0 } });
      const after = await store.readLevel(levelOf(draft));
      expect(revisions(after)).toEqual(revisions(before));
      expect(after.version).not.toEqual(before.version);
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(draft);
    }, timeout);

    it("keeps the groups of a draft's level and its topics' builds-on links, and a later draft replaces them", async () => {
      const store = makeStore();
      const draft = draftFor();
      (draft.level as Rec).groups = [{ keyTopic: 1 }];
      recs(draft.topics)[0].buildsOn = ["2-18", "1-20"];
      expect(await importDraft(draft, store)).toMatchObject({ ok: true });
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(draft);
      const without = structuredClone(draft);
      Reflect.deleteProperty(without.level as Rec, "groups");
      Reflect.deleteProperty(recs(without.topics)[0], "buildsOn");
      expect(await importDraft(without, store)).toMatchObject({ ok: true, counts: { added: 0, changed: 0, retired: 0 } });
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(without);
    }, timeout);

    it("keeps the test rows of a draft's topics, refuses a tested flag in a draft, and a later draft replaces the rows", async () => {
      const store = makeStore();
      const draft = draftFor();
      recs(draft.topics)[0].test = [
        { id: "sevens", shape: "fact.mul", limits: { tables: [7], second: { min: 0, max: 10 }, result: { min: 0, max: 100 }, order: "mixed" }, form: "number" },
        { id: "typed", prompt: "3/4 - 1/4 =", entries: [{ by: "Ana", answer: ["1", "2"] }, { by: "Ben", answer: ["1", "2"] }], form: "fraction", lowestTerms: true },
      ];
      expect(await importDraft(draft, store)).toMatchObject({ ok: true });
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(draft);
      const flagged = structuredClone(draft);
      recs(flagged.topics)[0].tested = true;
      expect(await importDraft(flagged, store)).toEqual({ ok: false, problems: [`Topic "${String(recs(draft.topics)[0].id)}": tested is set by the freeze, so a draft leaves it out.`] });
      const without = structuredClone(draft);
      Reflect.deleteProperty(recs(without.topics)[0], "test");
      expect(await importDraft(without, store)).toMatchObject({ ok: true, counts: { added: 0, changed: 0, retired: 0 } });
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(without);
    }, timeout);

    it("bumps the revision of each edited sheet, question and scenario, and of nothing else", async () => {
      const store = makeStore();
      const draft = draftFor();
      await importDraft(draft, store);
      const before = revisions(await store.readLevel(levelOf(draft)));
      const edited = structuredClone(draft);
      const sheet = recs(edited.sheets)[0];
      (sheet.front as Rec).instruction = "Multiply. Begin with the ones.";
      recs(edited.questions)[0].difficulty = 2;
      recs(edited.scenarios)[1].basis = { note: "Invented scenario, checked again." };
      expect(await importDraft(edited, store)).toMatchObject({ ok: true, counts: { added: 0, changed: 3, unchanged: 17, retired: 0 } });
      const after = revisions(await store.readLevel(levelOf(draft)));
      const bumped = [`sheet:${String(sheet.id)}`, `question:${String(recs(edited.questions)[0].id)}`, `scenario:${String(recs(edited.scenarios)[1].id)}`];
      expect(after).toEqual({ ...before, ...Object.fromEntries(bumped.map((key) => [key, 2])) });
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(edited);
    }, timeout);

    it("retires a question that a later draft leaves out, keeps its row, and brings it back as a draft", async () => {
      const store = makeStore();
      const base = draftFor();
      const withCopy = withExtraQuestions(base, 1, "kept-copy");
      await importDraft(withCopy, store);
      expect(await importDraft(base, store)).toMatchObject({ ok: true, counts: { retired: 1, changed: 0 } });
      const retired = (await store.readLevel(levelOf(base))).questions.find((q) => q.id === "kept-copy-1");
      expect(retired).toMatchObject({ status: "retired", revision: 2 });
      expect(await store.exportLevelDraft(levelOf(base))).toStrictEqual(base);
      expect(await importDraft(withCopy, store)).toMatchObject({ ok: true, counts: { changed: 1, retired: 0 } });
      const back = (await store.readLevel(levelOf(base))).questions.find((q) => q.id === "kept-copy-1");
      expect(back).toMatchObject({ status: "draft", revision: 3 });
      expect(await store.exportLevelDraft(levelOf(base))).toStrictEqual(withCopy);
    }, timeout);

    it("refuses an invalid draft before any write, and leaves its input as it was", async () => {
      const store = makeStore();
      const bad = (change: (draft: Rec) => void) => {
        const draft = draftFor();
        change(draft);
        return deepFreeze(draft);
      };
      const drafts = [
        bad((d) => { ((recs(d.sheets)[0].front as Rec).rows as Rec[])[0].limits = { ...((((recs(d.sheets)[0].front as Rec).rows as Rec[])[0].limits) as Rec), basis: { note: "x" } }; }),
        bad((d) => { recs(d.sheets)[0].firstPage = 380; }),
        bad((d) => { d.sheets = [...recs(d.sheets)].reverse(); }),
        bad((d) => { recs(d.questions)[0].basis = "a note that is not an object"; }),
        bad((d) => { d.unknown = true; }),
        bad((d) => { recs(d.questions)[0].unit = "x".repeat(81); }),
        bad((d) => { recs(d.questions)[0].basis = { note: "bad\u0000nul" }; }),
        bad((d) => { recs(d.questions)[0].basis = { note: "bad\uD800surrogate" }; }),
        bad((d) => { recs(d.questions)[0].basis = { delta: -0 }; }),
      ];
      for (const draft of drafts) {
        const copy = structuredClone(draft);
        const result = await importDraft(draft, store);
        expect(result.ok).toBe(false);
        expect(result.ok ? [] : result.problems.length).toBeGreaterThan(0);
        expect(draft).toStrictEqual(copy);
        expect(isEmpty(await store.readLevel(levelOf(draft)))).toBe(true);
      }
      const good = draftFor();
      await importDraft(good, store);
      const before = await store.readLevel(levelOf(good));
      const broken = structuredClone(good);
      recs(broken.sheets)[1].firstPage = 2;
      expect((await importDraft(broken, store)).ok).toBe(false);
      expect(await store.readLevel(levelOf(good))).toStrictEqual(before);
    }, timeout);

    it("refuses a write made from a stale read, and a sheet id that another level owns", async () => {
      const store = makeStore();
      const draft = draftFor();
      await importDraft(draft, store);
      const stale = await store.readLevel(levelOf(draft));
      await importDraft(draft, store);
      const checked = checkDraft(draft);
      if (!checked.ok) throw new Error(checked.problems.join("\n"));
      expect(await store.writeLevel(planImport(stale, checked.rows).write)).toMatchObject({ ok: false, problem: expect.stringContaining("changed since it was read") });

      const other = structuredClone(draft);
      const otherLevel = `${levelOf(draft)}-b`;
      (other.level as Rec).id = otherLevel;
      expect(await importDraft(other, store)).toMatchObject({ ok: false, problems: [expect.stringContaining("belong to another level")] });
      expect(isEmpty(await store.readLevel(otherLevel))).toBe(true);
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(draft);
    }, timeout);

    it("does not inherit Object.prototype properties as row basis when a row is named constructor", async () => {
      const store = makeStore();
      const draft = draftFor();
      const sheet = recs(draft.sheets)[0];
      const frontRows = (sheet.front as Rec).rows as Rec[];
      const backRows = (sheet.back as Rec).rows as Rec[];
      frontRows[0].id = "constructor";
      delete frontRows[0].basis;
      backRows[0].basis = { note: "Real note on another row." };
      expect(await importDraft(draft, store)).toMatchObject({ ok: true });
      const exported = await store.exportLevelDraft(levelOf(draft));
      expect(exported).toStrictEqual(draft);
      const exportedRow = ((recs(exported!.sheets)[0].front as Rec).rows as Rec[])[0];
      expect(Object.hasOwn(exportedRow, "basis")).toBe(false);
    }, timeout);

    it(`reads a level with more than ${BANK_PAGE_ROWS} questions`, async () => {
      const store = makeStore();
      const draft = withExtraQuestions(draftFor(), BANK_PAGE_ROWS + 50);
      expect(await importDraft(draft, store)).toMatchObject({ ok: true });
      expect((await store.readLevel(levelOf(draft))).questions).toHaveLength(BANK_PAGE_ROWS + 57);
      expect(await store.exportLevelDraft(levelOf(draft))).toStrictEqual(draft);
    }, timeout * 4);
  });
}

runBankStoreContract("memory", memoryBankStore);
runBankStoreContract("Supabase (fake PostgREST)", () => supabaseBankStore(fakeBankSupabase().db));

describe("the Supabase bank store over PostgREST", () => {
  it("pages placement levels in position and id order, including unfrozen drafts, and refuses a truncated read", async () => {
    const fake = fakeBankSupabase();
    const { levels } = fake.memory.tables;
    const row = { config: {}, basis: null, default_region: null, display_name: "3", position: 3, status: "draft" } as const;
    const ids = Array.from({ length: BANK_PAGE_ROWS + 1 }, (_, i) => `level-${String(i).padStart(4, "0")}`);
    for (const id of ids.toReversed()) levels.set(id, { row: { ...row, id }, version: "v1" });
    levels.set("z-first", { row: { ...row, id: "z-first", position: 2, status: "live" }, version: "v1" });
    levels.set("retired", { row: { ...row, id: "retired", status: "retired" }, version: "v1" });
    levels.set("outside", { row: { ...row, id: "outside", display_name: "Calc 1" }, version: "v1" });
    const bank = supabaseBankStore(fake.db);
    const read = () => bank.readPlacementLevels?.(["3"]);
    fake.onRequest = (call) => {
      if (call === "GET /rest/v1/bank_levels?1000") levels.delete(ids[0]);
    };
    await expect(read()).rejects.toThrow("bank read levels: incomplete row read");
    fake.onRequest = undefined;
    levels.set(ids[0], { row: { ...row, id: ids[0] }, version: "v1" });
    fake.calls.length = 0;
    const rows = await read();
    expect(rows?.map(({ level }) => level.id)).toEqual(["z-first", ...ids]);
    expect(rows?.every(({ snapshot }) => snapshot === null)).toBe(true);
    expect(fake.calls).toEqual(["GET /rest/v1/bank_levels?0", "GET /rest/v1/bank_levels?1000"]);
  });

  it("reads in pages of 1,000 rows and sends one write", async () => {
    const fake = fakeBankSupabase();
    const store = supabaseBankStore(fake.db);
    const draft = withExtraQuestions(synthDraft(freshTag()), 1500);
    expect(await importDraft(draft, store)).toMatchObject({ ok: true });
    expect(fake.calls.filter((c) => c.startsWith("POST"))).toEqual(["POST /rest/v1/rpc/bank_write_level?"]);
    fake.calls.length = 0;
    await store.readLevel(levelOf(draft));
    expect(fake.calls.filter((c) => c.startsWith("GET /rest/v1/bank_questions"))).toEqual(["GET /rest/v1/bank_questions?0", "GET /rest/v1/bank_questions?1000"]);
  });

  it("retries readLevel when a concurrent write lands between bank_levels and child pages, returning one consistent snapshot", async () => {
    const fake = fakeBankSupabase();
    const store = supabaseBankStore(fake.db);
    const base = withExtraQuestions(synthDraft(freshTag()), 1005);
    expect(await importDraft(base, store)).toMatchObject({ ok: true });
    const updated = structuredClone(base);
    updated.id = "updated-draft-id";
    recs(updated.questions).push({ ...structuredClone(recs(base.questions)[0]), id: "aaa-inserted-mid-read", basis: { note: "Inserted between pages." } });

    let injected = false;
    fake.onRequest = async (call) => {
      if (!injected && call === "GET /rest/v1/bank_questions?1000") {
        injected = true;
        const savedHook = fake.onRequest;
        fake.onRequest = undefined;
        await importDraft(updated, fake.memory);
        fake.onRequest = savedHook;
      }
    };

    const rows = await store.readLevel(levelOf(base));
    expect(injected).toBe(true);
    const ids = rows.questions.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("aaa-inserted-mid-read");
    expect((rows.level?.config as Rec).draft).toMatchObject({ id: "updated-draft-id" });
  });
});
