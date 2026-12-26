import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { freezeTestLevel } from "./freeze-level";
import { testOnlyDraft, withOwnPrompts } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { readLadder, readLadderAtVersions, type LadderInput } from "./ladder-reader";
import { LOOKUP_MS, readSavedLadder } from "./saved-ladder";
import { fakeBankSupabase, named } from "./store.fixtures";
import { supabaseBankStore } from "./supabase-store";

interface Entry { hash: string; body: string }
const shared = vi.hoisted(() => ({
  entries: new Map<string, string>(),
  before: async (): Promise<void> => undefined,
  writes: 0,
}));
vi.mock("next/cache", () => ({
  unstable_cache: (make: () => Promise<unknown>, parts: string[]) => async () => {
    await shared.before();
    const key = `${make.toString()}-${parts.join(",")}`;
    const hit = shared.entries.get(key);
    if (hit !== undefined) return JSON.parse(hit);
    const made = await make();
    shared.entries.set(key, JSON.stringify(made));
    shared.writes += 1;
    return made;
  },
}));

type Fake = ReturnType<typeof fakeBankSupabase>;
let fake: Fake;
let ladder: LadderInput;
const levelIds: string[] = [];

const server = (from: Fake = fake) => supabaseBankStore(Object.create(from.db) as Fake["db"]);
const itemReads = () => fake.calls.filter((call) => call.includes("bank_snapshot_items")).length;

async function changeEntry(change: (entry: Entry) => unknown) {
  await readLadderAtVersions(server(), ladder.versions);
  const [[key, text]] = shared.entries;
  shared.entries.set(key, JSON.stringify(change(JSON.parse(text) as Entry)) ?? "null");
  fake.calls.length = 0;
}

