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

const { quick } = vi.hoisted(() => ({ quick: new WeakSet<object>() }));
vi.mock("@/lib/workbook-v2/build/freeze-bank", async (original) => {
  const real = await original<typeof import("@/lib/workbook-v2/build/freeze-bank")>();
  const { canonicalJson, sha256 } = await import("@/lib/workbook-v2/hash");
  // External (JSON): JSON.stringify is lossy for undefined, NaN, -0, Map, and class instances, so bypass cache unless round-trip is lossless.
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
    const key = sha256(canonicalJson({ draft, rest, shapes: idOf(shapes) ?? null, templates: idOf(templates) ?? null }));
    const known = results.get(key);
    if (known) return structuredClone(known);
    const result = await real.freezeBank(draft, renderer, options);
    results.set(key, structuredClone(result));
    return result;
  };
  return { ...real, freezeBank };
});

export function quickRenderer(): Renderer {
  const renderer = fakeRenderer();
  quick.add(renderer);
  return renderer;
}

export type Rec = Record<string, unknown>;
export const recs = (value: unknown) => value as Rec[];
let tags = 0;
export const freshTag = () => `fz${++tags}`;
beforeEach(() => {
  tags = 0;
});
export const levelOf = (draft: Rec) => String((draft.level as Rec).id);

export async function importedLevel(store: BankStore, tag: string, options?: { topics?: number }): Promise<Rec> {
  const draft = withSentinelNotes(fullLevelDraft(tag, options));
  const imported = await importDraft(draft, store);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  await approveAll(store, levelOf(draft));
  return draft;
}

export function writeOf(rows: LevelRows, version: number, name = snapshotName(String(rows.level?.id), version)): SnapshotWrite {
  const snapshot = freezeSnapshot(rows, name);
  const items = frozenItems(rows, name);
  if (!snapshot || !items || !rows.level) throw new Error("no level");
  return {
    levelId: rows.level.id, expected: String(rows.version), version, name, frozenBy: "Test admin", minEngineVersion: "test",
    contentHash: hashOf(snapshot), manifestHash: manifestHash(items), items,
  };
}

export function flaggedWriteOf(rows: LevelRows, version: number): SnapshotWrite {
  const write = writeOf(rows, version);
  const snapshot = freezeSnapshot(rows, write.name);
  if (!snapshot) throw new Error("no level");
  const flagged = withTestedFlags(snapshot, testReport(snapshot));
  const items = snapshotItems(flagged);
  return { ...write, contentHash: hashOf(flagged), manifestHash: manifestHash(items), items };
}

export async function withTestRows(store: BankStore, levelId: string, change: Record<number, readonly Rec[] | undefined>): Promise<void> {
  const rows = await store.readLevel(levelId);
  if (!rows.level) throw new Error("no level");
  const all: Record<number, readonly Rec[] | undefined> = { ...TEST_ROWS, ...change };
  const test = Object.fromEntries(Object.entries(all).filter(([, one]) => one !== undefined).map(([t, one]) => [`topic-${t}`, one]));
  const ladder = { ...(rows.level.config.ladder as Rec), test };
  const written = await store.writeLevel({ expected: rows.version, level: { ...rows.level, config: { ...rows.level.config, ladder } as typeof rows.level.config }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
  if (!written.ok) throw new Error(written.problem);
}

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

export async function moveLevel(store: BankStore, levelId: string, position: number): Promise<void> {
  const rows = await store.readLevel(levelId);
  expect(await store.writeLevel({ expected: rows.version, level: { ...rows.level!, position }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] })).toMatchObject({ ok: true });
}

export async function editLevel(store: BankStore, levelId: string, change: { position?: number; status?: "draft" | "retired"; display_name?: string }) {
  const rows = await store.readLevel(levelId);
  return store.writeLevel({ expected: rows.version, level: { ...rows.level!, ...change }, topics: [], sheets: [], questions: [], scenarios: [], regionPacks: [] });
}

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
