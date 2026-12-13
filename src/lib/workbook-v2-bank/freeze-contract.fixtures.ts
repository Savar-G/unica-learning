// The freeze of a level from the working copy (UNI-242): approvals bound to one revision, display codes from positions,
// the checks of a full level, insert-only items with content only, and a book built from the stored snapshot that is
// byte for byte the book of the frozen file. One contract runs on the memory store and on the Supabase store over a fake
// PostgREST (with its 1,000-row cap). The live tables are probed in a rolled-back transaction (docs/workbook-v2-bank.md).
import { beforeEach, describe, expect, vi } from "vitest";
import type { Renderer } from "@/lib/workbook-v2/renderer";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { snapshotName } from "./freeze-level";
import { approveAll, fullLevelDraft, TEST_ROWS, withSentinelNotes } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { memoryBankStore, type MemoryBankTables } from "./memory-store";
import { freezeSnapshot, frozenItems, hashOf, manifestHash, snapshotItems } from "./snapshot-items";
import { testReport, withTestedFlags } from "./test-topics";
import { fakeBankSupabase, named as renamed } from "./store.fixtures";
import { supabaseBankStore } from "./supabase-store";
import type { BankStore, LevelRows, SnapshotWrite } from "./types";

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
export function quickRenderer(): Renderer {
  const renderer = fakeRenderer();
  quick.add(renderer);
  return renderer;
}

export type Rec = Record<string, unknown>;
export const recs = (value: unknown) => value as Rec[];
// Each test has stores of its own, so a tag is unique within its test, and a test makes the same drafts every time.
let tags = 0;
export const freshTag = () => `fz${++tags}`;
beforeEach(() => {
  tags = 0;
});
export const levelOf = (draft: Rec) => String((draft.level as Rec).id);

/** Imports a full level with notes everywhere, and approves every item. */
export async function importedLevel(store: BankStore, tag: string, options?: { topics?: number }): Promise<Rec> {
  const draft = withSentinelNotes(fullLevelDraft(tag, options));
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  await approveAll(store, levelOf(draft));
  return draft;
}

/** A snapshot write of exactly the items that the rows give, with true hashes. */
export function writeOf(rows: LevelRows, version: number, name = snapshotName(String(rows.level?.id), version)): SnapshotWrite {
  const snapshot = freezeSnapshot(rows, name);
  const items = frozenItems(rows, name);
  if (!snapshot || !items || !rows.level) throw new Error("no level");
  return {
    levelId: rows.level.id, expected: String(rows.version), version, name, frozenBy: "Test admin", minEngineVersion: "test",
    contentHash: hashOf(snapshot), manifestHash: manifestHash(items), items,
  };
}

/** A snapshot write of the items that the rows give, with the tested flags that the freeze report gives them. */
export function flaggedWriteOf(rows: LevelRows, version: number): SnapshotWrite {
  const write = writeOf(rows, version);
  const snapshot = freezeSnapshot(rows, write.name);
  if (!snapshot) throw new Error("no level");
  const flagged = withTestedFlags(snapshot, testReport(snapshot));
  const items = snapshotItems(flagged);
  return { ...write, contentHash: hashOf(flagged), manifestHash: manifestHash(items), items };
}

/** Sets the test rows of some topics in the working copy (`undefined` takes a topic's rows away), the rest as the fixture has them. */
export async function withTestRows(store: BankStore, levelId: string, change: Record<number, readonly Rec[] | undefined>): Promise<void> {
  const rows = await store.readLevel(levelId);
  if (!rows.level) throw new Error("no level");
  const all: Record<number, readonly Rec[] | undefined> = { ...TEST_ROWS, ...change };
  const test = Object.fromEntries(Object.entries(all).filter(([, one]) => one !== undefined).map(([t, one]) => [`topic-${t}`, one]));
  const ladder = { ...(rows.level.config.ladder as Rec), test };
  const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, config: { ...rows.level.config, ladder } as typeof rows.level.config }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
  if (!written.ok) throw new Error(written.problem);
}

/** Imports and approves a full level named `name` with the builds-on links `links` (topic number to codes) and no other. */
export async function namedLevel(store: BankStore, name: string, links: Record<number, string[]>, change: (draft: Rec) => Rec = (draft) => draft): Promise<string> {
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
export async function moveLevel(store: BankStore, levelId: string, position: number): Promise<void> {
  const rows = await store.readLevel(levelId);
  expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, position }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
}

/** Writes a level's row with a new place or state (or name), and nothing else. */
export async function editLevel(store: BankStore, levelId: string, change: { position?: number; status?: "draft" | "retired"; display_name?: string }) {
  const rows = await store.readLevel(levelId);
  return store.writeLevel({ expected: rows.version, level: { ...rows.level!, ...change }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
}

/** Without test rows on topic 10, so that topic is untested. */
export const untestedTen = (draft: Rec): Rec => {
  delete recs(draft.topics)[9].test;
  return draft;
};

interface ContractStore { store: BankStore; tables: MemoryBankTables; calls?: string[] }

export function freezeContract(cases: (makeStore: () => ContractStore) => void) {
  describe("a freeze on the memory store", () => cases(() => {
    const store = memoryBankStore();
    return { store, tables: store.tables };
  }));
  describe("a freeze on the Supabase (fake PostgREST) store", () => cases(() => {
    const fake = fakeBankSupabase();
    return { store: supabaseBankStore(fake.db), tables: fake.memory.tables, calls: fake.calls };
  }));
}