beforeAll(async () => {
  fake = fakeBankSupabase();
  for (const grade of [3, 4]) {
    const draft = withOwnPrompts(named(testOnlyDraft(`saved-${grade}`), String(grade)), `S${grade}`);
    const imported = await importDraft(draft, fake.memory);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const levelId = String((draft.level as { id: unknown }).id);
    levelIds.push(levelId);
    const frozen = await freezeTestLevel(fake.memory, levelId, { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  }
  const read = await readLadder(fake.memory);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  ladder = read;
}, 60_000);

beforeEach(() => {
  vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_one");
  shared.entries.clear();
  shared.writes = 0;
  shared.before = async () => undefined;
  fake.calls.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("the finished ladder saved between servers", () => {
  it("gives a second server the same ladder without reading the question bank", async () => {
    expect(await readLadderAtVersions(server(), ladder.versions)).toEqual(ladder);
    expect(itemReads()).toBe(1);
    const second = await readLadderAtVersions(server(), ladder.versions);
    expect(JSON.stringify(second)).toBe(JSON.stringify(ladder));
    expect(itemReads()).toBe(1);
    expect(second.ok && Object.isFrozen(second.ladder)).toBe(true);
  });

  it("saves under a key that every bundle of the app shares", async () => {
    await readLadderAtVersions(server(), ladder.versions);
    expect([...shared.entries.keys()]).toEqual([expect.stringMatching(/^function \(\) \{ \[native code\] \}-placement-ladder,[0-9a-f]{64}$/)]);
  });

  it("gives two servers that start together the same ladder", async () => {
    const reads = await Promise.all([1, 2].map(() => readLadderAtVersions(server(), ladder.versions)));
    expect(reads).toEqual([ladder, ladder]);
    expect(shared.entries.size).toBe(1);
  });

  it("builds again for another deployment, and saves nothing where there is no deployment", async () => {
    await readLadderAtVersions(server(), ladder.versions);
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_two");
    await readLadderAtVersions(server(), ladder.versions);
    expect([itemReads(), shared.entries.size]).toEqual([2, 2]);
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", undefined);
    await readLadderAtVersions(server(), ladder.versions);
    expect([itemReads(), shared.entries.size]).toEqual([3, 2]);
  });

  it.each<[string, (entry: Entry) => unknown]>([
    ["nothing", () => null],
    ["text", () => "garbage"],
    ["a cut body", (entry) => ({ ...entry, body: entry.body.slice(0, -40) })],
    ["another hash", (entry) => ({ ...entry, hash: "0".repeat(64) })],
    ["a changed answer under the old hash", (entry) => {
      const text = gunzipSync(Buffer.from(entry.body, "base64")).toString("utf8");
      const changed = text.replace(/"boxes":\["/, '"boxes":["9');
      expect(changed).not.toBe(text);
      return { ...entry, body: gzipSync(changed).toString("base64") };
    }],
  ])("builds from the question bank when the cache returns %s", async (_name, change) => {
    await changeEntry(change);
    expect(await readLadderAtVersions(server(), ladder.versions)).toEqual(ladder);
    expect(itemReads()).toBe(1);
  });

  it("refuses an entry that was saved whole for another deployment", async () => {
    await readLadderAtVersions(server(), ladder.versions);
    const [entry] = shared.entries.values();
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_two");
    await readLadderAtVersions(server(), ladder.versions);
    for (const key of shared.entries.keys()) shared.entries.set(key, entry);
    fake.calls.length = 0;
    expect(await readLadderAtVersions(server(), ladder.versions)).toEqual(ladder);
    expect(itemReads()).toBe(1);
  });

  it("builds from the question bank when the cache fails, and never waits long for one that hangs", async () => {
    shared.before = async () => { throw new Error("cache down"); };
    expect(await readLadderAtVersions(server(), ladder.versions)).toEqual(ladder);
    shared.before = () => new Promise(() => undefined);
    const started = performance.now();
    const quick = await readSavedLadder("pins", async () => ladder as never);
    expect(quick).toBe(ladder);
    expect(performance.now() - started).toBeGreaterThanOrEqual(LOOKUP_MS - 20);
    expect(performance.now() - started).toBeLessThan(LOOKUP_MS + 1000);
  });

  it("builds once when a slow cache turns out to hold nothing, and takes a late hit when it comes first", async () => {
    shared.before = () => new Promise((resolve) => { setTimeout(resolve, LOOKUP_MS + 50); });
    const build = vi.fn(() => new Promise<never>((resolve) => { setTimeout(resolve, 100, { ok: true, ...ladder }); }));
    expect(await readSavedLadder("slow", build)).toEqual({ ok: true, ...ladder });
    await vi.waitFor(() => expect(shared.writes).toBe(1));
    expect(build).toHaveBeenCalledTimes(1);
    expect(await readSavedLadder("slow", () => new Promise(() => undefined))).toEqual({ ok: true, ...ladder });
  });

  it("refuses a changed snapshot item exactly as before, and saves neither a refusal nor a failed read", async () => {
    const { snapshotItems } = fake.memory.tables;
    const { snapshotId } = ladder.versions[0];
    const items = snapshotItems.get(snapshotId)!;
    snapshotItems.set(snapshotId, items.map((item) => (item.kind === "topic" ? { ...item, content: { ...item.content, title: "changed" } } : item)));
    const refused = await readLadderAtVersions(server(), ladder.versions);
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", undefined);
    expect(refused).toMatchObject({ ok: false });
    expect(await readLadderAtVersions(server(), ladder.versions)).toEqual(refused);
    snapshotItems.set(snapshotId, items);
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_one");
    const offline = { ...server(), readSnapshotBatch: async () => { throw new Error("offline"); } };
    await expect(readLadderAtVersions(offline, ladder.versions)).rejects.toThrow("offline");
    expect(shared.entries.size).toBe(0);
    const wrong = ladder.versions.map((pin) => ({ ...pin, contentHash: "0".repeat(64) }));
    await readLadderAtVersions(server(), ladder.versions);
    expect(await readLadderAtVersions(server(), wrong)).toMatchObject({ ok: false });
    expect(shared.entries.size).toBe(1);
  });

  it("keeps an attempt on its own snapshots after a level is frozen again", async () => {
    await readLadderAtVersions(server(), ladder.versions);
    const next = await freezeTestLevel(fake.memory, levelIds[0], { frozenBy: "Test admin" });
    if (!next.ok) throw new Error(next.problems.join("\n"));
    const fresh = await readLadder(server());
    expect(fresh.ok && fresh.versions[0].snapshotId).toBe(next.snapshotId);
    expect(await readLadderAtVersions(server(), ladder.versions)).toEqual(ladder);
    expect(shared.entries.size).toBe(2);
  });
});
